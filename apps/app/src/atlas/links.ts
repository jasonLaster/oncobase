export function destination(key: string, params: URLSearchParams) {
  const next = new URLSearchParams({ node: key });
  for (const field of ["case", "review"])
    if (params.has(field)) next.set(field, params.get(field)!);
  return "?" + next;
}
