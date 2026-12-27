export const statuses = [
  "Completed",
  "In progress",
  "Blocked",
  "Explored",
] as const;
export type Status = (typeof statuses)[number];
export type Evidence = {
  thread: string;
  seq: number;
  digest: string;
  kind: "Request" | "Result" | "Progress";
  links: string[];
};
export type Observation = {
  id: string;
  day: string;
  at: number;
  title: string;
  summary: string;
  status: Status;
  primary: string;
  projects: string[];
  plan: "Planned" | "Unplanned" | "Unknown";
  evidence: Evidence[];
  run: string | null;
  attention: boolean;
};

function merge(previous: Observation | undefined, next: Observation) {
  if (!previous) return next;
  const refs = new Map(
    [...previous.evidence, ...next.evidence].map((e) => [
      e.thread + ":" + e.seq,
      e,
    ]),
  );
  return {
    ...next,
    primary: previous.primary,
    plan: next.plan === "Unknown" ? previous.plan : next.plan,
    projects: [...new Set([...previous.projects, ...next.projects])],
    evidence: [...refs.values()],
  };
}

export function aggregate(events: Observation[]) {
  const personal = new Map<string, Observation>(),
    runs = new Map<string, Observation>();
  const days = new Map<string, Set<string>>();
  for (const item of [...events].sort((a, b) => a.at - b.at)) {
    if (item.run) {
      runs.set(item.run, merge(runs.get(item.run), item));
      continue;
    }
    if (!days.has(item.day)) days.set(item.day, new Set());
    days.get(item.day)!.add(item.id);
    personal.set(item.id, merge(personal.get(item.id), item));
  }
  const tasks = [...personal.values()];
  const statuses = { Completed: 0, "In progress": 0, Blocked: 0, Explored: 0 };
  const planning = { Planned: 0, Unplanned: 0, Unknown: 0 };
  for (const task of tasks) {
    statuses[task.status]++;
    planning[task.plan]++;
  }
  const chart = Object.fromEntries(
    [...days].sort().map(([date, ids]) => [date, ids.size]),
  );
  return {
    tasks,
    background: [...runs.values()],
    statuses,
    planning,
    chart,
    appearances: Object.values(chart).reduce((sum, count) => sum + count, 0),
  };
}

export function decorate(
  saved: Observation[],
  current: Observation[],
  available: (e: Evidence) => boolean,
) {
  const latest = new Map<string, Observation>();
  for (const item of current)
    if (item.at >= (latest.get(item.id)?.at ?? 0)) latest.set(item.id, item);
  return saved.map((item) => {
    const state = latest.get(item.id);
    return {
      ...item,
      ...(state && state.at >= item.at && state.status !== item.status
        ? { now: state.status }
        : {}),
      evidence: item.evidence.map((e) => ({ ...e, available: available(e) })),
    };
  });
}
