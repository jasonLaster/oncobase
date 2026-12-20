// Presentation only. Graph identity, lookups and shared links always use the original keys.
const terms = new Map(
  Object.entries({
    "create-x": "CREATE-X",
    "geicam-ciboma": "GEICAM/CIBOMA",
    "sysucc-001": "SYSUCC-001",
    olympia: "OlympiA",
    pacific: "PACIFIC",
    ascent: "ASCENT",
    "ascent-03": "ASCENT-03",
    os: "overall survival",
    pfs: "progression-free survival",
    dfs: "disease-free survival",
    idfs: "invasive disease-free survival",
    io: "immunotherapy",
    gbrca: "germline BRCA",
    itt: "intention-to-treat",
    fas: "full analysis set",
    rct: "randomized trial",
    adc: "antibody–drug conjugate",
    hr: "HR",
    rcb: "RCB",
    tnbc: "TNBC",
    nsclc: "NSCLC",
    brca: "BRCA",
    egfr: "EGFR",
    her2: "HER2",
    siii: "stage III",
    pd1: "PD-1",
    pdl1: "PD-L1",
    ild: "ILD",
    cns: "CNS",
    pcr: "pCR",
  }),
);
const token = /\b(?:create-x|geicam-ciboma|sysucc-001|ascent-03|[a-z0-9]+)\b/gi;
export function readable(id: string) {
  const words = id
    .replace(/^wave\d+[a-z]*-/i, "")
    .replace(/-claim$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b(create x|geicam ciboma|sysucc 001|ascent 03)\b/gi, (s) => s.replace(" ", "-"))
    .replace(token, (s) => terms.get(s.toLowerCase()) ?? s);
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function claimTitle(id: string) {
  const match = id.match(/^(.+?)-(os|pfs|dfs|idfs)-((?:gbrca-)?(?:residual|early|metastatic)-.+)$/);
  if (match) {
    const context = readable(match[3].replace(/^gbrca-residual/, "residual-disease-with-gbrca"))
      .replace(/^Residual /, "residual ")
      .replace(/^Early /, "early ")
      .replace(/^Metastatic /, "metastatic ");
    return readable(match[1]) + " · " + terms.get(match[2]) + " in " + context;
  }
  return readable(id)
    .replace(
      / (overall survival|progression-free survival|invasive disease-free survival|disease-free survival) HR$/,
      " · $1 hazard ratio",
    )
    .replace(/ adjuvant effect untested$/, " · adjuvant effect untested")
    .replace(/ metastatic effect$/, " · effect in metastatic disease")
    .replace(
      / effect carries over after immunotherapy$/,
      " · does the effect carry over after immunotherapy?",
    )
    .replace(/^No reported randomized trial adjuvant /, "No reported randomized trial of adjuvant ");
}
export function resultLabel(key: string, data: unknown) {
  const body = data as
    | {
        cohort?: string;
        landmark?: { value?: number; unit?: string };
        endpoint?: string;
        measure?: string;
        estimate?: number;
      }
    | undefined;
  const cohort = readable((typeof body?.cohort === "string" && body.cohort) || key.split("/").at(-1)!);
  const metric = body?.measure === "hazard-ratio" ? "HR" : body?.measure ? readable(body.measure) : "";
  const value = typeof body?.estimate === "number" ? [metric, body.estimate].filter(Boolean).join(" ") : "";
  const time =
    body?.landmark?.value != null ? [body.landmark.value, body.landmark.unit].filter(Boolean).join(" ") : "";
  return {
    name: cohort,
    subtitle: [body?.endpoint, time, value].filter(Boolean).join(" · "),
  };
}
