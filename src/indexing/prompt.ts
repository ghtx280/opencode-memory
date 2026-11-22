import { INDEX_SHAPE } from "./schema"

export interface IndexMessageInput {
  readonly id: string
  readonly role: string
  readonly text: string
}

export interface IndexPromptInput {
  readonly title: string | null
  readonly projectId: string | null
  readonly messages: readonly IndexMessageInput[]
  readonly maxCharsPerMessage: number
}

export interface IndexPrompts {
  readonly system: string
  readonly user: string
  readonly combined: string
}

const SYSTEM = `You index a coding session so it can be found later.

Return ONLY a JSON object with this shape:
${INDEX_SHAPE}

Rules:
- "session.summary": 1-3 sentences about what the session was about and what was decided.
- "session.topics": up to 8 short topic labels.
- "items": one entry per message id you were given, with a one-sentence summary of that message.
- "facts": durable knowledge worth remembering later (decisions with reasons, conclusions, constraints).
  Skip greetings, tool noise and one-off requests. Never include secrets, tokens or long code.
- Keep the user's language. Be concise.`

export function buildIndexPrompts(input: IndexPromptInput): IndexPrompts {
  const lines: string[] = [
    `Session title: ${input.title ?? "untitled"}`,
    `Project: ${input.projectId ?? "none"}`,
    "Messages:",
  ]
  for (const message of input.messages) {
    const body = message.text.length > input.maxCharsPerMessage
      ? `${message.text.slice(0, input.maxCharsPerMessage)}…`
      : message.text
    lines.push(`[${message.id}] ${message.role}: ${body.replace(/\s+/g, " ").trim()}`)
  }
  const user = lines.join("\n")
  return { system: SYSTEM, user, combined: `${SYSTEM}\n\n${user}` }
}
