import type { View } from "./journal.ts";
import type { Observation } from "./goals.ts";

export function formatReport(v: View, projects: Record<string, string>) {
  const { group, coverage: c, stats: s } = v;
  const labels = (t: Observation) =>
    [...new Set([t.primary, ...t.projects])]
      .map((p) => projects[p] ?? p)
      .join(", ");
  const row = (t: (typeof group.tasks)[number]) => {
    const sources = t.evidence
      .slice(0, 6)
      .map(
        (e) =>
          e.kind +
          " " +
          (e.available
            ? "@thread:" + e.thread + "#msg=" + e.seq
            : "unavailable"),
      );
    return (
      "- " +
      t.title +
      " (" +
      labels(t) +
      ") · " +
      t.status +
      (t.now ? " → Now · " + t.now : "") +
      " · " +
      t.plan +
      " — " +
      t.summary +
      "\n  " +
      sources.join(" · ")
    );
  };
  const unmatched = (items: typeof group.unassigned) =>
    items.length
      ? ["Unmatched delegated work · excluded from totals", ...items.map(row)]
      : [];
  const breakdown = Object.entries(group.statuses)
    .filter(([, n]) => n)
    .map(([status, n]) => n + " " + status)
    .join(" · ");
  return [
    v.kind +
      " · " +
      v.from +
      (v.weekly ? " – " + v.to : "") +
      " · " +
      v.clock.zone,
    "Personal · " +
      group.tasks.length +
      " tasks" +
      (breakdown ? " · " + breakdown : ""),
    ...(v.weekly
      ? [
          "Daily appearances · " +
            group.appearances +
            " · Unplanned · " +
            group.planning.Unplanned,
          "Recurring issues · " +
            [...group.tasks, ...group.background]
              .filter((t) => v.recurring.includes(t.id))
              .map((t) => (t.run ? "Background · " : "") + t.title)
              .join(", "),
        ]
      : []),
    ...group.tasks.map(row),
    ...unmatched(group.unassigned),
    "Background · " + s.runs + " observed runs",
    ...group.background.map(row),
    ...(v.hasSupplement
      ? [
          "Analysis supplement",
          ...v.supplement.tasks.map(row),
          ...unmatched(v.supplement.unassigned),
          ...v.supplement.background.map(row),
        ]
      : []),
    ...(v.hasAfter
      ? [
          "After recap · " +
            v.afterMessages +
            " messages" +
            (v.afterProgress
              ? " · " +
                v.afterProgress +
                " progress update" +
                (v.afterProgress === 1 ? "" : "s")
              : ""),
          ...v.after.tasks.map(row),
          ...unmatched(v.after.unassigned),
          ...v.after.background.map(row),
        ]
      : []),
    "BB activity · " +
      s.threads +
      " active threads · " +
      s.requests +
      " requests · " +
      s.replies +
      " replies · " +
      s.progress +
      " progress updates",
    "Archived threads · " +
      (s.archives.total ?? "Unknown") +
      (s.archives.direct != null
        ? " · " + s.archives.direct + " directly in app"
        : " · App attribution unavailable"),
    "Partial coverage · " +
      c.analyzed +
      " of " +
      c.eligible +
      " eligible requests analyzed · " +
      c.excluded +
      " excluded · " +
      c.failed +
      " failed reads" +
      (c.waiting
        ? " · " + c.waiting + " without a final reply in this period"
        : "") +
      (c.analyzed < c.eligible ? " · Analysis pending" : ""),
  ].join("\n");
}
