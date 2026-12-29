import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { type Store, type Message } from "./store.ts";
import { type Era, add, due, monday, reportingDay } from "./dates.ts";
import { analyze, eligible, policyId, units, type Unit } from "./analysis.ts";
import { aggregate, decorate, type Observation } from "./goals.ts";
import type { Options, Send } from "./providers.ts";

type Assessment = ReturnType<Store["assessments"]>[number];
export const defaults: Options = {
  provider: "codex",
  mode: "standard",
  excluded: [],
};
export function currentEra(store: Store) {
  return store.get<Era[]>("eras", []).at(-1)!;
}
export function setClock(store: Store, clock: Omit<Era, "since">, at: number) {
  const eras = store.get<Era[]>("eras", []);
  const last = eras.at(-1);
  if (
    last &&
    clock.cutoff === last.cutoff &&
    clock.recap === last.recap &&
    clock.zone === last.zone
  )
    return;
  store.put("eras", [...eras, { ...clock, since: last ? at : 0 }]);
  if (!last) store.put("checked", at);
}

// Keep separate analysis units on either side of an actual issuance. A reply
// that arrives at midnight must not rewrite a request assessed at 22:00.
export function period(
  store: Store,
  from: string,
  to: string,
  opts: Options,
  until = Number.MAX_SAFE_INTEGER,
) {
  const rows = store.messages(from, to).filter((m) => m.at <= until);
  const boundaries = new Map(
    (
      store.db
        .prepare("SELECT day,issued FROM report WHERE day BETWEEN ? AND ?")
        .all(from, to) as { day: string; issued: number }[]
    ).map((r) => [r.day, r.issued]),
  );
  const early: Message[] = [],
    late: Message[] = [];
  for (const m of rows)
    (m.at > (boundaries.get(m.day) ?? Infinity) ? late : early).push(m);
  const queue = [
    ...units(store, early, opts),
    ...units(store, late, opts).map((u) => ({ ...u, id: u.id + "/late" })),
  ].sort((a, b) => a.at - b.at);
  const assessed = new Map(
    store
      .assessments(from, to)
      .filter((a) => a.created <= until)
      .map((a) => [a.unit, a]),
  );
  const policy = policyId(opts);
  const pending = queue.filter((u) => {
    const a = assessed.get(u.id);
    return (
      eligible(u) && (!a || a.version !== u.version || a.policy !== policy)
    );
  });
  const assessedUnits = queue
    .filter(eligible)
    .flatMap((u) => assessed.get(u.id) ?? []);
  return { queue, rows, assessedUnits, pending };
}
export function recent(today: string) {
  return { from: add(today, -6), to: today };
}
export type Range = { from: string; to: string };
export function preview(store: Store, range: Range, opts: Options) {
  const p = period(store, range.from, range.to, opts);
  return {
    eligible: new Set(p.queue.filter(eligible).map((u) => u.request)).size,
    excluded: new Set(p.queue.filter((u) => u.excluded).map((u) => u.request))
      .size,
    pending: p.pending.length,
  };
}
export async function processRange(
  store: Store,
  threads: BbPluginApi["sdk"]["threads"],
  range: Range,
  opts: Options,
  send: Send,
  signal: AbortSignal,
  changed = () => {},
) {
  const { pending } = period(store, range.from, range.to, opts);
  for (const u of pending) {
    signal.throwIfAborted();
    // Refresh the queue entry after waiting for previous provider responses.
    const latest = period(store, u.day, u.day, opts).pending.find(
      (item) => item.id === u.id,
    );
    if (latest?.version !== u.version) continue;
    await analyze(store, threads, u, opts, send, signal);
    changed();
  }
}

function statistics(
  store: Store,
  rows: Message[],
  queue: Unit[],
  pending: Unit[],
  from: string,
  to: string,
  until: number,
) {
  const count = (items: Unit[]) => new Set(items.map((u) => u.request)).size;
  const requests = rows.filter((m) => m.kind === "Request");
  const results = rows.filter((m) => m.kind === "Result");
  const visible = [...requests, ...results];
  const eligibleRequests = new Set(
    queue.filter(eligible).map((u) => u.request),
  );
  const eligibleCount = eligibleRequests.size;
  return {
    threads: new Set(visible.map((m) => m.thread)).size,
    requests: new Set(requests.map((m) => m.request)).size,
    replies: results.length,
    progress: rows.filter((m) => m.kind === "Progress").length,
    archives: store.archives(from, to, until),
    eligible: eligibleCount,
    analyzed: eligibleCount - count(pending),
    waiting: count(
      queue.filter(
        (u) =>
          u.waitingForResult &&
          !u.excluded &&
          !u.unknown &&
          !eligibleRequests.has(u.request),
      ),
    ),
    excluded: count(queue.filter((u) => u.excluded)),
    unknown: count(queue.filter((u) => !u.excluded && u.unknown)),
    runs: new Set(queue.flatMap((u) => (u.run ? [u.run] : []))).size,
    indexed: store.db
      .prepare("SELECT count(*) FROM source WHERE failed=0")
      .pluck()
      .get() as number,
    failed: store.db
      .prepare("SELECT count(*) FROM source WHERE failed=1")
      .pluck()
      .get() as number,
    scanning: store.get("scanning", false),
    inventoryError: store.get("inventoryError", false),
    earliest: store.db.prepare("SELECT min(day) FROM message").pluck().get() as
      string | null,
    partial: true,
  };
}
function snapshot(
  store: Store,
  from: string,
  to: string,
  opts: Options,
  until = Number.MAX_SAFE_INTEGER,
) {
  const p = period(store, from, to, opts, until);
  const facts = p.assessedUnits
    .flatMap((a) => a.observations)
    .filter((o) => o.at <= until);
  return {
    stats: statistics(store, p.rows, p.queue, p.pending, from, to, until),
    facts,
    versions: p.assessedUnits.map(stamp),
  };
}
function stamp(a: Assessment) {
  return [a.unit, a.version, a.policy, a.created].join(":");
}
type Snapshot = ReturnType<typeof snapshot> & {
  clock: Era;
  reconstructed: boolean;
};

export function reconcile(store: Store, now: number, opts: Options) {
  const eras = store.get<Era[]>("eras", []);
  const checked = store.get("checked", now);
  if (checked >= now) return 0;
  let issued = 0;
  store.db.transaction(() => {
    for (const [i, clock] of eras.entries()) {
      const start = Math.max(checked, clock.since);
      const end = Math.min(now, (eras[i + 1]?.since ?? Infinity) - 1);
      if (end <= start) continue;
      const last = reportingDay(end, clock);
      for (
        let day = reportingDay(start, clock);
        day <= last;
        day = add(day, 1)
      ) {
        const at = due(day, clock);
        if (at <= start || at > end || store.report(day)) continue;
        const reconstructed = now - at >= 120000;
        const data: Snapshot = {
          ...snapshot(store, day, day, opts, at),
          clock,
          reconstructed,
        };
        if (store.issue(day, at, data)) issued++;
      }
    }
    store.put("checked", now);
  })();
  return issued;
}
function decorateGroup(
  store: Store,
  facts: Observation[],
  latest: Observation[],
) {
  const base = aggregate(facts);
  const available = store.available.bind(store);
  return {
    ...base,
    tasks: decorate(base.tasks, latest, available),
    background: decorate(base.background, [], available),
    unassigned: decorate(base.unassigned, [], available),
  };
}
export function view(
  store: Store,
  date: string,
  weekly: boolean,
  opts: Options,
  today: string,
  threeDays = false,
) {
  const mondayDate = monday(date),
    sunday = add(mondayDate, 6);
  const from = weekly ? mondayDate : threeDays ? add(date, -2) : date,
    to = weekly ? sunday : date;
  const issued = weekly || threeDays ? undefined : store.report<Snapshot>(date);
  const live = snapshot(store, from, to, opts);
  const saved = issued?.body ?? live;
  // A later assessment can disappear, become excluded or be invalidated
  // by edits. Only current, supported evidence can change the Now label.
  let latest: Observation[] = [];
  if (!weekly && !threeDays && (saved.facts.length || live.facts.length)) {
    const current = period(store, date, "9999-12-31", opts);
    const pending = new Set(current.pending.map((u) => u.id));
    latest = current.assessedUnits
      .filter((a) => !pending.has(a.unit))
      .flatMap((a) => a.observations)
      .filter((o) => o.evidence.every((e) => store.available(e)));
  }
  const chart = aggregate(
    weekly || threeDays
      ? live.facts
      : snapshot(store, mondayDate, sunday, opts).facts,
  ).chart;
  const after = issued
    ? live.facts.filter((item) => item.at > issued.issued)
    : [];
  const late = issued
    ? store.messages(date).filter((m) => m.at > issued.issued)
    : [];
  const extra = issued
    ? store
        .assessments(date, date)
        .filter(
          (a) =>
            !issued.body.versions.includes(stamp(a)) &&
            live.versions.includes(stamp(a)),
        )
        .flatMap((a) => a.observations)
        .filter((item) => item.at <= issued.issued)
    : [];
  latest = aggregate(latest).tasks;
  const group = decorateGroup(store, saved.facts, latest);
  const repeated = new Map<string, Set<string>>();
  for (const o of live.facts) {
    if (!o.attention && o.status !== "Blocked") continue;
    const key = o.run ? "run:" + o.title.toLowerCase() : o.id;
    if (!repeated.has(key)) repeated.set(key, new Set());
    repeated.get(key)!.add(o.day);
  }
  const recurring = [...group.tasks, ...group.background]
    .filter(
      (o) =>
        (repeated.get(o.run ? "run:" + o.title.toLowerCase() : o.id)?.size ??
          0) > 1,
    )
    .map((o) => o.id);
  return {
    date,
    from,
    to,
    weekly,
    threeDays,
    today,
    chart,
    group,
    recurring,
    kind: threeDays
      ? date === today
        ? "Last 3 days"
        : "3-day review"
      : weekly
        ? today >= from && today <= to
          ? "Week so far"
          : "Weekly review"
        : issued
          ? issued.body.reconstructed
            ? "Reconstructed"
            : "Evening recap"
          : date < today
            ? "Reconstructed"
            : "Day so far",
    clock: issued?.body.clock ?? currentEra(store),
    issued: issued?.issued ?? null,
    stats: saved.stats,
    coverage: live.stats,
    hasAfter: !!(late.length || after.length),
    hasSupplement: !!extra.length,
    after: decorateGroup(store, after, latest),
    afterMessages: late.filter((m) => m.kind !== "Progress").length,
    afterProgress: late.filter((m) => m.kind === "Progress").length,
    supplement: decorateGroup(store, extra, latest),
  };
}
export type View = ReturnType<typeof view>;
export function inbox(store: Store) {
  const days = store.unread();
  const day = days[0];
  const saved = day ? store.report<Snapshot>(day) : undefined;
  if (!saved) return { days, card: null };
  const { tasks, statuses } = aggregate(saved.body.facts);
  return {
    days,
    card: {
      day,
      count: tasks.length,
      statuses,
      stats: saved.body.stats,
      recap: saved.body.clock.recap,
      reconstructed: saved.body.reconstructed,
      summary: tasks
        .slice(0, 2)
        .map((t) => t.summary)
        .join(" ")
        .slice(0, 240),
    },
  };
}
