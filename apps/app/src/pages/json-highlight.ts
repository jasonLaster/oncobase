// Zero-dependency JSON / JSONC tokenizer and highlighter shared by React docs/marketing
// code blocks (JsonCode.tsx) and the static docs build script (scripts/build-claims-docs.mjs).

export type JsonTokenKind = "key" | "str" | "num" | "bool" | "null" | "punct" | "comment" | "plain";

export type JsonToken = {
  kind: JsonTokenKind;
  text: string;
  start: number;
};

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?=$|[\s,}\]/])/;
const JSON_KEYWORD = /^(true|false|null)(?=$|[\s,}\]/])/;

function scanStringEnd(source: string, start: number): number {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    if (ch === "\n") return i;
    i += 1;
  }
  return source.length;
}

function isObjectKey(source: string, afterString: number): boolean {
  let i = afterString;
  while (i < source.length) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    return ch === ":";
  }
  return false;
}

/** Losslessly tokenize JSON or JSONC (with // and /* comments) into syntax spans. */
export function tokenizeJson(source: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  let i = 0;

  const push = (kind: JsonTokenKind, text: string, start: number) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (kind === "plain" && prev?.kind === "plain") {
      prev.text += text;
    } else {
      tokens.push({ kind, text, start });
    }
  };

  while (i < source.length) {
    const ch = source[i];

    // Single-line comment (JSONC)
    if (ch === "/" && source[i + 1] === "/") {
      const nl = source.indexOf("\n", i + 2);
      const end = nl === -1 ? source.length : nl;
      push("comment", source.slice(i, end), i);
      i = end;
      continue;
    }

    // Block comment (JSONC)
    if (ch === "/" && source[i + 1] === "*") {
      const close = source.indexOf("*/", i + 2);
      const end = close === -1 ? source.length : close + 2;
      push("comment", source.slice(i, end), i);
      i = end;
      continue;
    }

    // Double-quoted string or object key
    if (ch === '"') {
      const end = scanStringEnd(source, i);
      const kind: JsonTokenKind = isObjectKey(source, end) ? "key" : "str";
      push(kind, source.slice(i, end), i);
      i = end;
      continue;
    }

    // Structural punctuation
    if (ch === "{" || ch === "}" || ch === "[" || ch === "]" || ch === ":" || ch === ",") {
      push("punct", ch, i);
      i += 1;
      continue;
    }

    // Numbers
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      const prev = i > 0 ? source[i - 1] : "";
      if (!/[A-Za-z0-9_$]/.test(prev)) {
        const match = JSON_NUMBER.exec(source.slice(i));
        if (match) {
          push("num", match[0], i);
          i += match[0].length;
          continue;
        }
      }
    }

    // Booleans and null
    if (ch === "t" || ch === "f" || ch === "n") {
      const prev = i > 0 ? source[i - 1] : "";
      if (!/[A-Za-z0-9_$]/.test(prev)) {
        const match = JSON_KEYWORD.exec(source.slice(i));
        if (match) {
          const word = match[1];
          push(word === "null" ? "null" : "bool", word, i);
          i += word.length;
          continue;
        }
      }
    }

    push("plain", ch, i);
    i += 1;
  }

  return tokens;
}

/** Pretty-print valid JSON with 2-space indentation; preserve JSONC or invalid fragments as-is. */
export function formatJsonPretty(source: string): string {
  const trimmed = source.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return source;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return source;
  }
}

export type JsonHastNode =
  | { type: "text"; value: string }
  | { type: "element"; tagName: "span"; properties: { className: string[] }; children: { type: "text"; value: string }[] };

/** Build HAST children for a highlighted JSON code block (used at build time by build-claims-docs.mjs). */
export function highlightJsonHast(source: string): JsonHastNode[] {
  return tokenizeJson(formatJsonPretty(source)).map((token) =>
    token.kind === "plain"
      ? { type: "text", value: token.text }
      : {
          type: "element",
          tagName: "span",
          properties: { className: [`jh-${token.kind}`] },
          children: [{ type: "text", value: token.text }],
        },
  );
}

const PSEUDO_KEYWORDS = new Set([
  "function",
  "for",
  "of",
  "if",
  "else",
  "and",
  "not",
  "is",
  "return",
  "new",
  "export",
  "const",
  "let",
  "type",
  "as",
  "from",
  "import",
]);
const PSEUDO_BOOLS = new Set(["true", "false", "undefined", "null"]);
const PSEUDO_TOKEN = /(\/\/[^\n]*|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b|[()[\]{}.,:?=><!&|+-]+)/g;

/** Losslessly tokenize pseudocode and TypeScript config snippets using the shared jh-* token classes. */
export function tokenizePseudo(source: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  let cursor = 0;
  for (const match of source.matchAll(PSEUDO_TOKEN)) {
    const start = match.index ?? 0;
    const text = match[0];
    if (start > cursor) tokens.push({ kind: "plain", text: source.slice(cursor, start), start: cursor });
    let kind: JsonTokenKind = "plain";
    if (text.startsWith("//")) kind = "comment";
    else if (text.startsWith('"')) kind = "str";
    else if (/^\d/.test(text)) kind = "num";
    else if (PSEUDO_KEYWORDS.has(text)) kind = "bool";
    else if (PSEUDO_BOOLS.has(text)) kind = "null";
    else if (/^[A-Za-z_]/.test(text)) {
      const next = source[start + text.length];
      if (next === "(" || next === ":" || /^[A-Z_]{2,}$/.test(text) || text === "Set") kind = "key";
    } else {
      kind = "punct";
    }
    tokens.push({ kind, text, start });
    cursor = start + text.length;
  }
  if (cursor < source.length) tokens.push({ kind: "plain", text: source.slice(cursor), start: cursor });
  return tokens;
}
