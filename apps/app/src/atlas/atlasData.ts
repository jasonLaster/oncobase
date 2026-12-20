export type Label = {
  key: string;
  type: string;
  title: string;
  detail?: string;
  relation?: string;
  tier?: string;
  estimates?: Label[];
  study?: string;
  year?: number;
  value?: string;
  context?: string;
  cohort?: string;
};
type Grade = {
  start: string;
  tier: string;
  ledger: { steps: number; domain: string; reason: string }[];
};
type Entry = {
  label: Label;
  left: Label[];
  right: Label[];
  slice?: string;
  paper?: string;
  grade?: Grade;
  body?: Record<string, any>;
};
export type Selection = Entry & {
  body: Record<string, any>;
  siblings: Label[];
};
const edition = "0aa23ed36";
async function decompress<T>(name: string): Promise<T> {
  const response = await fetch("/atlas/" + edition + "/" + name + ".gz");
  if (!response.ok || !response.body)
    throw Error("Could not read the Atlas index.");
  const bytes = await response.blob();
  const magic = new Uint8Array(await bytes.slice(0, 2).arrayBuffer());
  if (magic[0] !== 31 || magic[1] !== 139)
    return JSON.parse(await bytes.text());
  return new Response(
    bytes.stream().pipeThrough(new DecompressionStream("gzip")),
  ).json();
}
let catalog: Promise<Label[]> | undefined;
export function searchIndex() {
  return (catalog ??= decompress<Label[]>("catalog").catch((e) => {
    catalog = undefined;
    throw e;
  }));
}
const bins = new Map<number, Promise<Record<string, Entry>>>();
export async function entry(key: string) {
  let n = 0;
  for (const c of key) n = (31 * n + c.charCodeAt(0)) >>> 0;
  const slot = n % 48;
  if (!bins.has(slot)) {
    if (bins.size >= 10) bins.delete(bins.keys().next().value!);
    bins.set(
      slot,
      decompress<Record<string, Entry>>(String(slot)).catch((e) => {
        bins.delete(slot);
        throw e;
      }),
    );
  }
  const item = (await bins.get(slot)!)[key];
  if (!item?.label)
    throw Error(
      "Record unavailable in this edition. Search for another record.",
    );
  return item;
}
async function query(name: string, args: object, signal: AbortSignal) {
  const response = await fetch(
    "https://expert-gazelle-103.convex.cloud/api/query",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: "explorer:" + name, args }),
      signal,
    },
  );
  if (!response.ok)
    throw Error("Convex request failed (HTTP " + response.status + ").");
  const result = await response.json();
  if (result.status !== "success" || !result.value)
    throw Error("Could not load the record from Convex.");
  return result.value;
}
export async function select(
  key: string,
  signal: AbortSignal,
): Promise<Selection> {
  const [type, id] = key.split(":", 2);
  const [item, version] = await Promise.all([
    entry(key),
    query("overview", {}, signal),
  ]);
  if (!version.stats.commit.startsWith(edition))
    throw Error("The corpus changed. This edition needs a refreshed index.");
  let body = item.body;
  const index = (links: Label[]) => new Map(links.map((l) => [l.key, l]));
  const left = index(item.left),
    right = index(item.right);
  let siblings: Label[] = [];
  if (type === "claim") {
    const data = await query(
      "searchClaims",
      { claimKey: item.slice + "/" + id },
      signal,
    );
    body = data.items.find((r: { claimId: string }) => r.claimId === id)?.body;
  } else if (type === "decision" || type === "result") {
    body = (
      await query(
        "getRevisionHistory",
        {
          kind: type === "decision" ? "decision-model" : "paper-result",
          key: id,
        },
        signal,
      )
    ).body;
    if (item.paper) {
      const paper = await entry("entity:" + item.paper);
      siblings = paper.right.filter(
        (l) => l.type === "result" && l.key !== key,
      );
      for (const l of paper.left)
        if (l.type === "trial" && !left.has(l.key))
          left.set(l.key, { ...l, relation: "Via paper" });
    }
  } else if (type === "entity") {
    const data = await query("getEntity", { entityId: id }, signal);
    body = data.payload;
    for (const edge of Object.values(data.edgesByKind).flat() as {
      direction: string;
      toId: string;
      toName: string;
      toKind: string;
      relation: string;
    }[]) {
      const dest = edge.direction === "out" ? left : right;
      const link = "entity:" + edge.toId;
      if (!dest.has(link) && edge.toName)
        dest.set(link, {
          key: link,
          title: edge.toName,
          type: edge.toKind,
          relation: edge.relation,
        });
    }
  }
  if (!body) throw Error("No public record was returned.");
  // Resolve reciprocal edges before filtering or paging. Prefer outgoing
  // references, keeping papers downstream of the trial they report.
  for (const [id, link] of left) {
    if (item.label.type === "trial" && link.type === "paper" && right.has(id))
      left.delete(id);
    else right.delete(id);
  }
  return {
    ...item,
    left: [...left.values()],
    right: [...right.values()],
    body,
    siblings,
  };
}
