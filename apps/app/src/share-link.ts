// The Diana site password is public (about/agent-access), and the page gate
// exchanges ?token=<site password> for a gate cookie. Copied links carry it so
// they open for someone who has never signed in. Tenant sites keep their own
// passwords, so only diana-tnbc.com links get the token.
const DIANA_HOSTS = new Set(["diana-tnbc.com", "www.diana-tnbc.com"]);
const DIANA_SITE_TOKEN = "diana";

export function shareableUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("token");
  if (DIANA_HOSTS.has(url.hostname)) url.searchParams.set("token", DIANA_SITE_TOKEN);
  return url.toString();
}
