export interface ChatMessage {
  readonly id?: string
  readonly role?: string
  readonly text: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/** Role of a model message (`role`) or a stored session message (`type`). */
export function roleOf(message: unknown): string | undefined {
  if (!isRecord(message)) return undefined
  const role = message.role
  if (typeof role === "string") return role
  const type = message.type
  return typeof type === "string" ? type : undefined
}

/** Extracts readable text from a model message or a stored session message. */
export function messageText(message: unknown): string {
  if (!isRecord(message)) return ""
  if (typeof message.text === "string") return message.text
  const content = message.content
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((part) => {
      if (!isRecord(part)) return ""
      const type = part.type
      const text = part.text
      return type === "text" && typeof text === "string" ? text : ""
    })
    .filter((value) => value !== "")
    .join(" ")
    .trim()
}

/**
 * Sources the harness or the plugin itself put into a session. They arrive in the
 * user role but are not something the user said, so they must never become memories.
 */
const SYNTHETIC_SOURCES = new Set([
  "subagent",
  "synthetic",
  "system",
  "plugin",
  "background",
  "memory-command",
  "memory-plugin",
])

/** Injected blocks start with a reserved tag; the user never types these. */
const SYNTHETIC_TEXT_PREFIXES = ["<background-result", "<system-update"] as const

export function looksSyntheticText(text: string): boolean {
  const trimmed = text.trimStart().toLowerCase()
  return SYNTHETIC_TEXT_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
}

/** Explains why a message is synthetic, or returns null for a real user turn. */
export function syntheticReason(message: unknown): string | null {
  if (!isRecord(message)) return null
  const metadata = isRecord(message.metadata) ? message.metadata : undefined
  if (metadata) {
    const source = typeof metadata.source === "string" ? metadata.source.trim().toLowerCase() : undefined
    if (source && SYNTHETIC_SOURCES.has(source)) return `metadata.source=${source}`
    if (metadata.synthetic === true) return "metadata.synthetic"
    if (typeof metadata.childID === "string" && metadata.childID !== "") return "metadata.childID"
  }
  if (message.type === "synthetic") return "type=synthetic"
  if (looksSyntheticText(messageText(message))) return "text-prefix"
  return null
}

export function syntheticPromptReason(input: {
  readonly metadata?: Record<string, unknown>
  readonly text: string
}): string | null {
  const fromMetadata = syntheticReason({ metadata: input.metadata, text: input.text })
  return fromMetadata ?? (looksSyntheticText(input.text) ? "text-prefix" : null)
}

export function lastUserMessage(messages: readonly unknown[]): ChatMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (roleOf(message) !== "user") continue
    if (syntheticReason(message)) continue
    const id = isRecord(message) && typeof message.id === "string" ? message.id : undefined
    return { id, role: "user", text: messageText(message) }
  }
  return undefined
}

export interface AssistantTurn {
  readonly question: ChatMessage
  readonly answer: ChatMessage & { readonly id: string }
}

/**
 * Finds the latest real user message and the assistant's final reply after it.
 * Used to extract durable facts from final answers only, never from tool steps.
 */
export function lastAssistantTurn(messages: readonly unknown[]): AssistantTurn | undefined {
  let userIndex = -1
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (roleOf(message) !== "user") continue
    if (syntheticReason(message)) continue
    userIndex = index
    break
  }
  if (userIndex < 0) return undefined

  const userMessage = messages[userIndex]
  for (let index = messages.length - 1; index > userIndex; index--) {
    const message = messages[index]
    if (roleOf(message) !== "assistant") continue
    if (!isRecord(message) || typeof message.id !== "string") continue
    const text = messageText(message).trim()
    if (text === "") continue
    const userId = isRecord(userMessage) && typeof userMessage.id === "string" ? userMessage.id : undefined
    return {
      question: { id: userId, role: "user", text: messageText(userMessage) },
      answer: { id: message.id, role: "assistant", text },
    }
  }
  return undefined
}

export interface IndexableMessage {
  readonly id: string
  readonly role: string
  readonly text: string
}

/** Messages worth indexing: real conversation turns with text, newest last. */
export function toIndexableMessages(messages: readonly unknown[]): IndexableMessage[] {
  const result: IndexableMessage[] = []
  for (const message of messages) {
    const role = roleOf(message)
    if (role !== "user" && role !== "assistant") continue
    if (!isRecord(message) || typeof message.id !== "string") continue
    if (role === "user" && syntheticReason(message)) continue
    const text = messageText(message).trim()
    if (text === "") continue
    result.push({ id: message.id, role, text })
  }
  return result
}
