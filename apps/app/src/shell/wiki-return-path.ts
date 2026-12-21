// Where "Back to wiki" in the chat header goes: the last reader page visited
// in this tab, so leaving a chat returns to the page that started it.
const NON_WIKI_PREFIXES = ["/chat", "/admin", "/login", "/sign-in"];

let lastWikiPath = "/";

function isWikiPath(pathname: string) {
  return !NON_WIKI_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function rememberWikiPath(pathname: string, search = "", hash = "") {
  if (isWikiPath(pathname)) lastWikiPath = `${pathname}${search}${hash}`;
}

/** A same-origin `?returnTo=` wins (the command palette links to chat with one). */
export function wikiReturnPath(search = "") {
  const returnTo = new URLSearchParams(search).get("returnTo");
  if (returnTo?.startsWith("/") && !returnTo.startsWith("//")) {
    const pathname = returnTo.split(/[?#]/, 1)[0]!;
    if (isWikiPath(pathname)) return returnTo;
  }
  return lastWikiPath;
}
