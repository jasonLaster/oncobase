export const SHOW_PII_QUERY_PARAM = "showPII";

export type PiiRedactionMode = "redacted" | "revealed";

export type PiiPattern = {
  pattern: RegExp;
  replacement: string;
};

export interface ApplyPiiRedactionsOptions {
  mode?: PiiRedactionMode;
  /**
   * Per-site fallback patterns. Each pattern's `pattern` is applied with
   * `String.replace(pattern, replacement)`.
   *
   * If omitted, the legacy Diana-only fallback list is used. Callers that
   * know they're operating on a non-Diana site MUST pass `patterns: []`
   * (or the friend's actual patterns) — otherwise Diana's name/MRN
   * substitutions leak into the friend's content.
   */
  patterns?: PiiPattern[];
  /**
   * Sensitive include criteria granted to the current read. Explicit redaction
   * tags with a matching `sensitive-include` attribute reveal their body in
   * redacted mode while unmatched tags continue to render only their fallback.
   */
  sensitiveIncludes?: string[];
}

const TRUTHY_VALUES = new Set(["1", "true", "yes", "on"]);

const BLOCK_REDACTION_OPEN_RE = /^[\t ]*:::redact(?=$|[\s[\]{])([^\n]*)$/;
const CONTAINER_OPEN_RE = /^[\t ]*:::[A-Za-z][A-Za-z0-9_-]*(?=$|[\s[\]{])/;
const CONTAINER_CLOSE_RE = /^[\t ]*:::[\t ]*$/;
const CODE_FENCE_RE = /^[\t ]*(`{3,}|~{3,})([^\n]*)$/;

const INLINE_REDACTION_RE =
  /<redact\b([^>]*)>([\s\S]*?)<\/redact>/gi;

export type RedactionSpan = {
  kind: "block" | "inline";
  start: number;
  end: number;
  raw: string;
  attrs: string;
  content: string;
};

type BlockRedactionMatch = {
  start: number;
  end: number;
  attrs: string;
  content: string;
};

/**
 * Depth-aware scanner for `:::redact ... :::` blocks.
 *
 * Tracks nested `:::name` container openers (such as `:::columns`) and fenced
 * code blocks inside an active `:::redact` so an inner bare `:::` cannot close
 * the redaction early and leak the rest of the block.
 */
function scanBlockRedactions(markdown: string): BlockRedactionMatch[] {
  if (!markdown.includes(":::redact")) return [];

  const matches: BlockRedactionMatch[] = [];
  let pos = 0;
  let open:
    | {
        start: number;
        contentStart: number;
        attrs: string;
        depth: number;
        fence: { char: string; length: number } | null;
      }
    | null = null;

  while (pos <= markdown.length) {
    const nl = markdown.indexOf("\n", pos);
    const hasNewline = nl !== -1;
    const lineEnd = hasNewline ? nl : markdown.length;
    const nextPos = hasNewline ? nl + 1 : markdown.length + 1;
    const rawLine = markdown.slice(pos, lineEnd);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    if (!open) {
      const opener = line.match(BLOCK_REDACTION_OPEN_RE);
      if (opener && hasNewline) {
        open = {
          start: pos,
          contentStart: nextPos,
          attrs: opener[1] ?? "",
          depth: 1,
          fence: null,
        };
      }
    } else {
      const fenceMatch = line.match(CODE_FENCE_RE);
      if (open.fence) {
        if (
          fenceMatch &&
          fenceMatch[1]![0] === open.fence.char &&
          fenceMatch[1]!.length >= open.fence.length &&
          !(fenceMatch[2] ?? "").trim()
        ) {
          open.fence = null;
        }
      } else if (fenceMatch) {
        open.fence = {
          char: fenceMatch[1]![0]!,
          length: fenceMatch[1]!.length,
        };
      } else if (CONTAINER_OPEN_RE.test(line)) {
        open.depth += 1;
      } else if (CONTAINER_CLOSE_RE.test(line)) {
        open.depth -= 1;
        if (open.depth === 0) {
          matches.push({
            start: open.start,
            end: lineEnd,
            attrs: open.attrs,
            content: markdown.slice(open.contentStart, pos),
          });
          open = null;
        }
      }
    }

    pos = nextPos;
  }

  return matches;
}

/**
 * Return every `:::redact` block and `<redact>` inline span in document order.
 * Inline tags that fall inside a `:::redact` block are covered by that block.
 */
export function findRedactionSpans(markdown: string): RedactionSpan[] {
  const blocks = scanBlockRedactions(markdown);
  const spans: RedactionSpan[] = blocks.map((block) => ({
    kind: "block",
    start: block.start,
    end: block.end,
    raw: markdown.slice(block.start, block.end),
    attrs: block.attrs,
    content: block.content,
  }));

  if (/<redact\b/i.test(markdown)) {
    for (const match of markdown.matchAll(INLINE_REDACTION_RE)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (blocks.some((block) => start >= block.start && start < block.end)) {
        continue;
      }
      spans.push({
        kind: "inline",
        start,
        end,
        raw: match[0],
        attrs: match[1] ?? "",
        content: match[2] ?? "",
      });
    }
  }

  return spans.sort((a, b) => a.start - b.start);
}

function replaceBlockRedactions(
  markdown: string,
  replacer: (attrs: string, content: string) => string,
): string {
  const blocks = scanBlockRedactions(markdown);
  if (blocks.length === 0) return markdown;
  let out = "";
  let cursor = 0;
  for (const block of blocks) {
    out += markdown.slice(cursor, block.start);
    out += replacer(block.attrs, block.content);
    cursor = block.end;
  }
  out += markdown.slice(cursor);
  return out;
}

const ATTRIBUTE_RE =
  /([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

const DIANA_FALLBACK_REPLACEMENTS: PiiPattern[] = [
  // Email before names, forward names before "surname, first name".
  { pattern: /\b(?:jason(?:\s*\.)?\s*laster(?:(?:\s*\.)?\s*11)?|diana(?:\s*\.)?\s*(?:pechter|laster))\s*(?:@|\[at\]|\(at\)| at )\s*gmail\s*(?:\.|\[dot\]|\(dot\)| dot )\s*com\b/gi, replacement: "[redacted email]" },
  { pattern: /\bdiana(?:l)?@privatehealth\.com\b/gi, replacement: "[redacted email]" },
  { pattern: /\bJason[ ._-]*Laster\b/gi, replacement: "the caregiver" },
  { pattern: /\bDiana[ ._-]*(?:Laster|Pechter)\b/gi, replacement: "the patient" },
  { pattern: /\b(?:Laster|Pechter),\s*Diana\b/gi, replacement: "the patient" },
  { pattern: /\b(?:Lasters?|Pechters?)\b/gi, replacement: "[redacted surname]" },
  // This package is public. Use ranges rather than publishing additional
  // exact medical identifiers, contact details or payment information.
  { pattern: /(?<!\d)(?:88855|79476|64500)\d{3}(?!\d)/g, replacement: "[redacted MRN]" },
  { pattern: /\bA1830\d{3}\b/gi, replacement: "[redacted patient ID]" },
  { pattern: /\b(?:12[/-]11[/-](?:19)?89|1989-?12-?11|11[- ]Dec(?:ember)?[- ]1989|Dec(?:ember)?\.?\s+11,?\s+1989)\b/gi, replacement: "[redacted DOB]" },
  { pattern: /\b(?:\d{1,5}\s+Coronado(?:\s+Ave(?:nue)?\b)?|Coronado\s+Ave(?:nue)?\b)\.?(?:[ ,]+Oakland[ ,]+CA(?:[ ,]+\d{5}(?:-\d{4})?)?)?/gi, replacement: "[redacted address]" },
  { pattern: /(?:\+?1[ .-]*)?\(?914\)?[\s.\u2010-\u2015-]*806[\s.\u2010-\u2015-]*\d{4}\b/g, replacement: "[redacted phone]" },
  { pattern: /\bcard ending\s+\d{4}\b/gi, replacement: "[redacted card]" },
  { pattern: /s3:\/\/diana-omics-[^\s)"'<>]+/gi, replacement: "[private storage]" },
];

/**
 * Parse `sites.config.piiPatterns` strings into `PiiPattern[]`.
 *
 * Supported entry forms:
 *   1. JSON object: `{"pattern":"<regex>","flags":"gi","replacement":"<text>"}`
 *   2. Slash-delimited: `/<regex>/<flags>=><replacement>`
 *
 * Invalid entries are skipped with a console warning rather than
 * thrown — a malformed entry should not crash a publish or render.
 */
export function parseSitePiiPatterns(input: string[] | undefined): PiiPattern[] {
  if (!input || input.length === 0) return [];
  const out: PiiPattern[] = [];
  for (const entry of input) {
    try {
      if (entry.trim().startsWith("{")) {
        const obj = JSON.parse(entry) as {
          pattern: string;
          flags?: string;
          replacement?: string;
        };
        out.push({
          pattern: new RegExp(obj.pattern, obj.flags ?? "g"),
          replacement: obj.replacement ?? "",
        });
        continue;
      }
      const slashMatch = entry.match(/^\/(.+)\/([a-z]*)=>(.*)$/);
      if (slashMatch) {
        out.push({
          pattern: new RegExp(slashMatch[1], slashMatch[2]),
          replacement: slashMatch[3],
        });
        continue;
      }
      console.warn(`[pii] unparseable pattern, skipped: ${entry.slice(0, 60)}`);
    } catch (err) {
      console.warn(
        `[pii] pattern compile failed, skipped: ${(err as Error).message}`,
      );
    }
  }
  return out;
}

/** Site rules can extend, but cannot accidentally disable, Diana's minimum policy. */
export function sitePiiPatterns(siteSlug: string, entries?: string[]): PiiPattern[] {
  const configured = parseSitePiiPatterns(entries);
  return siteSlug === "diana" ? [...DIANA_FALLBACK_REPLACEMENTS, ...configured] : configured;
}

export function redactMetadata<T extends { title: string; description?: string | null }>(
  page: T, patterns: PiiPattern[],
): T {
  return {
    ...page,
    title: applyPiiRedactions(page.title, { patterns }),
    ...(page.description ? { description: applyPiiRedactions(page.description, { patterns }) } : {}),
  };
}

function normalizeReplacement(
  replacement: string,
  isBlock: boolean
): string {
  if (!replacement) {
    return isBlock ? "\n\n" : "";
  }

  return isBlock ? `\n${replacement}\n` : replacement;
}

export function normalizeMarkdownWhitespace(markdown: string): string {
  return markdown
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseAttributes(raw: string | undefined): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!raw) return attrs;

  for (const match of raw.matchAll(ATTRIBUTE_RE)) {
    const key = match[1].trim().toLowerCase();
    attrs[key] = match[2] ?? match[3] ?? match[4] ?? "";
  }

  return attrs;
}

function normalizeSensitiveIncludes(values: string | string[] | undefined) {
  const rawValues = Array.isArray(values) ? values : values ? [values] : [];
  return Array.from(
    new Set(
      rawValues
        .flatMap((value) => value.split(/[,\s]+/))
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

type RedactionAttributes = {
  fallback?: string;
  sensitiveIncludes: string[];
};

function parseRedactionAttributes(
  raw: string | undefined,
  label: string | undefined,
): RedactionAttributes {
  const attrs = parseAttributes(raw);
  return {
    fallback: attrs.fallback ?? attrs.label ?? label,
    sensitiveIncludes: normalizeSensitiveIncludes(
      attrs["sensitive-include"] ?? attrs.sensitiveinclude,
    ),
  };
}

function parseBlockRedactionAttributes(raw: string | undefined) {
  const source = raw ?? "";
  const labelMatch = source.match(/\[(.*?)\]/);
  const label = labelMatch?.[1]?.trim();
  const attrSource = labelMatch
    ? `${source.slice(0, labelMatch.index)} ${source.slice(
        (labelMatch.index ?? 0) + labelMatch[0].length,
      )}`
    : source;

  return parseRedactionAttributes(attrSource, label);
}

function canRevealSensitiveRedaction(
  requiredIncludes: string[],
  grantedIncludes: Set<string>,
) {
  return (
    requiredIncludes.length > 0 &&
    requiredIncludes.some((include) => grantedIncludes.has(include))
  );
}

function applyFallbackRedactions(
  markdown: string,
  patterns: PiiPattern[],
): string {
  return patterns.reduce(
    (output, { pattern, replacement }) => output.replace(pattern, replacement),
    markdown
  );
}

function preserveMarkdownLinkDestinations(
  markdown: string,
  transform: (content: string) => string,
): string {
  const destinations: string[] = [];
  const stash = (destination: string) => {
    const token = `__ONCOBASE_LINK_DEST_${destinations.length}__`;
    // Preserve safe URLs byte for byte. Never restore a personal mailto,
    // profile URL or filename under a redacted label (including references).
    let decoded = destination;
    try { decoded = decodeURIComponent(destination); } catch { /* literal % */ }
    destinations.push(transform(destination) === destination &&
      (decoded === destination || transform(decoded) === decoded) ? destination : "#redacted");
    return token;
  };

  // Reference definitions contain "]:" and inline links "](": skip each
  // full-text scan when its marker is absent.
  const withoutReferences = markdown.includes("]:")
    ? markdown.replace(
        /^([ \t]{0,3}\[[^\]\n]+\]:[ \t]*)(<[^>\n]*>|[^ \t\n]+)([^\n]*)$/gm,
        (_match, prefix: string, destination: string, suffix: string) =>
          `${prefix}${stash(destination)}${suffix}`,
      )
    : markdown;
  const protectedMarkdown = withoutReferences.includes("](")
    ? withoutReferences.replace(
        /(!?\[[^\]\n]+\]\()([^)\s]+)((?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\))/g,
        (_match, prefix: string, destination: string, suffix: string) =>
          `${prefix}${stash(destination)}${suffix}`,
      )
    : withoutReferences;

  const transformed = transform(protectedMarkdown);
  if (destinations.length === 0) return transformed;

  // One pass over the text, not one full scan per destination: link-heavy
  // pages (hundreds of source links) otherwise cost quadratic time. A restored
  // destination is never rescanned for tokens.
  return transformed.replace(
    /__ONCOBASE_LINK_DEST_(\d+)__/g,
    (token, index: string) => destinations[Number(index)] ?? token,
  );
}

export function applyPiiRedactions(
  markdown: string,
  {
    mode = "redacted",
    patterns,
    sensitiveIncludes,
  }: ApplyPiiRedactionsOptions = {}
): string {
  // When no explicit patterns are provided, fall back to the Diana
  // defaults for legacy callers. Multi-site callers use sitePiiPatterns.
  const effectivePatterns = patterns ?? DIANA_FALLBACK_REPLACEMENTS;
  const grantedSensitiveIncludes = new Set(
    normalizeSensitiveIncludes(sensitiveIncludes),
  );
  const redact = (
    content: string,
    attrs: RedactionAttributes,
    isBlock: boolean,
  ) => {
    if (
      mode === "revealed" ||
      canRevealSensitiveRedaction(attrs.sensitiveIncludes, grantedSensitiveIncludes)
    ) {
      return content;
    }

    return normalizeReplacement(attrs.fallback ?? "", isBlock);
  };

  // Every block tag contains ":::redact"; skip the line-anchored scan when
  // the text has none (most pages). Search preparation redacts every page.
  const withoutBlocks = markdown.includes(":::redact")
    ? replaceBlockRedactions(markdown, (attrs, content) =>
        redact(content, parseBlockRedactionAttributes(attrs), true),
      )
    : markdown;

  const withoutInline = withoutBlocks.replace(
    INLINE_REDACTION_RE,
    (
      _match,
      attrs: string | undefined,
      content: string
    ) => redact(content, parseRedactionAttributes(attrs, undefined), false)
  );

  const withFallbacks =
    mode === "redacted"
      ? preserveMarkdownLinkDestinations(withoutInline, (content) =>
          applyFallbackRedactions(content, effectivePatterns)
        )
      : withoutInline;

  return normalizeMarkdownWhitespace(withFallbacks);
}

export function shouldShowPii(
  value: string | string[] | undefined
): boolean {
  const normalized = Array.isArray(value) ? value[0] : value;
  if (!normalized) {
    return false;
  }

  return TRUTHY_VALUES.has(normalized.toLowerCase());
}
