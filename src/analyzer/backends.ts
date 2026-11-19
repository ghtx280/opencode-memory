import type { AnalyzerEntry } from "../config"
import type { Logger } from "../logging"
import { ANALYSIS_JSON_SCHEMA } from "./schema"

export interface AnalyzerRequest {
  readonly system: string
  readonly user: string
  readonly combined: string
}

export interface AnalyzerBackend {
  readonly label: string
  complete(request: AnalyzerRequest, signal?: AbortSignal): Promise<string>
}

export interface BackendDeps {
  /** `ctx.experimental.generate.text` from the plugin context. */
  readonly generate: (input: {
    model: { providerID: string; id: string }
    prompt: string
  }) => Promise<{ text: string }>
  readonly log: Logger
  readonly fetchImpl?: typeof fetch
}

const DEFAULT_TIMEOUT_MS = 15_000

function labelOf(entry: AnalyzerEntry): string {
  return entry.backend === "opencode" ? `${entry.provider}/${entry.model}` : `${entry.model} @ ${entry.baseUrl}`
}

function timeoutSignal(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const signal = AbortSignal.timeout(timeoutMs)
  if (!external) return signal
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, external])
  return signal
}

function readTextContent(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined
  const choices = (payload as { choices?: unknown }).choices
  if (!Array.isArray(choices) || choices.length === 0) return undefined
  const message = (choices[0] as { message?: unknown }).message
  if (!message || typeof message !== "object") return undefined
  const content = (message as { content?: unknown }).content
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (!part || typeof part !== "object") return ""
        const value = part as { type?: string; text?: unknown }
        return value.type === "text" && typeof value.text === "string" ? value.text : ""
      })
      .join("")
    return text === "" ? undefined : text
  }
  return undefined
}

export function createBackend(entry: AnalyzerEntry, deps: BackendDeps): AnalyzerBackend {
  const label = labelOf(entry)

  if (entry.backend === "opencode") {
    return {
      label,
      async complete(request, signal) {
        if (signal?.aborted) throw new Error("aborted")
        const result = await deps.generate({
          model: { providerID: entry.provider, id: entry.model },
          prompt: request.combined,
        })
        if (typeof result?.text !== "string") throw new Error("empty generation result")
        return result.text
      },
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch
  const timeoutMs = entry.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const url = `${entry.baseUrl.replace(/\/+$/, "")}/chat/completions`
  const apiKey = entry.apiKey ?? (entry.apiKeyEnv ? process.env[entry.apiKeyEnv] : undefined)
  const structured = entry.structuredOutput ?? "json_schema"

  const body = (format: "json_schema" | "json_object" | "none", request: AnalyzerRequest) => {
    const payload: Record<string, unknown> = {
      model: entry.model,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      temperature: 0.1,
      max_tokens: 700,
    }
    if (format === "json_schema") {
      payload.response_format = {
        type: "json_schema",
        json_schema: { name: "memory_analysis", strict: true, schema: ANALYSIS_JSON_SCHEMA },
      }
    } else if (format === "json_object") {
      payload.response_format = { type: "json_object" }
    }
    return JSON.stringify(payload)
  }

  const call = async (
    format: "json_schema" | "json_object" | "none",
    request: AnalyzerRequest,
    signal: AbortSignal,
  ): Promise<Response> => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "HTTP-Referer": "https://opencode.ai",
      "X-Title": "opencode-memory",
    }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    return fetchImpl(url, { method: "POST", headers, body: body(format, request), signal })
  }

  return {
    label,
    async complete(request, external) {
      const signal = timeoutSignal(timeoutMs, external)
      let format: "json_schema" | "json_object" | "none" = structured
      let response = await call(format, request, signal)

      // Some gateways reject strict schemas; degrade instead of failing the chain link.
      while (!response.ok && response.status === 400 && format !== "none") {
        const detail = await response.text().catch(() => "")
        deps.log.debug("structured output rejected, retrying with a weaker format", {
          model: label,
          format,
          detail: detail.slice(0, 200),
        })
        format = format === "json_schema" ? "json_object" : "none"
        response = await call(format, request, signal)
      }

      if (!response.ok) {
        const detail = await response.text().catch(() => "")
        throw new Error(`${label}: HTTP ${response.status} ${detail.slice(0, 200)}`)
      }

      const payload = (await response.json()) as unknown
      const text = readTextContent(payload)
      if (!text) throw new Error(`${label}: empty completion`)
      return text
    },
  }
}
