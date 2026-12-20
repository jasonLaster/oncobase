// Join only explicit corpus relations and exact publication identifiers in a trial's links.
// A citation alone does not establish that the publication reports that trial.
export function studyLinks(entities) {
  const papers = entities.filter((e) => e.kind === "paper"),
    trials = entities.filter((e) => e.kind === "trial");
  const ids = new Map(entities.map((e) => [e.id, e]));
  const doi = new Map(),
    pubmed = new Map(),
    pairs = new Map();
  function index(map, k, p) {
    if (k) map.set(k, map.has(k) ? null : p);
  }
  function link(t, p, source) {
    if (t?.kind !== "trial" || p?.kind !== "paper") return;
    const key = t.id + "/" + p.id;
    if (!pairs.has(key))
      pairs.set(key, [t.id, t.name, p.id, p.pmid || "", p.name, p.year, p.studyRole, source, p.journal]);
  }
  for (const p of papers) {
    index(doi, p.doi?.toLowerCase(), p);
    index(pubmed, p.pmid, p);
    for (const id of p.trials ?? []) link(ids.get(id), p, "paper");
  }
  for (const t of trials) {
    for (const id of t.keyPapers ?? []) link(t, ids.get(id), "key paper");
    for (const { url } of t.links ?? []) {
      const d = url.match(/^https?:\/\/(?:dx\.)?doi\.org\/(10\.[^?#]+)(?:[?#].*)?$/i);
      const m = url.match(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?(?:[?#].*)?$/i);
      if (d) link(t, doi.get(d[1].toLowerCase()), "DOI");
      if (m) link(t, pubmed.get(m[1]), "PMID");
    }
  }
  return [...pairs.values()];
}
