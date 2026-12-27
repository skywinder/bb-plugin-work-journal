import assert from "node:assert/strict";
import test from "node:test";
import { aggregate, decorate, type Observation } from "../src/goals.ts";

const days = [[0, 1], [0, 3, 4], [1], [1, 4, 5, 6], [7, 8], [0], [0, 2, 1]];
const projects = [
  "Shop",
  "Docs",
  "Shop",
  "Studio",
  "Studio",
  "Docs",
  "Shop",
  "Studio",
  "Docs",
];
function event(
  day: number,
  goal: number,
  status: Observation["status"] = "Completed",
): Observation {
  return {
    id: "goal-" + goal,
    day: "2026-12-" + day,
    at: Date.UTC(2026, 11, day, 12),
    title: "Task " + goal,
    summary: "Result " + goal,
    status,
    primary: projects[goal],
    projects: [projects[goal]],
    plan: goal === 8 ? "Unplanned" : goal >= 6 ? "Unknown" : "Planned",
    evidence: [
      {
        thread: "shared",
        seq: day * 10 + goal,
        digest: "v1",
        kind: "Result",
        links: [],
      },
    ],
    run: null,
    attention: false,
  };
}
test("the preview week counts goals once, even on shared threads and across delegated projects", () => {
  const facts = days.flatMap((goals, i) =>
    goals.map((g) =>
      event(
        21 + i,
        g,
        g === 7
          ? "Blocked"
          : g === 2 || (g === 0 && i === 5)
            ? "In progress"
            : "Completed",
      ),
    ),
  );
  const child = event(21, 0);
  child.projects = ["Docs"];
  child.evidence[0].thread = "child";
  const week = aggregate([...facts, child].reverse());
  assert.deepEqual(Object.values(week.chart), [2, 3, 1, 4, 2, 1, 3]);
  assert.equal(week.appearances, 16);
  assert.equal(week.tasks.length, 9);
  assert.deepEqual(week.statuses, {
    Completed: 7,
    "In progress": 1,
    Blocked: 1,
    Explored: 0,
  });
  assert.deepEqual(week.planning, { Planned: 6, Unplanned: 1, Unknown: 2 });
  const fix = week.tasks.find((t) => t.id === "goal-0")!;
  assert.equal(fix.primary, "Shop");
  assert.deepEqual(new Set(fix.projects), new Set(["Docs", "Shop"]));
  assert.equal(fix.evidence.length, 5);
});
test("reopening only changes Now, which disappears when the original status returns", () => {
  const monday = event(21, 0);
  const tuesday = event(22, 0, "In progress");
  const wednesday = event(23, 0);
  const issued = aggregate([monday]).tasks;
  const snapshot = JSON.stringify(issued);
  assert.equal(decorate(issued, [tuesday], () => true)[0].now, "In progress");
  assert.equal(
    decorate(issued, [wednesday, tuesday], () => false)[0].now,
    undefined,
  );
  assert.equal(
    decorate(issued, [], () => false)[0].evidence[0].available,
    false,
  );
  assert.equal(JSON.stringify(issued), snapshot);
});
test("automation delegates count once per run and never add personal tasks", () => {
  const run = { ...event(21, 1), run: "r1", attention: true };
  const report = aggregate([
    event(21, 0),
    run,
    { ...run, id: "child" },
    { ...run, run: "r2" },
  ]);
  assert.equal(report.tasks.length, 1);
  assert.equal(report.background.length, 2);
  assert.equal(report.appearances, 1);
});
