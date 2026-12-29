import { units } from "./analysis.ts";
import { add, monday } from "./dates.ts";
import type { View } from "./journal.ts";
import type { Options } from "./providers.ts";
import type { Store } from "./store.ts";

type Entry = {
  at: number;
  day: string;
  origin: "Personal" | "Background" | "Unknown";
  delegated: boolean;
  request: number | null;
  result: number | null;
  progress: number | null;
  replies: number;
};
type Conversation = {
  id: string;
  title: string;
  project: string;
  entries: Entry[];
  unavailable: boolean;
};

// Only the local panel needs titles and activity drill-down. No transcript
// bodies, names or activity payloads are added to assessments or prompts.
export function activity(
  store: Store,
  report: View,
  names: Map<string, string>,
  opts: Options,
) {
  const { from, to, date, threeDays } = report;
  const start = threeDays ? from : monday(date);
  const end = threeDays ? to : add(start, 6);
  const all = store.messages(start, end);
  const active = new Map<string, Set<string>>();
  for (const m of all) {
    if (m.kind === "Progress") continue;
    if (!active.has(m.day)) active.set(m.day, new Set());
    active.get(m.day)!.add(m.thread);
  }
  const conversations = new Map<string, Conversation>();
  const selected = all.filter((m) => m.day >= from && m.day <= to);
  for (const u of units(store, selected, { ...opts, mode: "progress" })) {
    const first = u.messages[0];
    const id = first.thread;
    if (!conversations.has(id))
      conversations.set(id, {
        id,
        title: names.get(id) || "Untitled thread",
        project: first.project,
        entries: [],
        unavailable: !!store.source(id)?.failed,
      });
    const replies = u.messages.filter((m) => m.kind === "Result");
    conversations.get(id)!.entries.push({
      at: u.at,
      day: u.day,
      origin: u.unknown ? "Unknown" : u.run ? "Background" : "Personal",
      delegated: u.chain.length > 1,
      request: u.messages.find((m) => m.kind === "Request")?.seq ?? null,
      result: replies.at(-1)?.seq ?? null,
      progress: u.messages.findLast((m) => m.kind === "Progress")?.seq ?? null,
      replies: replies.length,
    });
  }
  return {
    chart: Object.fromEntries([...active].map(([day, ids]) => [day, ids.size])),
    conversations: [...conversations.values()]
      .map((t) => ({ ...t, entries: t.entries.reverse() }))
      .sort((a, b) => b.entries[0].at - a.entries[0].at),
  };
}
export type Activity = ReturnType<typeof activity>;
