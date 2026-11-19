import { ANALYSIS_SHAPE } from "./schema"

export interface PromptInput {
  readonly message: string
  readonly projectId: string | null
  readonly existingKeys: readonly string[]
  readonly maxChars: number
}

export interface Prompts {
  readonly system: string
  readonly user: string
  /** Single-prompt form for backends without a system role. */
  readonly combined: string
}

const SYSTEM = `You maintain the long-term memory of a coding assistant.

Return ONLY a JSON object with this shape:
${ANALYSIS_SHAPE}

WRITE — set write.needed=true only for durable facts worth remembering across sessions:
- who the user is, their stack, preferences, working style, long-term goals;
- project architecture, decisions and their reasons, dependencies, conventions, TODOs, solved bugs;
- corrections of earlier facts (use action="update" with the same key).
Never store: one-off requests, greetings, secrets, credentials, tokens, code dumps, or temporary state.
Categories — global: ${"identity, preferences, technical, personal, goals, other"}; project: ${"architecture, technical-decisions, dependencies, configuration, conventions, todo, bugs-solutions, other"}.
Use a short stable "key" for facts that can be updated later (for example "package-manager").
importance: "low" | "medium" | "high". confidence: 0..1.
Write each fact as a short standalone statement in the third person about the user or the project
(for example "User uses bun instead of npm", not "I use bun"). Keep the user's language.

RETRIEVE — set retrieve.needed=true only when earlier context could change the answer
(the user refers to something discussed before, or a preference/decision matters now).
Provide up to 4 short search queries, each with scope "global", "project" or "both".
Do not retrieve for self-contained questions.

When unsure, prefer write.needed=false and retrieve.needed=false.`

export function buildPrompts(input: PromptInput): Prompts {
  const message = input.message.length > input.maxChars ? input.message.slice(0, input.maxChars) : input.message
  const keys = input.existingKeys.slice(0, 40)
  const user = [
    `Project: ${input.projectId ?? "none"}`,
    keys.length > 0 ? `Existing memory keys: ${keys.join(", ")}` : "Existing memory keys: none",
    "Message from the user:",
    message,
  ].join("\n")

  return { system: SYSTEM, user, combined: `${SYSTEM}\n\n${user}` }
}
