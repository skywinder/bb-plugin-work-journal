import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import plugin, { type Page } from "../server.ts";
import { fixture, turn, thread, clock, start } from "./fixture.ts";
import { setClock } from "../src/journal.ts";
import { experimental_scanPublicSdkOnly } from "@get-bb/plugin-sdk/testing";

test("local activity spans Sunday to Tuesday without rereading transcripts or altering recaps", async (t) => {
  const day = 86400000;
  t.mock.method(Date, "now", () => start + day + 1000);
  const shop = thread("orders", "shop", start - day);
  shop.title = "Correct totals";
  const f = fixture(
    turn(thread("old", "shop", start - 2 * day), start - 2 * day),
    turn(shop, start - day),
    turn(shop, start, 6, "automations"),
    turn(thread("guide", "docs"), start + day),
  );
  t.after(() => f.harness.lifecycle.dispose());
  const h = f.harness.behavior;
  setClock(f.store, clock, start - 2 * day);
  await plugin(f.bb);
  await h.setSettings({ zone: "UTC" });
  await h.runService("index").done;
  await h.runSchedule("recap");
  const before = await h.callRpc("journal_inbox", null);
  assert.ok(f.store.unread().length);
  const reads = { ...f.reads };
  assert.ok(reads.timeline > 0);
  const read = async () =>
    (await h.callRpc("journal_page", {
      weekly: false,
      threeDays: true,
    })) as Page;
  const page = await read();
  assert.equal(page.enabled, false);
  assert.equal(page.analysis, null);
  assert.deepEqual(
    [page.report.from, page.report.to],
    ["2026-12-20", "2026-12-22"],
  );
  assert.deepEqual(page.activity?.chart, {
    "2026-12-20": 1,
    "2026-12-21": 1,
    "2026-12-22": 1,
  });
  assert.deepEqual(
    page.activity?.conversations.map((c) => c.id),
    ["guide", "orders"],
  );
  const orders = page.activity!.conversations[1];
  assert.equal(orders.title, shop.title);
  assert.deepEqual(
    orders.entries.map((e) => [e.origin, e.request, e.result]),
    [
      ["Background", 7, 10],
      ["Personal", 1, 4],
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(page),
    /Request-|Reply-|Progress-|attachment-private|private tool/,
  );
  assert.deepEqual((await read()).activity, page.activity);
  assert.deepEqual(await h.callRpc("journal_inbox", null), before);
  assert.deepEqual(f.reads, reads);
});

test("SDK lifecycle, daily command, read state, catch-up schedule and clearing", async (t) => {
  t.mock.method(Date, "now", () => start + 86400000);
  const f = fixture(turn());
  const { harness, store, bb } = f;
  t.after(() => harness.lifecycle.dispose());
  const h = harness.behavior;
  setClock(store, clock, start);
  await plugin(bb);
  await h.setSettings({ zone: "UTC", deliveryThread: "example" });
  await h.runService("index").done;
  await h.runSchedule("recap");
  const value = (await h.callRpc("journal_page", {
    weekly: false,
    date: "2026-12-21",
  })) as Page;
  assert.equal(value.report.stats.requests, 1);
  assert.equal(value.enabled, false);
  assert.equal(value.analysis, null);
  const result = await h.runCli(["week", "2026-12-21", "--json"]);
  assert.equal(result.exitCode, 0);
  assert.equal(JSON.parse(result.stdout!).stats.replies, 1);
  assert.equal((await h.runCli(["day", "2026-02-30"])).exitCode, 1);
  const inbox = async () =>
    (await h.callRpc("journal_inbox", null)) as {
      days: string[];
      thread: string;
    };
  const before = await inbox();
  assert.equal(before.thread, "example");
  await h.runSchedule("recap");
  assert.deepEqual(await inbox(), before);
  await h.callRpc("journal_read", { day: "2026-12-21" });
  assert.equal((await inbox()).days.includes("2026-12-21"), false);
  await h.callRpc("journal_clear", "CLEAR");
  await h.runSchedule("recap");
  assert.equal(store.messages("2026-12-21").length, 0);
  assert.equal((await inbox()).days.length, 0);
  assert.equal(
    ((await h.callRpc("journal_page", { weekly: false })) as Page).paused,
    true,
  );
});

test("explicit preview and approval gate, local API and settings invalidate consent", async (t) => {
  const fake = turn(undefined, Date.now() - 1000);
  const f = fixture(fake);
  const { harness, bb } = f;
  t.after(() => harness.lifecycle.dispose());
  await plugin(bb);
  let requests = 0;
  const api = createServer(async (req, res) => {
    requests++;
    for await (const _ of req) {
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                tasks: [
                  {
                    title: "Answer",
                    status: "Completed",
                    match: null,
                    summary: "Answered.",
                    evidence: ["m0", "m1"],
                  },
                ],
              }),
            },
          },
        ],
      }),
    );
  }).listen(0, "127.0.0.1");
  t.after(() => {
    api.close();
  });
  await once(api, "listening");
  const h = harness.behavior;
  await h.setSettings({
    model: "fictional",
    endpoint: "http://127.0.0.1:" + (api.address() as { port: number }).port,
    apiKey: "never-public",
  });
  await h.runService("index").done;
  const show = async () =>
    (await h.callRpc("journal_page", { weekly: false })) as Page;
  const before = await show();
  assert.ok(!JSON.stringify(before).includes("never-public"));
  const options = { provider: "api", mode: "standard", excluded: [] };
  const preview = async () =>
    (await h.callRpc("journal_preview", { options })) as {
      token: string;
      pending: number;
    };
  const first = await preview();
  assert.equal(first.pending, 1);
  assert.equal(requests, 0);
  await h.setSettings({ model: "changed" });
  await assert.rejects(h.callRpc("journal_start", { token: first.token }));
  await h.callRpc("journal_start", { token: (await preview()).token });
  for (let i = 0; i < 100 && (await show()).running; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(requests, 1);
  assert.equal((await show()).report.group.tasks.length, 1);
  assert.equal((await preview()).pending, 0);
  await h.setSettings({ model: "new" });
  assert.equal((await show()).enabled, false);
  assert.equal(requests, 1);
  assert.equal(harness.inspection.sdk.callsTo("threads.send").length, 0);
});
test("package stays within the public SDK", async () => {
  const result = await experimental_scanPublicSdkOnly(process.cwd(), {
    allow: [
      /^@get-bb\/plugin-sdk\/testing$/,
      /^(react|jsdom|@testing-library\/react)$/,
    ],
  });
  assert.deepEqual(result.privateDependencies, []);
  assert.deepEqual(result.violations, []);
});
