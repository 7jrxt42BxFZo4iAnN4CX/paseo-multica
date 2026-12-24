export type MarkdownHtmlSegment =
  | { kind: "markdown"; text: string }
  | { kind: "html"; source: string };

const HTML_FENCE_OPEN = /^ {0,3}(`{3,})[ \t]*html[ \t]*$/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

interface Fence {
  char: "`" | "~";
  length: number;
}

function parseFenceOpen(line: string): Fence | null {
  const match = FENCE_OPEN.exec(line);
  if (!match) return null;
  const marker = match[1];
  const char = marker[0] as "`" | "~";
  if (char === "`" && match[2].includes("`")) return null;
  return { char, length: marker.length };
}

function isFenceClose(line: string, fence: Fence): boolean {
  const match = FENCE_CLOSE.exec(line);
  if (!match) return false;
  return match[1][0] === fence.char && match[1].length >= fence.length;
}

export function splitHtmlFences(markdown: string): MarkdownHtmlSegment[] {
  if (!markdown) return [];
  const lines = markdown.split(/\r\n|\r|\n/);
  const segments: MarkdownHtmlSegment[] = [];
  let markdownStart = 0;
  let index = 0;

  const flushMarkdown = (end: number) => {
    if (end <= markdownStart) return;
    const text = lines.slice(markdownStart, end).join("\n");
    if (text.length > 0) segments.push({ kind: "markdown", text });
  };

  while (index < lines.length) {
    const line = lines[index];
    const htmlOpen = HTML_FENCE_OPEN.exec(line);
    if (htmlOpen) {
      const fence: Fence = { char: "`", length: htmlOpen[1].length };
      let close = index + 1;
      while (close < lines.length && !isFenceClose(lines[close], fence)) close++;
      // Unclosed fences stay in Markdown so later content is never swallowed into a card.
      if (close >= lines.length) break;
      flushMarkdown(index);
      segments.push({ kind: "html", source: lines.slice(index + 1, close).join("\n") });
      index = close + 1;
      markdownStart = index;
      continue;
    }

    const fence = parseFenceOpen(line);
    if (fence) {
      let close = index + 1;
      while (close < lines.length && !isFenceClose(lines[close], fence)) close++;
      index = close < lines.length ? close + 1 : lines.length;
      continue;
    }
    index++;
  }

  flushMarkdown(lines.length);
  return segments;
}
