import assert from "node:assert/strict";
import test from "node:test";
import { Store } from "../src/store.ts";
import { syncAll } from "../src/history.ts";
import { fixture, thread, turn, clock, start } from "./fixture.ts";
const day = "2026-12-21";
test("index resumes after failure and reload, catches edits without a new sequence, and removes deleted rows", async (t) => {
  const sample = turn(),
    archived = turn(thread("two"));
  archived.t.archivedAt = start;
  const hidden = turn(thread("worker"));
  hidden.t.visibility = "hidden";
  const f = fixture(sample, archived, hidden);
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  assert.equal(f.store.messages(day).length, 6);
  const result = f.store
    .messages(day)
    .find((m) => m.kind === "Result" && m.thread === "one")!;
  assert.ok(result);
  assert.ok(!f.store.db.serialize().includes(Buffer.from("Reply-one")));
  await f.sync();
  assert.equal(f.requests.length, 2);
  sample.reply.text = "Edited answer";
  sample.t.updatedAt++;
  f.failures.add("one");
  await f.sync();
  assert.equal(f.store.source("one")?.failed, 1);
  assert.equal(f.store.source("one")?.cursor, 5);
  assert.equal(f.store.messages(day).length, 6);
  f.failures.clear();
  const reopened = new Store(f.bb.storage.database());
  await syncAll(
    reopened,
    f.bb.sdk.threads,
    [clock],
    new AbortController().signal,
  );
  assert.equal(f.requests.at(-1)?.afterSeq, 5);
  assert.equal(reopened.available({ ...result, links: [] }), false);
  assert.equal(reopened.source("one")?.failed, 0);
  f.list.splice(0, 1);
  await f.sync();
  assert.equal(f.store.messages(day).length, 3);
});
test("archives count changes once per visible thread, with direct attribution only for confirmed targets", async (t) => {
  const f = fixture();
  t.after(() => f.harness.lifecycle.dispose());
  const changed = ["parent", "a", "b", "worker"].map((id) => ({
    id,
    archivedAt: start,
    visibility: id === "worker" ? "hidden" : "visible",
  }));
  f.store.archive(changed, [clock]);
  assert.deepEqual(f.store.archives(day, day), { total: 3 });
  f.store.archive(changed, [clock], "parent");
  f.store.archive(changed, [clock]);
  f.store.archive(
    [{ ...changed[0], archivedAt: start + 1000 }],
    [clock],
    "parent",
  );
  assert.deepEqual(f.store.archives(day, day), { total: 3, direct: 1 });
  assert.deepEqual(f.store.archives("2026-12-20", "2026-12-20"), {
    total: null,
  });
});
test("Nested progress from a completed turn is never promoted to a final reply", async (t) => {
  const sample = turn();
  const f = fixture(sample);
  t.after(() => f.harness.lifecycle.dispose());
  f.harness.sdk.stub(
    "threads.timeline",
    async () =>
      ({
        rows: [
          sample.user,
          {
            kind: "turn",
            turnId: sample.reply.turnId,
            children: [sample.reply],
          },
        ],
        timelinePage: { olderCursor: null },
      }) as never,
  );
  await f.sync();
  assert.deepEqual(
    f.store.messages(day).map((m) => m.kind),
    ["Request", "Progress"],
  );
});
