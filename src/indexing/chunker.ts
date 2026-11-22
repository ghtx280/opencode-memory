export interface TextSegment {
  readonly text: string
  readonly start: number
  readonly end: number
}

/**
 * Splits text into logical fragments of at most `maxChars`.
 * Paragraphs are kept together when they fit; longer paragraphs are packed by words,
 * so every fragment maps back to exact offsets in the original message.
 */
export function splitText(text: string, maxChars: number): TextSegment[] {
  const max = Math.max(80, maxChars)
  const segments: TextSegment[] = []

  const push = (start: number, end: number) => {
    if (end <= start) return
    let left = start
    let right = end
    while (left < right && /\s/.test(text[left] ?? "")) left++
    while (right > left && /\s/.test(text[right - 1] ?? "")) right--
    if (right <= left) return
    segments.push({ text: text.slice(left, right), start: left, end: right })
  }

  let cursor = 0
  while (cursor < text.length) {
    const breakIndex = text.indexOf("\n\n", cursor)
    const paragraphEnd = breakIndex === -1 ? text.length : breakIndex
    const paragraph = text.slice(cursor, paragraphEnd)

    if (paragraph.length <= max) {
      push(cursor, paragraphEnd)
    } else {
      let segmentStart = -1
      let segmentEnd = -1
      for (const match of paragraph.matchAll(/\S+/g)) {
        const wordStart = cursor + (match.index ?? 0)
        const wordEnd = wordStart + match[0].length
        if (segmentStart === -1) {
          segmentStart = wordStart
          segmentEnd = wordEnd
          continue
        }
        if (wordEnd - segmentStart > max) {
          push(segmentStart, segmentEnd)
          segmentStart = wordStart
        }
        segmentEnd = wordEnd
      }
      if (segmentStart !== -1) push(segmentStart, segmentEnd)
    }

    cursor = paragraphEnd + 2
  }

  return segments
}

/** Short preview used for FTS and for showing a fragment without the original. */
export function previewOf(text: string, max = 300): string {
  const single = text.replace(/\s+/g, " ").trim()
  return single.length <= max ? single : `${single.slice(0, max - 1)}…`
}

/** Local summary used when the analyzer is unavailable, so indexing still makes progress. */
export function fallbackSummary(text: string, max = 160): string {
  const single = text.replace(/\s+/g, " ").trim()
  if (single === "") return ""
  const sentence = single.match(/^.*?[.!?…](?=\s|$)/)?.[0] ?? single
  return sentence.length <= max ? sentence : `${sentence.slice(0, max - 1)}…`
}
