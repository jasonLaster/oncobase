import { aid } from "./claims-decisions-snapshot.json";

/**
 * Reads the stage III lung aid's compiled lookup table, as OnCo's `compileLookupTable` built it at the pinned commit
 * (src/lib/reasoning/eligibility.ts). `index[k]` is the row for the k-th complete set of answers, with the questions
 * as the digits of a mixed-radix number, the first most significant (OnCo's `answerIndex`). A row lists card indices
 * in display order; `?2.3` after a card marks it undetermined and names the questions, by index into `labels`, that
 * would decide it. A card the row does not list is ineligible. Nothing here re-derives eligibility.
 */
export type Answers = Record<string, string>;
export type ShownCard = { id: string; depends?: string[] };

export function answerKey(answers: Answers): number {
  let key = 0;
  for (const input of aid.inputs) {
    const at = input.options.findIndex(([value]) => value === answers[input.id]);
    if (at < 0) throw new Error(`No answer for ${input.id}`);
    key = key * input.options.length + at;
  }
  return key;
}

export function decide(key: number): ShownCard[] {
  const row = aid.table.rows[aid.table.index[key]];
  return row.split(",").map(entry => {
    const [card, open] = entry.split("?");
    const id = aid.cards[Number(card)].id;
    return open === undefined ? { id } : { id, depends: open.split(".").map(i => aid.labels[Number(i)]) };
  });
}
