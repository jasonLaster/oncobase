import { sanitizeVocabulary, type ChatDictationConfig, type DictationVocabulary } from "@oncobase/chat/dictation";

/** The server keeps at most 2000 characters of prompt. */
const MAX_PROMPT_CHARS = 1800;

/** Pages whose words help dictation hear the case's vocabulary. The case
 * summaries come first, so their names and drugs win when the list is capped;
 * the glossary fills in the rest. The text is read at runtime through the same
 * access rules and redactions as Copy page, so none of it lives in this repo. */
export const DICTATION_CONTEXT_PAGES = {
  primary: ["about/overview/for-experts", "about/overview/key-context"],
  glossary: ["about/Terminology"],
};

const PROMPT_LEAD = "A reader dictating a question to the research assistant for this cancer-care wiki. Spell drug, gene, trial, assay and clinician names as written in the case summary:";
const MAX_KEYWORDS = 1500;
const MAX_PHRASE_WORDS = 6;

const DRUG = /\b[a-z]{3,}(?:mab|nib|parib|tecan|platin|taxel|rubicin|citabine|phamide|lisib|ciclib|trexate|rolimus|tinib|zumab|ximab|deruxtecan|vedotin|govitecan)\b/gi;
// Gene names, trial and assay codes and acronyms: BRCA1, KEYNOTE-522, RCB-II, HER2.
const CODE = /\b(?:[A-Z][A-Za-z]*[A-Z0-9][A-Za-z0-9]*|[a-z]{1,5}[A-Z]{2,}[A-Za-z0-9]*)(?:[-./][A-Za-z0-9]+)*\b/g;
// Capitalized words in the middle of a sentence: people, places, companies.
const NAME = /(?<=[a-z,;:)]\s)[A-Z][a-z]+(?:[-'][A-Z]?[a-z]+)?(?:\s[A-Z][a-z]+)?\b/g;
const TITLED = /\b(?:Dr|Drs|Prof|Mr|Ms|Mrs)\.?\s+([A-Z][a-z]+(?:[-'][A-Z]?[a-z]+)?)/g;
const COMMON = new Set(["The", "This", "That", "These", "Those", "See", "Use", "If", "In", "On", "For", "And", "But", "Or", "It", "Its", "Is", "A", "An", "As", "At", "By", "Of", "To", "With", "Every", "Each", "No", "Not", "Yes", "All", "Any", "Some", "When", "Where", "Which", "Who", "What", "Why", "How", "After", "Before", "Also", "Most", "More", "Less", "Only", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Explanation", "Learn"]);

/** Markdown to readable text: links keep their labels, markup goes. */
export function markdownToPlainText(markdown: string) {
  return markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, (_, target: string) => target.split("/").at(-1)!.replace(/[-_]/g, " "))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\s*[-|:]+\s*$/gm, " ");
}

const MONTH = /\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\b/;
const VAGUE = /^(?:the|a|an|how|what|why|when|which|if|see|use|this|that|these|our|her|his|their|its|about|as|at|by|for|from|in|on|to|with|and|or|not|no|every|each|all|any|some|more|most|less)\b/i;
const NOISE = new Set(["II", "III", "IV", "OR", "US", "AI", "OK", "A–Z"]);

/** "Residual cancer burden (RCB)" → both forms. Keeps short, term-like
 * phrases and drops dates, measurements and sentence fragments. */
function phraseForms(raw: string) {
  const text = raw.replace(/\s+/g, " ").split(/:\s/)[0]!.replace(/^[\s\-–—;,.·]+|[\s\-–—:;,.·]+$/g, "");
  const paren = text.match(/^(.+?)\s*\(([^()]+)\)$/);
  const forms = paren ? [paren[1]!, paren[2]!] : [text];
  return forms
    .map(form => form.trim())
    .filter(form => form.length >= 2 && form.split(" ").length <= MAX_PHRASE_WORDS
      && /\p{L}/u.test(form) && !/^[\d~<>≤≥]/.test(form) && !MONTH.test(form) && !VAGUE.test(form) && !NOISE.has(form));
}

/** Terms worth hinting from one page, most literal first: codes, drug names
 * and proper names, then labelled phrases. A glossary gives no proper names
 * from its running text, only its terms. */
export function extractKeywords(markdown: string, { names = true } = {}) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  const text = markdownToPlainText(body);
  const terms: string[] = [];
  const phrases: string[] = [];
  for (const [term] of text.matchAll(CODE)) terms.push(...phraseForms(term));
  for (const [term] of text.matchAll(DRUG)) terms.push(term.toLowerCase());
  if (names) {
    for (const [, name] of text.matchAll(TITLED)) terms.push(name!);
    for (const [term] of text.matchAll(NAME)) if (!COMMON.has(term.split(" ")[0]!)) terms.push(...phraseForms(term));
  }
  const label = (raw: string) => phrases.push(...phraseForms(markdownToPlainText(raw)).filter(form => form.split(" ").length <= 4));
  for (const [, match] of body.matchAll(/\*\*([^*\n]{2,80})\*\*/g)) label(match!);
  for (const [, match] of body.matchAll(/^#{1,4}\s+(.+)$/gm)) label(match!);
  for (const [, match] of body.matchAll(/(?<!!)\[([^\]]{2,80})\]\([^)]*\)/g)) label(match!);
  for (const [, match] of body.matchAll(/^\|\s*([^|\n]+?)\s*\|/gm)) label(match!);
  return [...terms, ...phrases].filter(term => !COMMON.has(term));
}

/** The first paragraph of prose, as context for the transcription prompt. */
function leadParagraph(markdown: string) {
  const paragraphs = markdownToPlainText(markdown).split(/\n\s*\n/).map(part => part.replace(/\s+/g, " ").trim());
  return paragraphs.find(part => part.length > 80) ?? "";
}

export function buildDictationVocabulary(primary: string[], glossary: string[]): DictationVocabulary {
  const keywords = [
    ...primary.flatMap(page => extractKeywords(page)),
    ...glossary.flatMap(page => extractKeywords(page, { names: false })),
  ];
  const lead = primary.map(leadParagraph).find(Boolean) ?? "";
  const prompt = lead ? `${PROMPT_LEAD} ${lead}` : PROMPT_LEAD;
  const bounded = prompt.length > MAX_PROMPT_CHARS ? `${prompt.slice(0, MAX_PROMPT_CHARS - 1).replace(/\s+\S*$/, "")}…` : prompt;
  const clean = sanitizeVocabulary({ prompt: bounded, keywords });
  return { ...clean, keywords: clean.keywords?.slice(0, MAX_KEYWORDS) };
}

async function loadPage(slug: string) {
  try {
    const response = await fetch(`/api/page-copy?${new URLSearchParams({ slug })}`, { credentials: "same-origin" });
    return response.ok ? await response.text() : "";
  } catch {
    return "";
  }
}

export async function loadDictationVocabulary() {
  const [primary, glossary] = await Promise.all([
    Promise.all(DICTATION_CONTEXT_PAGES.primary.map(loadPage)),
    Promise.all(DICTATION_CONTEXT_PAGES.glossary.map(loadPage)),
  ]);
  return buildDictationVocabulary(primary.filter(Boolean), glossary.filter(Boolean));
}

export const wikiChatDictation: ChatDictationConfig = {
  apiUrl: "/api/wiki/dictation",
  loadVocabulary: loadDictationVocabulary,
};
