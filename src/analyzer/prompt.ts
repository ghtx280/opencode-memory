import { ANALYSIS_SHAPE } from "./schema"

export interface PromptInput {
  readonly message: string
  readonly projectId: string | null
  readonly existingKeys: readonly string[]
  /** Key + current content of stored facts, so an update can keep every still-true detail. */
  readonly existingMemories?: readonly { readonly key: string; readonly content: string }[]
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
- use action="update" ONLY when the message replaces a wrong or outdated value of that exact fact.
  Then write the complete current fact: keep every still-true detail and drop only the replaced
  value. Never repeat outdated values and never mention that something was corrected.
- when the message ADDS a new detail that does not correct an existing value, use action="add" with
  a NEW specific key (for example "car-battery" or "car-tires"). Do not reuse an existing key and
  do not rewrite an existing fact just to append a detail.
- scope: use scope="global" for facts about the user, personal life, habits, tools and long-term
  plans. Use scope="project" only for facts specific to this project's code, architecture or team
  decisions. When in doubt, use global.
Never store: one-off requests, greetings, secrets, credentials, tokens, code dumps, or temporary state.
Store only what the user states about themselves or their project. When the message reads like a
pasted report, tool output, or a third-person summary of the user rather than the user speaking,
set write.needed=false instead of turning it into a fact.
Categories — global: ${"identity, preferences, technical, personal, goals, other"}; project: ${"architecture, technical-decisions, dependencies, configuration, conventions, todo, bugs-solutions, other"}.
Use a short stable "key" for facts that can be updated later (for example "package-manager").
importance: "low" | "medium" | "high". confidence: 0..1.
Write each fact as a short standalone statement in the third person about the user or the project
(for example "User uses bun instead of npm", not "I use bun").
Write in the EXACT language of the user's message: English message -> English fact, Ukrainian
message -> Ukrainian fact. Never translate into any other language.
Facts about the user's car, house, health, studies or other personal life are always global.

RETRIEVE — set retrieve.needed=true only when earlier context could change the answer
(the user refers to something discussed before, or a preference/decision matters now).
Provide up to 4 short search queries, each with scope "global", "project" or "both".
Do not retrieve for self-contained questions.

When unsure, prefer write.needed=false and retrieve.needed=false.`

const ANSWER_SYSTEM = `You maintain the long-term memory of a coding assistant.

You are given ONE question from the user and the assistant's FINAL answer that followed it.
Earlier tool calls, shell output and intermediate steps are NOT included and must not be
memorized.

Return ONLY a JSON object with this shape:
${ANALYSIS_SHAPE}

WRITE — extract only DURABLE, VERIFIED facts that the final answer actually establishes:
- stable facts about the user (OS, devices, stack, preferences, long-term goals);
- stable facts about the project (architecture, dependencies, versions, layout, configuration,
  conventions, decisions and their reasons, solved bugs).
Use action="add" with a new short stable "key" when the answer adds a new fact.
Use action="update" with the existing "key" it replaces ONLY when the answer states a newer value
for that exact fact. Then write the complete current fact and keep every still-true detail.
Never invent facts, never turn questions, plans, offers, greetings or progress reports into facts.
Do NOT store: temporary state, "what I did just now", TODOs the assistant offers, guesses,
unverified claims, code dumps, logs, tool output, secrets, tokens or API keys.
If the answer contains nothing durable, set write.needed=false with an empty facts array.
Categories — global: identity, preferences, technical, personal, goals, other; project: architecture,
technical-decisions, dependencies, configuration, conventions, todo, bugs-solutions, other.
importance: "low" | "medium" | "high". confidence: 0..1.
Write each fact as a short standalone statement in the third person about the user or the project.
Write in the EXACT language of the user's answer/question.
Facts about the user's personal life are always global.

RETRIEVE — set retrieve.needed=false with an empty queries array.

When unsure, prefer write.needed=false and retrieve.needed=false.`

export function buildAnswerPrompts(input: {
  readonly question: string
  readonly answer: string
  readonly projectId: string | null
  readonly existingKeys: readonly string[]
  readonly existingMemories?: readonly { readonly key: string; readonly content: string }[]
  readonly maxChars: number
}): Prompts {
  const clip = (text: string, max: number) => {
    const value = text.length > max ? text.slice(0, max) : text
    return value.length > 0 ? value : "(empty)"
  }
  const budget = Math.max(400, input.maxChars || 2000)
  const answerBudget = Math.max(200, Math.floor(budget * 0.6))
  const questionBudget = Math.max(100, budget - answerBudget)
  const question = clip(input.question, questionBudget)
  const answer = clip(input.answer, answerBudget)
  const keys = input.existingKeys.slice(0, 40)
  const memories = (input.existingMemories ?? [])
    .slice(0, 30)
    .map((memory) => `- ${memory.key}: ${memory.content}`)
  const user = [
    `Project: ${input.projectId ?? "none"}`,
    keys.length > 0 ? `Existing memory keys: ${keys.join(", ")}` : "Existing memory keys: none",
    ...(memories.length > 0
      ? ["Existing memories (base for updates; copy still-true details verbatim):", ...memories]
      : []),
    "User question:",
    question,
    "Assistant final answer:",
    answer,
  ].join("\n")

  return { system: ANSWER_SYSTEM, user, combined: `${ANSWER_SYSTEM}\n\n${user}` }
}

export function buildPrompts(input: PromptInput): Prompts {
  const message = input.message.length > input.maxChars ? input.message.slice(0, input.maxChars) : input.message
  const keys = input.existingKeys.slice(0, 40)
  const memories = (input.existingMemories ?? [])
    .slice(0, 30)
    .map((memory) => `- ${memory.key}: ${memory.content}`)
  const user = [
    `Project: ${input.projectId ?? "none"}`,
    keys.length > 0 ? `Existing memory keys: ${keys.join(", ")}` : "Existing memory keys: none",
    ...(memories.length > 0
      ? ["Existing memories (base for updates; copy still-true details verbatim):", ...memories]
      : []),
    "Message from the user:",
    message,
  ].join("\n")

  return { system: SYSTEM, user, combined: `${SYSTEM}\n\n${user}` }
}
