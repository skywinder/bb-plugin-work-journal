import assert from "node:assert/strict";
import test from "node:test";
import { analyze, units } from "../src/analysis.ts";
import {
  defaults,
  period,
  processRange,
  reconcile,
  setClock,
  view,
} from "../src/journal.ts";
import { clock, fixture, start, thread, turn } from "./fixture.ts";
import type { Options } from "../src/providers.ts";

const day = "2026-12-21",
  next = "2026-12-22";
const at = (time: string) => Date.parse("2026-12-" + time + "Z");
const signal = new AbortController().signal;
const opts: Options = { ...defaults, excluded: ["private"] };
function answer(prompt: string, summary = "Checked") {
  const { messages } = JSON.parse(prompt.split("\nDATA\n")[1]);
  return JSON.stringify({
    tasks: [
      {
        title: "Review",
        summary,
        status: "Completed",
        match: null,
        evidence: messages.map((m: { id: string }) => m.id),
      },
    ],
  });
}

for (const mode of ["standard", "final", "progress"] as const) {
  test(
    mode + " keeps delegated exclusions across issuance, cutoff and retries",
    async (t) => {
      const root = turn(thread("root", "private"));
      const relay = turn(
        thread("relay"),
        start + 1000,
        0,
        undefined,
        root.t.id,
      );
      const leaf = turn(thread("leaf"), start + 2000, 0, undefined, relay.t.id);
      const later = turn(relay.t, at("21T21:00"), 6);
      const retry = turn(leaf.t, at("22T04:01"), 6, undefined, relay.t.id);
      retry.events[0].data.retryOfRequestId = "req0";
      leaf.reply.createdAt = at("21T23:30");
      const f = fixture(root, relay, leaf, later, retry);
      t.after(() => f.harness.lifecycle.dispose());
      const options = { ...opts, mode };
      setClock(f.store, clock, start);
      await f.sync();
      reconcile(f.store, at("21T22:00"), options);
      const queue = period(f.store, day, next, options).queue.filter(
        (u) => u.request === "leaf:req0",
      );
      assert.equal(queue.length, 3);
      for (const u of queue) {
        assert.equal(u.excluded, true);
        assert.deepEqual(
          u.chain.map((m) => m.thread),
          ["leaf", "relay", "root"],
        );
      }
      let calls = 0;
      await processRange(
        f.store,
        f.bb.sdk.threads,
        { from: day, to: next },
        options,
        async (p) => {
          calls++;
          assert.doesNotMatch(p, /leaf|root/);
          return answer(p);
        },
        signal,
      );
      assert.equal(calls, 1);
      f.store.forget("root");
      assert.equal(period(f.store, day, next, options).pending.length, 0);
    },
  );
}

for (const refresh of [false, true]) {
  test(
    "moved source invalidates direct and derived summaries " +
      (refresh ? "after indexing" : "before indexing"),
    async (t) => {
      const a = turn(thread("a")),
        b = turn(thread("b"), start + 1000),
        c = turn(thread("c"), start + 2000);
      const f = fixture(a, b, c);
      t.after(() => f.harness.lifecycle.dispose());
      await f.sync();
      const run = (index: number, send: (p: string) => Promise<string>) =>
        analyze(
          f.store,
          f.bb.sdk.threads,
          units(f.store, f.store.messages(day), opts)[index],
          opts,
          send,
          signal,
        );
      await run(0, async (p) => answer(p, "Direct marker"));
      await run(1, async (p) => {
        assert.match(p, /Direct marker/);
        return answer(p, "Derived marker");
      });
      a.t.projectId = "private";
      a.t.updatedAt++;
      if (refresh) await f.sync();
      await run(2, async (p) => {
        assert.doesNotMatch(p, /Direct marker|Derived marker/);
        return answer(p);
      });
      assert.equal(f.store.assessments(day, day).length, 3);
    },
  );
}

test("old assessments without source history remain readable but never enter prompts", async (t) => {
  const f = fixture(turn(), turn(thread("b"), start + 1000));
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const [a, b] = units(f.store, f.store.messages(day), opts);
  await analyze(
    f.store,
    f.bb.sdk.threads,
    a,
    opts,
    async (p) => answer(p, "Legacy marker"),
    signal,
  );
  const rows = f.store.assessments(day, day)[0].observations;
  f.store.db
    .prepare("UPDATE assessment SET observations=?")
    .run(JSON.stringify(rows));
  assert.equal(
    view(f.store, day, false, opts, day).group.tasks[0].summary,
    "Legacy marker",
  );
  await analyze(
    f.store,
    f.bb.sdk.threads,
    b,
    opts,
    async (p) => {
      assert.doesNotMatch(p, /Legacy marker/);
      return answer(p);
    },
    signal,
  );
});

test("a retry does not inherit a newer sender when the original request is missing", async (t) => {
  const parent = turn(thread("parent", "private"));
  const relay = turn(thread("relay"), start + 1000, 0, undefined, "parent");
  const leaf = turn(thread("leaf"), start + 2000, 0, undefined, "relay");
  const later = turn(relay.t, start + 3000, 6);
  const retry = turn(leaf.t, start + 4000, 6, undefined, "relay");
  retry.events[0].data.retryOfRequestId = "req0";
  leaf.rows.length = 0;
  const f = fixture(parent, relay, leaf, later, retry);
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const p = period(f.store, day, day, opts);
  assert.equal(p.queue.find((u) => u.request === "leaf:req0")?.unknown, true);
  assert.deepEqual(
    p.pending.map((u) => u.request),
    ["relay:req6"],
  );
});
