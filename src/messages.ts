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

export function lastUserMessage(messages: readonly unknown[]): ChatMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (roleOf(message) !== "user") continue
    const id = isRecord(message) && typeof message.id === "string" ? message.id : undefined
    return { id, role: "user", text: messageText(message) }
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
    const text = messageText(message).trim()
    if (text === "") continue
    result.push({ id: message.id, role, text })
  }
  return result
}
