import assert from "node:assert/strict";
import test from "node:test";
import {
  add,
  due,
  monday,
  reportingDay,
  dateAt,
  type Era,
} from "../src/dates.ts";
import {
  reconcile,
  view,
  inbox,
  preview,
  processRange,
  recent,
  setClock,
  defaults,
  period,
} from "../src/journal.ts";
import { clock, start, turn, thread, fixture } from "./fixture.ts";
const day = "2026-12-21";
const at = (time: string) => Date.parse("2026-12-" + time + "Z");
const signal = new AbortController().signal;
const run = (
  f: ReturnType<typeof fixture>,
  range: ReturnType<typeof recent>,
  send: (s: string) => Promise<string>,
) => processRange(f.store, f.bb.sdk.threads, range, defaults, send, signal);
function reply(
  prompt: string,
  status = "Completed",
  match: string | null = null,
) {
  const data = JSON.parse(prompt.split("\nDATA\n")[1]);
  return JSON.stringify({
    tasks: [
      {
        match,
        title: "Check site",
        summary: "Site checked",
        status,
        evidence: data.messages.map((m: { id: string }) => m.id),
        attention: data.background,
      },
    ],
  });
}
test("22:00 is immutable, delayed AI results supplement it and later work belongs to the day until 04:00", async (t) => {
  t.mock.method(Date, "now", () => at("21T21:00"));
  const a = turn(),
    b = turn(thread("later"), at("21T12:00")),
    c = turn(thread("evening"), at("21T23:30"));
  const d = turn(thread("night"), at("22T01:15")),
    e = turn(thread("morning"), at("22T04:00"));
  const f = fixture(a, b, c, d, e);
  t.after(() => f.harness.lifecycle.dispose());
  const { store } = f;
  setClock(store, clock, start);
  await f.sync();
  const range = recent(day);
  let calls = 0;
  await assert.rejects(
    run(f, range, async (p) => {
      if (++calls === 2) throw Error("offline");
      return reply(p);
    }),
  );
  const evening = at("21T22:00");
  assert.equal(reconcile(store, evening - 1, defaults), 0);
  assert.equal(reconcile(store, evening, defaults), 1);
  const snapshot = store.report(day)?.body;
  assert.equal(inbox(store).card?.count, 1);
  assert.equal(inbox(store).card?.stats.requests, 2);
  await run(f, range, async (p) => reply(p));
  const report = view(store, day, false, defaults, day);
  assert.equal(report.group.tasks.length, 1);
  assert.equal(report.stats.analyzed, 1);
  assert.equal(report.supplement.tasks.length, 1);
  assert.equal(report.after.tasks.length, 2);
  assert.equal(report.afterMessages, 4);
  assert.equal(report.coverage.analyzed, 4);
  assert.equal(report.chart[day], 4);
  assert.equal(store.messages(add(day, 1)).length, 3);
  assert.equal(reconcile(store, at("22T04:00"), defaults), 0);
  assert.deepEqual(store.report(day)?.body, snapshot);
  assert.equal(store.read(day), 1);
  assert.equal(store.read(day), 0);
  assert.equal(inbox(store).card, null);
  assert.equal(reconcile(store, at("24T05:10"), defaults), 2);
  assert.equal(reconcile(store, at("24T05:10"), defaults), 0);
  assert.equal(inbox(store).card?.reconstructed, true);
  assert.deepEqual(inbox(store).days, ["2026-12-23", "2026-12-22"]);
  const old = store.report(day);
  setClock(
    store,
    { ...clock, zone: "Asia/Bangkok", recap: "21:00" },
    at("24T06:00"),
  );
  assert.equal(reconcile(store, at("24T14:00"), defaults), 1);
  assert.equal(dateAt(start, store.get<Era[]>("eras", [])), day);
  assert.deepEqual(store.report(day), old);
  assert.equal(view(store, day, false, defaults, day).clock.zone, "UTC");
});
test("Sunday stays in the previous week, including across daylight saving changes", () => {
  assert.equal(monday(reportingDay(at("21T03:59:59"), clock)), "2026-12-14");
  assert.equal(monday(reportingDay(at("21T04:00"), clock)), day);
  const ny = { ...clock, zone: "America/New_York" };
  assert.equal(
    due("2026-03-08", { ...ny, recap: "02:30", cutoff: "00:00" }),
    Date.parse("2026-03-08T07:00Z"),
  );
  assert.equal(
    due("2026-11-01", { ...ny, recap: "01:30", cutoff: "00:00" }),
    Date.parse("2026-11-01T05:30Z"),
  );
});
test("only the last seven days by default, explicit history, incremental change, zero analysis on read", async (t) => {
  t.mock.method(Date, "now", () => at("21T21:00"));
  const samples = Array.from({ length: 8 }, (_, i) =>
    turn(thread("d" + i), start - i * 86400000),
  );
  const f = fixture(...samples);
  t.after(() => f.harness.lifecycle.dispose());
  const { store } = f;
  setClock(store, clock, start);
  await f.sync();
  let calls = 0;
  const send = async (p: string) => {
    calls++;
    return reply(p);
  };
  assert.deepEqual(preview(store, recent(day), defaults), {
    eligible: 7,
    excluded: 0,
    pending: 7,
  });
  await run(f, recent(day), send);
  await run(f, recent(day), send);
  const older = add(day, -7);
  assert.equal(view(store, older, false, defaults, day).stats.analyzed, 0);
  assert.equal(view(store, older, true, defaults, day).stats.analyzed, 6);
  assert.equal(calls, 7);
  await run(f, { from: older, to: older }, send);
  assert.equal(calls, 8);
  reconcile(store, at("21T22:00"), defaults);
  samples[0].reply.text = "edited";
  samples[0].t.updatedAt++;
  await f.sync();
  assert.equal(
    view(store, day, false, defaults, day).group.tasks[0].evidence.at(-1)
      ?.available,
    false,
  );
  assert.equal(preview(store, recent(day), defaults).pending, 1);
  await run(f, recent(day), send);
  assert.equal(calls, 9);
});
test("independent automation in a shared thread, delegated contribution and reopening with week-local status", async (t) => {
  const a = turn();
  const f = fixture(
    a,
    turn(thread("child", "docs"), start + 1000, 0, undefined, "one"),
    turn(a.t, start + 2000, 6, "automations"),
    turn(a.t, start + 86400000, 12),
    turn(a.t, start + 7 * 86400000, 18),
  );
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  let calls = 0;
  await run(f, { from: day, to: add(day, 7) }, async (p) => {
    const i = calls++;
    return reply(
      p,
      i === 3 ? "Blocked" : "Completed",
      [1, 3, 4].includes(i) ? "g0" : null,
    );
  });
  const report = view(f.store, day, true, defaults, add(day, 7));
  assert.equal(report.group.tasks.length, 1);
  assert.deepEqual(report.group.tasks[0].projects, ["shop", "docs"]);
  assert.equal(report.group.tasks[0].status, "Blocked");
  assert.equal(report.group.background.length, 1);
  assert.equal(report.group.appearances, 2);
  assert.equal(period(f.store, day, day, defaults).pending.length, 0);
});
test("a model response just after the deadline stays out of the original even on a late scheduler tick", async (t) => {
  const evening = at("21T22:00");
  t.mock.method(Date, "now", () => evening + 1000);
  const f = fixture(turn());
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  await run(f, recent(day), async (p) => reply(p));
  reconcile(f.store, evening + 15000, defaults);
  const report = view(f.store, day, false, defaults, day);
  assert.equal(report.stats.analyzed, 0);
  assert.equal(report.group.tasks.length, 0);
  assert.equal(report.supplement.tasks.length, 1);
  assert.equal(report.afterMessages, 0);
});
test("a routed delegate can finish before its parent and both keep one identity even without a model match", async (t) => {
  const parent = turn();
  parent.reply.createdAt += 5000;
  const child = turn(
    thread("child", "docs"),
    start + 1000,
    0,
    "routing-plugin",
    "one",
  );
  const f = fixture(parent, child);
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  await run(f, recent(day), async (p) => reply(p));
  const report = view(f.store, day, false, defaults, day);
  assert.equal(report.group.tasks.length, 1);
  assert.equal(report.group.tasks[0].primary, "shop");
  assert.equal(report.group.tasks[0].evidence.length, 4);
  assert.equal(report.stats.unknown, 0);
});

test("late personal work stays with the request when an automation starts in the same parent", async (t) => {
  const parent = turn();
  const child = turn(
    thread("child", "docs"),
    start + 1000,
    0,
    undefined,
    "one",
  );
  child.reply.createdAt = at("21T23:30");
  const f = fixture(
    parent,
    child,
    turn(parent.t, start + 2000, 6, "automations"),
  );
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  reconcile(f.store, at("21T22:00"), defaults);
  await run(f, recent(day), async (p) => reply(p));
  const v = view(f.store, day, false, defaults, day);
  assert.equal(v.after.tasks.length, 1);
  assert.equal(v.after.background.length, 0);
  assert.equal(v.coverage.runs, 1);
  assert.equal(v.after.tasks[0].primary, "shop");
});

test("final-only coverage waits for executable input and links across the split", async (t) => {
  const a = turn();
  a.reply.createdAt = at("21T23:30");
  const f = fixture(a);
  t.after(() => f.harness.lifecycle.dispose());
  const o = { ...defaults, mode: "final" as const };
  setClock(f.store, clock, start);
  await f.sync();
  reconcile(f.store, at("21T22:00"), o);
  const date = () => view(f.store, day, false, o, day);
  assert.equal(date().stats.waiting, 1);
  assert.equal(date().stats.eligible, 0);
  assert.deepEqual(preview(f.store, recent(day), o), {
    eligible: 1,
    excluded: 0,
    pending: 1,
  });
  let calls = 0;
  const send = async (p: string) => {
    calls++;
    assert.doesNotMatch(p, /Request-one|Progress-one/);
    return reply(p);
  };
  for (let i = 0; i < 2; i++)
    await processRange(f.store, f.bb.sdk.threads, recent(day), o, send, signal);
  const v = date();
  assert.equal(calls, 1);
  assert.deepEqual(
    [v.coverage.analyzed, v.coverage.eligible, v.coverage.waiting],
    [1, 1, 0],
  );
  assert.deepEqual(
    v.after.tasks[0].evidence.map((e) => [e.kind, e.seq, e.available]),
    [
      ["Request", 1, true],
      ["Result", 4, true],
    ],
  );
});

test("progress alone appears after recap without incrementing the message count", async (t) => {
  const { formatReport } = await import("../src/cli.ts");
  const a = turn();
  assert.ok("createdAt" in a.rows[1]);
  a.rows[1].createdAt = at("21T23:30");
  a.reply.createdAt = at("22T05:00");
  const f = fixture(a);
  t.after(() => f.harness.lifecycle.dispose());
  const o = { ...defaults, mode: "progress" as const };
  setClock(f.store, clock, start);
  await f.sync();
  reconcile(f.store, at("21T22:00"), o);
  await processRange(
    f.store,
    f.bb.sdk.threads,
    recent(day),
    o,
    async (p) => reply(p),
    signal,
  );
  const v = view(f.store, day, false, o, day);
  assert.deepEqual(
    [v.afterMessages, v.afterProgress, v.after.tasks.length],
    [0, 1, 1],
  );
  assert.match(
    formatReport(v, {}),
    /After recap · 0 messages · 1 progress update[\s\S]*Site checked/,
  );
});

test("a supplement without original tasks has Now until the new source disappears", async (t) => {
  const f = fixture(turn(), turn(thread("second"), at("22T14:00")));
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  reconcile(f.store, at("21T22:00"), defaults);
  const saved = f.store.report(day);
  const next = add(day, 1);
  await run(f, recent(day), async (p) => reply(p));
  await run(f, { from: next, to: next }, async (p) =>
    reply(p, "Blocked", "g0"),
  );
  const read = () =>
    view(f.store, day, false, defaults, next).supplement.tasks[0];
  assert.equal(read().now, "Blocked");
  f.store.forget("second");
  assert.equal(read().now, undefined);
  assert.equal(read().status, "Completed");
  assert.deepEqual(f.store.report(day), saved);
});

test("an unmatched delegate cannot replace the first of two independent goals", async (t) => {
  const f = fixture(
    turn(),
    turn(thread("b", "docs"), start + 1000, 0, undefined, "one"),
    turn(thread("c", "docs"), start + 2000, 0, undefined, "one"),
  );
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  await run(f, recent(day), async (p) => {
    const title = p.includes("Request-b") ? "Update guide" : "Unclear step";
    const base = JSON.parse(reply(p)).tasks[0];
    return JSON.stringify({
      tasks: p.includes("Request-one")
        ? ["Fix tax", "Update guide"].map((title) => ({
            ...base,
            title,
            status: "In progress",
          }))
        : [{ ...base, title }],
    });
  });
  const v = view(f.store, day, true, defaults, day).group;
  assert.deepEqual(
    v.tasks.map((t) => t.title),
    ["Fix tax", "Update guide"],
  );
  assert.deepEqual(
    v.tasks.map((t) => t.evidence.length),
    [2, 4],
  );
  assert.equal(v.unassigned[0].title, "Unclear step");
  assert.equal(v.appearances, 2);
});

test("a successful delegated step cannot dismiss the automation alert", async (t) => {
  const f = fixture(
    turn(thread("bot"), start, 0, "automations"),
    turn(thread("step"), start + 1000, 0, undefined, "bot"),
  );
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  await run(f, recent(day), async (p) => {
    const child = p.includes("Request-step");
    const item = JSON.parse(reply(p, child ? "Completed" : "Blocked")).tasks[0];
    return JSON.stringify({
      tasks: [
        {
          ...item,
          attention: !child,
          title: child ? "Check complete" : "Outage",
        },
      ],
    });
  });
  const v = view(f.store, day, true, defaults, day);
  assert.equal(v.stats.runs, 1);
  assert.equal(v.group.background.length, 1);
  const [task] = v.group.background;
  assert.deepEqual(
    [task.title, task.attention, task.status, task.evidence.length],
    ["Outage", true, "Blocked", 4],
  );
});
