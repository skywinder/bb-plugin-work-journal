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
    "Background · " + s.runs + " observed runs",
    ...group.background.map(row),
    ...(v.supplement.tasks.length || v.supplement.background.length
      ? [
          "Analysis supplement",
          ...v.supplement.tasks.map(row),
          ...v.supplement.background.map(row),
        ]
      : []),
    ...(v.afterMessages
      ? [
          "After recap · " + v.afterMessages + " messages",
          ...v.after.tasks.map(row),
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
      (c.analyzed < c.eligible ? " · Analysis pending" : ""),
  ].join("\n");
}
