/**
 * Cheap, deterministic oncology facet parser inspired by onco-reference's entity ontology
 * (topics/modalities, drugs, clinical trials, and targets/biomarkers).
 * Runs across 15,890+ posts in < 1s with zero LLM cost.
 */

export type FacetKind = "topics" | "drugs" | "trials" | "targets";

export type FacetDef = {
  id: string;
  label: string;
  patterns: RegExp[];
};

const wb = (src: string, flags = "i") => new RegExp(`\\b(?:${src})\\b`, flags);

export const TOPIC_DEFS: FacetDef[] = [
  { id: "tnbc", label: "TNBC", patterns: [wb("tnbc|mtnbc|etnbc|triple[-\\s]negative\\s+breast")] },
  { id: "adc", label: "ADCs", patterns: [wb("adcs?|antibody[-\\s]drug\\s+conjugates?|top1\\s+adc|topo[-\\s]?1i?|dxd|deruxtecan|govitecan|vedotin|mertansine|emtansine|tesirine|tirumotecan|pelitecan")] },
  { id: "immunotherapy", label: "Immunotherapy", patterns: [wb("immunotherap(?:y|ies)|checkpoint\\s+inhibitor|anti[-\\s]?pd[-\\s]?1|anti[-\\s]?pd[-\\s]?l1|pembrolizumab|atezolizumab|durvalumab|nivolumab|ipilimumab|pumitamig|bispecific\\s+io")] },
  { id: "ctdna", label: "ctDNA & MRD", patterns: [wb("ctdna|mrd|minimal\\s+residual\\s+disease|liquid\\s+biops(?:y|ies)|signatera|circulating\\s+tumor\\s+dna")] },
  { id: "her2-low", label: "HER2-low / ultralow", patterns: [wb("her2[-\\s]?low|her2[-\\s]?ultralow|her2[-\\s]?ultra[-\\s]?low|destiny[-\\s]?breast04|destiny[-\\s]?breast06")] },
  { id: "vaccines", label: "Cancer Vaccines", patterns: [wb("cancer\\s+vaccines?|neoantigen\\s+vaccines?|mrna\\s+vaccines?|personalized\\s+vaccines?|intismeran|v940|mrna[-\\s]?4157|bnt122|autogene\\s+cevumeran")] },
  { id: "cell-therapy", label: "CAR-T & Cell Therapy", patterns: [wb("car[-\\s]?t|til\\s+therap|tcr[-\\s]?t|cell\\s+therap(?:y|ies)|in\\s+vivo\\s+car")] },
  { id: "parp-hrd", label: "PARP & HRD", patterns: [wb("parp\\s+inhibitor|parpi|olaparib|talazoparib|niraparib|rucaparib|saruparib|hrd|homologous\\s+recombination|synthetic\\s+lethality|brca1|brca2|palb2")] },
  { id: "cdk-endocrine", label: "CDK4/6 & Endocrine", patterns: [wb("cdk4/6|cdk4|ribociclib|abemaciclib|palbociclib|serd|camizestrant|imlunestrant|elacestrant|fulvestrant|aromatase\\s+inhibitor|hr\\+/her2|er\\+/her2")] },
  { id: "bispecifics", label: "Bispecifics & Multispecifics", patterns: [wb("bispecifics?|multispecifics?|t[-\\s]?cell\\s+engagers?|egfr\\s*[x×]\\s*her3|pd[-\\s]?1\\s*[x×]\\s*vegf|pd[-\\s]?l1\\s*[x×]\\s*vegf")] },
  { id: "surgery-radiation", label: "Surgery & Radiation", patterns: [wb("mastectomy|lumpectomy|axillary|sentinel\\s+node|slnb|alnd|pmrt|radiotherapy|radiation\\s+therapy|hypofractionat")] },
  { id: "brain-mets", label: "Brain Metastases", patterns: [wb("brain\\s+met(?:astase|astasis|s)|cns\\s+met|intracranial|leptomeningeal")] },
  { id: "toxicity-ild", label: "Toxicity & ILD", patterns: [wb("pneumonitis|interstitial\\s+lung\\s+disease|\\bild\\b|irae|immune[-\\s]related\\s+adverse|cardiotoxicity|neuropathy|neutropenia|stomatitis")] },
  { id: "resistance", label: "Resistance & Sequencing", patterns: [wb("adc\\s+sequencing|sequencing\\s+adcs?|cross[-\\s]resistance|acquired\\s+resistance|payload\\s+resistance|esr1\\s+mutation")] },
  { id: "fda", label: "FDA & Regulatory", patterns: [wb("fda\\s+approv|accelerated\\s+approval|breakthrough\\s+therapy|odac|pdufa|complete\\s+response\\s+letter|crl|ema\\s+approv")] },
  { id: "ai-bio", label: "AI & Frontier Bio", patterns: [wb("alphafold|protein\\s+design|foundation\\s+model|ai\\s+drug\\s+discovery|virtual\\s+cell|crispr|gene\\s+editing|base\\s+editing|prime\\s+editing")] },
  { id: "conferences", label: "ASCO / ESMO / SABCS", patterns: [wb("asco\\d{2}|esmo\\d{2}|sabcs\\d{2}|asco\\s+20\\d{2}|esmo\\s+20\\d{2}|sabcs\\s+20\\d{2}|#asco|#esmo|#sabcs")] },
];

export const DRUG_DEFS: FacetDef[] = [
  { id: "t-dxd", label: "T-DXd", patterns: [wb("t[-\\s]?dxd|trastuzumab\\s+deruxtecan|enhertu|ds[-\\s]?8201")] },
  { id: "dato-dxd", label: "Dato-DXd", patterns: [wb("dato[-\\s]?dxd|datopotamab\\s+deruxtecan|datroway|ds[-\\s]?1062")] },
  { id: "sacituzumab-govitecan", label: "Sacituzumab govitecan", patterns: [wb("sacituzumab\\s+govitecan|trodelvy|immu[-\\s]?132")] },
  { id: "pembrolizumab", label: "Pembrolizumab", patterns: [wb("pembrolizumab|pembro|keytruda")] },
  { id: "her3-dxd", label: "HER3-DXd", patterns: [wb("her3[-\\s]?dxd|patritumab\\s+deruxtecan|u3[-\\s]?1402")] },
  { id: "sac-tmt", label: "Sac-TMT", patterns: [wb("sac[-\\s]?tmt|sacituzumab\\s+tirumotecan|skb264|mk[-\\s]?2870")] },
  { id: "iza-bren", label: "Iza-bren", patterns: [wb("iza[-\\s]?bren|izalontamab|bl[-\\s]?b01d1")] },
  { id: "olaparib", label: "Olaparib", patterns: [wb("olaparib|lynparza")] },
  { id: "capecitabine", label: "Capecitabine", patterns: [wb("capecitabine|xeloda")] },
  { id: "ribociclib", label: "Ribociclib", patterns: [wb("ribociclib|kisqali")] },
  { id: "abemaciclib", label: "Abemaciclib", patterns: [wb("abemaciclib|verzenio")] },
  { id: "palbociclib", label: "Palbociclib", patterns: [wb("palbociclib|ibrance")] },
  { id: "camizestrant", label: "Camizestrant", patterns: [wb("camizestrant|azd9833")] },
  { id: "imlunestrant", label: "Imlunestrant", patterns: [wb("imlunestrant")] },
  { id: "elacestrant", label: "Elacestrant", patterns: [wb("elacestrant|orserdu")] },
  { id: "capivasertib", label: "Capivasertib", patterns: [wb("capivasertib|truqap")] },
  { id: "inavolisib", label: "Inavolisib", patterns: [wb("inavolisib|itovebi")] },
  { id: "tucatinib", label: "Tucatinib", patterns: [wb("tucatinib|tukysa")] },
  { id: "t-dm1", label: "T-DM1", patterns: [wb("t[-\\s]?dm1|trastuzumab\\s+emtansine|kadcyla")] },
  { id: "trastuzumab", label: "Trastuzumab", patterns: [wb("trastuzumab(?!\\s+(?:deruxtecan|emtansine))|herceptin")] },
  { id: "pertuzumab", label: "Pertuzumab", patterns: [wb("pertuzumab|perjeta")] },
  { id: "atezolizumab", label: "Atezolizumab", patterns: [wb("atezolizumab|tecentriq")] },
  { id: "durvalumab", label: "Durvalumab", patterns: [wb("durvalumab|imfinzi")] },
  { id: "nivolumab", label: "Nivolumab", patterns: [wb("nivolumab|opdivo")] },
  { id: "carboplatin", label: "Carboplatin", patterns: [wb("carboplatin")] },
  { id: "paclitaxel", label: "Paclitaxel", patterns: [wb("(?:nab[-\\s]?)?paclitaxel|taxol|abraxane")] },
  { id: "fulvestrant", label: "Fulvestrant", patterns: [wb("fulvestrant|faslodex")] },
  { id: "neratinib", label: "Neratinib", patterns: [wb("neratinib|nerlynx")] },
  { id: "talazoparib", label: "Talazoparib", patterns: [wb("talazoparib|talzenna")] },
  { id: "saruparib", label: "Saruparib", patterns: [wb("saruparib|azd5305")] },
  { id: "pumitamig", label: "Pumitamig", patterns: [wb("pumitamig|bnt327|pm8002")] },
  { id: "ivonescimab", label: "Ivonescimab", patterns: [wb("ivonescimab|ak112|smt112")] },
  { id: "intismeran", label: "Intismeran (V940)", patterns: [wb("intismeran|v940|mrna[-\\s]?4157")] },
  { id: "enfortumab-vedotin", label: "Enfortumab vedotin", patterns: [wb("enfortumab(?:\\s+vedotin)?|padcev")] },
  { id: "osimertinib", label: "Osimertinib", patterns: [wb("osimertinib|tagrisso")] },
  { id: "alpelisib", label: "Alpelisib", patterns: [wb("alpelisib|piqray")] },
  { id: "everolimus", label: "Everolimus", patterns: [wb("everolimus|afinitor")] },
  { id: "tamoxifen", label: "Tamoxifen", patterns: [wb("tamoxifen")] },
  { id: "letrozole", label: "Letrozole", patterns: [wb("letrozole")] },
  { id: "glp-1", label: "GLP-1 agonists", patterns: [wb("glp[-\\s]?1|semaglutide|tirzepatide|ozempic|wegovy|mounjaro|zepbound|orforglipron|retatrutide")] },
];

export const TARGET_DEFS: FacetDef[] = [
  { id: "her2", label: "HER2", patterns: [wb("her2|erbb2")] },
  { id: "trop2", label: "TROP2", patterns: [wb("trop[-\\s]?2")] },
  { id: "her3", label: "HER3", patterns: [wb("her3|erbb3")] },
  { id: "pd-l1", label: "PD-1 / PD-L1", patterns: [wb("pd[-\\s]?l1|pd[-\\s]?1|cps\\s*[≥>=]+\\s*\\d+")] },
  { id: "brca", label: "BRCA1/2", patterns: [wb("brca1/2|brca1|brca2|gbrca|brca")] },
  { id: "esr1", label: "ESR1", patterns: [wb("esr1")] },
  { id: "pik3ca", label: "PIK3CA", patterns: [wb("pik3ca|pi3k")] },
  { id: "egfr", label: "EGFR", patterns: [wb("egfr")] },
  { id: "kras", label: "KRAS", patterns: [wb("kras|g12c|g12d")] },
  { id: "b7-h3", label: "B7-H3", patterns: [wb("b7[-\\s]?h3|cd276")] },
  { id: "nectin-4", label: "Nectin-4", patterns: [wb("nectin[-\\s]?4")] },
  { id: "vegf", label: "VEGF", patterns: [wb("vegf[-\\s]?a?|vegfr")] },
  { id: "tils", label: "TILs", patterns: [wb("stils?|tils|tumor[-\\s]infiltrating\\s+lymphocytes")] },
  { id: "pam50", label: "PAM50 / Oncotype", patterns: [wb("pam50|oncotype|mammaprint|prosigna|endopredict")] },
  { id: "akt-pten", label: "AKT / PTEN", patterns: [wb("akt1|pten|pi3k/akt")] },
  { id: "tp53", label: "TP53", patterns: [wb("tp53|p53")] },
];

/** Canonical trial normalization for regex-extracted clinical trial acronyms. */
const CANONICAL_TRIAL_LABELS: Record<string, string> = {
  MONARCHE: "monarchE",
  NATALEE: "NATALEE",
  PATINA: "PATINA",
  TAILORX: "TAILORx",
  OLYMPIA: "OlympiA",
  OLYMPIAD: "OlympiAD",
  RXPONDER: "RxPONDER",
  KATHERINE: "KATHERINE",
  SATEEN: "SATEEN",
  BEGONIA: "BEGONIA",
  SUPREMO: "SUPREMO",
  SENOMAC: "SENOMAC",
  POSNOC: "POSNOC",
  AXSANA: "AXSANA",
  PEARLY: "PEARLY",
  MIRINAE: "MIRINAE",
  PLANET: "PLANeT",
  NEOTRACT: "NeoTRACT",
  EMERALD: "EMERALD",
  S1418: "S1418",
  "CREATE-X": "CREATE-X",
  "PREDICT-DNA": "PREDICT-DNA",
};

const TRIAL_REGEX =
  /\b(KEYNOTE[-\s]?\d+[A-Z]?|DESTINY-[A-Za-z]+[-\s]?\d+[A-Z]?|TROPION-[A-Za-z]+[-\s]?\d+[A-Z]?|HERTHENA-[A-Za-z]+[-\s]?\d+|ASCENT[-\s]?\d+[A-Z]?|CheckMate[-\s]?\d+[A-Z]?|IMpassion\d+|CAPItello[-\s]?\d+|EMBER[-\s]?\d+|INAVO\d+|OlympiAD?|monarchE|NATALEE|PATINA|KATHERINE|CREATE-X|TAILORx|RxPONDER|I-SPY\s?2(?:\.\d)?|NSABP\s?B-?\d+|S1418|Gepar[A-Z][a-z]+|TROPiCS[-\s]?\d+|PALOMA[-\s]?\d+|MONALEESA[-\s]?\d+|MONARCH[-\s]?\d+|SOLAR[-\s]?\d+|SERENA[-\s]?\d+|VERITAC[-\s]?\d+|EMERALD|HER2CLIMB(?:-\d+)?|BEGONIA|SATEEN|SUPREMO|SENOMAC|POSNOC|AXSANA|PEARLY|MIRINAE|PLANeT|NeoTRACT|PREDICT-DNA|NCT\d{8})\b/gi;

export function normalizeTrialName(raw: string): { id: string; label: string } {
  const cleaned = raw.trim().replace(/\s+/g, "-");
  const upper = cleaned.toUpperCase();

  // Normalize missing hyphen between family prefix and digits (e.g. KEYNOTE522 -> KEYNOTE-522, SERENA6 -> SERENA-6)
  const familyHyphen = upper.match(
    /^(KEYNOTE|ASCENT|CHECKMATE|CAPITELLO|EMBER|TROPICS|PALOMA|MONALEESA|MONARCH|SOLAR|SERENA|VERITAC)-?(\d+[A-Z]?)$/,
  );
  if (familyHyphen) {
    const fam = familyHyphen[1]!;
    const num = familyHyphen[2]!;
    const prettyFam =
      fam === "CHECKMATE" ? "CheckMate" : fam === "CAPITELLO" ? "CAPItello" : fam === "TROPICS" ? "TROPiCS" : fam;
    const label = `${prettyFam}-${num}`;
    return { id: label.toLowerCase(), label };
  }

  // DESTINY-Breast04 / TROPION-Breast02 / HERTHENA-Lung02
  const adcTrial = upper.match(/^(DESTINY|TROPION|HERTHENA)-([A-Z]+)-?(\d+[A-Z]?)$/);
  if (adcTrial) {
    const organ = adcTrial[2]![0] + adcTrial[2]!.slice(1).toLowerCase();
    const label = `${adcTrial[1]}-${organ}${adcTrial[3]}`;
    return { id: label.toLowerCase(), label };
  }

  if (upper.startsWith("I-SPY")) {
    const label = upper.replace(/^I-SPY-?/, "I-SPY");
    return { id: label.toLowerCase(), label };
  }
  if (upper.startsWith("NSABP")) {
    const m = upper.match(/^NSABP-?B-?(\d+)$/);
    const label = m ? `NSABP B-${m[1]}` : upper;
    return { id: label.toLowerCase().replace(/\s+/g, "-"), label };
  }
  if (upper.startsWith("IMPASSION")) {
    const label = `IMpassion${upper.slice("IMPASSION".length)}`;
    return { id: label.toLowerCase(), label };
  }
  if (upper.startsWith("GEPAR")) {
    const label = `Gepar${cleaned.slice(5, 6).toUpperCase()}${cleaned.slice(6).toLowerCase()}`;
    return { id: label.toLowerCase(), label };
  }
  if (upper.startsWith("HER2CLIMB")) {
    const label = upper.replace("HER2CLIMB", "HER2CLIMB");
    return { id: label.toLowerCase(), label };
  }
  if (CANONICAL_TRIAL_LABELS[upper]) {
    const label = CANONICAL_TRIAL_LABELS[upper]!;
    return { id: label.toLowerCase(), label };
  }
  return { id: upper.toLowerCase(), label: upper };
}

export type ExtractedFacets = {
  topics: string[];
  drugs: string[];
  trials: Array<{ id: string; label: string }>;
  targets: string[];
};

export function extractFacets(text: string): ExtractedFacets {
  const topics: string[] = [];
  for (const def of TOPIC_DEFS) {
    if (def.patterns.some((re) => re.test(text))) topics.push(def.id);
  }

  const drugs: string[] = [];
  for (const def of DRUG_DEFS) {
    if (def.patterns.some((re) => re.test(text))) drugs.push(def.id);
  }

  const targets: string[] = [];
  for (const def of TARGET_DEFS) {
    if (def.patterns.some((re) => re.test(text))) targets.push(def.id);
  }

  const trialSeen = new Map<string, string>();
  for (const match of text.matchAll(TRIAL_REGEX)) {
    const norm = normalizeTrialName(match[0]);
    if (!trialSeen.has(norm.id)) trialSeen.set(norm.id, norm.label);
  }

  return {
    topics,
    drugs,
    trials: [...trialSeen.entries()].map(([id, label]) => ({ id, label })),
    targets,
  };
}
