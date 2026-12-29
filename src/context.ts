import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Observation } from "./goals.ts";
import type { ContextSource, Store } from "./store.ts";
import type { Unit } from "./analysis.ts";

type Threads = BbPluginApi["sdk"]["threads"];

function indexCheck(store: Store) {
  // Reuse only within a synchronous pass. A refresh may run at every await.
  const rows = new Map<string, ReturnType<Store["source"]>>();
  return (s: ContextSource) => {
    if (!rows.has(s.id)) rows.set(s.id, store.source(s.id));
    const row = rows.get(s.id);
    return (
      row && !row.failed && row.project === s.project && row.parent === s.parent
    );
  };
}

// A generated title or summary can quote *any* input, including one of the
// other candidates. Track the union of their sources across generations.
export async function contextFor(
  store: Store,
  threads: Threads,
  unit: Unit,
  policy: string,
  excluded: string[],
  text: string,
  signal: AbortSignal,
) {
  const rows = store.candidates(policy, unit.day);
  const indexed = indexCheck(store);
  const candidates = new Map<
    string,
    { task: Observation; sources: ContextSource[]; score: number }
  >();
  for (const { observations, sources } of rows) {
    if (sources.some((s) => excluded.includes(s.project) || !indexed(s)))
      continue;
    for (const task of observations) {
      if (
        task.unassigned ||
        task.run !== unit.run ||
        task.at > unit.at ||
        task.projects.some((p) => excluded.includes(p)) ||
        !task.evidence.every((e) => store.available(e))
      )
        continue;
      if ((candidates.get(task.id)?.task.at ?? -1) >= task.at) continue;
      const related = task.evidence.some((e) =>
        unit.chain.some((m) => m.thread === e.thread),
      );
      const hits = task.title
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 3 && text.includes(w)).length;
      const score = Number(related) * 20 + hits;
      candidates.set(task.id, { task, sources, score });
    }
  }
  const shortlist = [...candidates.values()]
    .sort((a, b) => b.score - a.score || b.task.at - a.task.at)
    .slice(0, 32);
  const ids = [
    ...new Set([
      ...shortlist.flatMap((c) => c.sources.map((s) => s.id)),
      ...unit.chain.map((m) => m.thread),
    ]),
  ];
  const verified = new Map<string, ContextSource>();
  // Batch the live checks. A thread absent from both inventories, moved
  // since indexing, hidden, or changed under a different parent is unsafe.
  for (let i = 0; i < ids.length; i += 100) {
    const threadIds = ids.slice(i, i + 100);
    for (const archived of [false, true]) {
      const list = await threads.list({
        threadIds,
        archived,
        limit: 100,
        includeHidden: false,
        signal,
      });
      for (const t of list) {
        if (
          t.visibility === "visible" &&
          t.deletedAt == null &&
          !excluded.includes(t.projectId)
        ) {
          verified.set(t.id, {
            id: t.id,
            project: t.projectId,
            parent: t.parentThreadId,
          });
        }
      }
    }
  }
  signal.throwIfAborted();
  const stillIndexed = indexCheck(store);
  const sources = new Map<string, ContextSource>();
  const tasks: Observation[] = [];
  for (const row of shortlist) {
    if (
      !row.sources.every((s) => {
        const live = verified.get(s.id);
        return (
          live &&
          live.project === s.project &&
          live.parent === s.parent &&
          stillIndexed(s)
        );
      }) ||
      !row.task.evidence.every((e) => store.available(e))
    )
      continue;
    tasks.push(row.task);
    for (const s of row.sources) sources.set(s.id, s);
  }
  for (const m of unit.chain) {
    const source = verified.get(m.thread);
    if (
      !source ||
      !stillIndexed(source) ||
      source.project !== m.project ||
      !store.available(m)
    )
      throw Error("Source changed");
    sources.set(m.thread, {
      id: m.thread,
      project: m.project,
      parent: source.parent,
    });
  }
  return { tasks, sources: [...sources.values()] };
}
