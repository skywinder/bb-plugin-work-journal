import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { once } from "node:events";
import { connect, type Options } from "../src/providers.ts";
import { analyze, units } from "../src/analysis.ts";
import { fixture, thread, turn, start } from "./fixture.ts";

const day = "2026-12-21";
const opts: Options = { provider: "api", mode: "standard", excluded: [] };
const signal = new AbortController().signal;
const answer = (evidence = ["m0"], match: string | null = null) =>
  JSON.stringify({
    tasks: [
      {
        match,
        title: "Fix tax",
        summary: "Tax corrected",
        status: "Completed",
        evidence,
        plan: "Unplanned",
        quote: "invented quote",
      },
    ],
  });

for (const provider of ["codex", "claude", "api"] as const)
  for (const mode of ["standard", "final", "progress"] as const)
    test(provider + " / " + mode + " sends only permitted text", async (t) => {
      const f = fixture(turn());
      t.after(() => f.harness.lifecycle.dispose());
      await f.sync();
      const options = { ...opts, provider, mode };
      const u = units(f.store, f.store.messages(day), options)[0];
      const dir = await mkdtemp(join(tmpdir(), "journal-test-"));
      const path = process.env.PATH;
      const capture = join(dir, "input");
      t.after(async () => {
        process.env.PATH = path;
        await rm(dir, { recursive: true });
      });
      const reply = answer([
        mode === "standard" ? "m1" : mode === "final" ? "m0" : "m2",
      ]);
      let endpoint = "";
      if (provider === "api") {
        const server = createServer(async (req, res) => {
          let data = "";
          for await (const chunk of req) data += chunk;
          assert.equal(req.headers.authorization, "Bearer fictional");
          await writeFile(capture, JSON.parse(data).messages[0].content);
          res.end(
            JSON.stringify({ choices: [{ message: { content: reply } }] }),
          );
        }).listen(0, "127.0.0.1");
        t.after(() => {
          server.close();
        });
        await once(server, "listening");
        endpoint =
          "http://127.0.0.1:" +
          (server.address() as { port: number }).port +
          "/chat/completions";
      } else {
        process.env.PATH = dir + ":" + path;
        await writeFile(
          join(dir, provider),
          `#!/bin/sh
printf '%s\\n' "$@" > '${capture}.args'
cat > '${capture}'
printf '%s' '${reply}'
`,
          { mode: 0o700 },
        );
      }
      await analyze(
        f.store,
        f.bb.sdk.threads,
        u,
        options,
        connect(provider, { endpoint, model: "example", apiKey: "fictional" }),
        signal,
      );
      const prompt = await readFile(capture, "utf8");
      assert.ok(prompt.includes("Reply-one"));
      assert.equal(prompt.includes("Request-one"), mode !== "final");
      assert.equal(prompt.includes("Progress-one"), mode === "progress");
      assert.doesNotMatch(
        prompt,
        /attachment-private|private tool output|fictional/,
      );
      if (provider !== "api")
        assert.match(
          await readFile(capture + ".args", "utf8"),
          provider === "codex" ? /read-only/ : /--tools\n\n/,
        );
      const task = f.store.assessments(day, day)[0].observations[0];
      assert.equal(task.status, "Completed");
      assert.equal(task.plan, "Unknown");
      assert.deepEqual(task.evidence.at(-1)?.links, [
        "https://example.org/pull/3",
      ]);
    });
test("deny exclusions through delegation, retries, stale queue entries and cached context", async (t) => {
  const parent = turn(thread("parent", "private"));
  const retry = turn(parent.t, start + 1000, 6);
  retry.events[0].data.retryOfRequestId = "req0";
  const child = turn(
    thread("child", "public"),
    start + 2000,
    0,
    undefined,
    "parent",
  );
  const other = turn(thread("other", "public"), start + 3000);
  const f = fixture(parent, retry, child, other);
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const rows = f.store.messages(day);
  const queue = units(f.store, rows, opts);
  assert.equal(queue.length, 3);
  const run = (index: number, settings: Options) =>
    analyze(
      f.store,
      f.bb.sdk.threads,
      queue[index],
      settings,
      async (prompt) => {
        if (index === 2)
          assert.doesNotMatch(
            prompt,
            /Tax corrected|Reply-parent|Request-parent/,
          );
        return answer();
      },
      signal,
    );
  await run(0, opts);
  const restricted = { ...opts, excluded: ["private"] };
  assert.deepEqual(
    units(f.store, rows, restricted).map((u) => u.excluded),
    [true, true, false],
  );
  assert.equal(await run(0, restricted), false);
  assert.equal(await run(1, restricted), false);
  await run(2, restricted);
  await run(2, { ...opts, mode: "final" });
});
test("unknown evidence fails closed, failed provider preserves previous assessment and does not fall back", async (t) => {
  const f = fixture(turn());
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const u = units(f.store, f.store.messages(day), opts)[0];
  const run = (mock: () => Promise<string>) =>
    analyze(f.store, f.bb.sdk.threads, u, opts, mock, signal);
  await run(async () => answer());
  const previous = f.store.assessments(day, day);
  assert.equal(previous[0].observations[0].status, "In progress");
  await assert.rejects(
    run(async () => answer(["fake"])),
    /evidence/,
  );
  await assert.rejects(
    run(async () => answer(["m0"], "g100")),
    /task/,
  );
  let calls = 0;
  await assert.rejects(
    run(async () => {
      calls++;
      throw Error("quota");
    }),
    /quota/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(f.store.assessments(day, day), previous);
});
test("explicit evidence permits unplanned classification and one request can describe independent goals", async (t) => {
  const a = turn();
  a.user.text =
    "Unexpected outage outside the plan. Also update the setup guide.";
  const f = fixture(a);
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const u = units(f.store, f.store.messages(day), opts)[0];
  const item = JSON.parse(answer(["m0", "m1"])).tasks[0];
  const send = async () =>
    JSON.stringify({
      tasks: [
        { ...item, quote: "Unexpected outage outside the plan" },
        { ...item, title: "Update guide", plan: "Unknown" },
      ],
    });
  await analyze(f.store, f.bb.sdk.threads, u, opts, send, signal);
  const result = f.store.assessments(day, day)[0].observations;
  assert.notEqual(result[0].id, result[1].id);
  assert.equal(result[0].plan, "Unplanned");
  assert.equal(result[1].plan, "Unknown");
});
test("interrupted turns, system notifications and the journal itself cannot become completed tasks", async (t) => {
  const a = turn();
  a.events[2].data.status = "interrupted";
  const sys = turn(thread("system"));
  sys.user.initiator = "system";
  const self = turn(thread("self"), start, 0, "work-journal");
  const f = fixture(a, sys, self);
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const rows = f.store.messages(day);
  assert.equal(rows.filter((m) => m.kind === "Result").length, 0);
  assert.equal(rows.filter((m) => m.kind === "Request").length, 1);
  let calls = 0;
  const final = { ...opts, mode: "final" as const };
  await analyze(
    f.store,
    f.bb.sdk.threads,
    units(f.store, rows, final)[0],
    final,
    async () => {
      calls++;
      return answer();
    },
    signal,
  );
  assert.equal(calls, 0);
});
test("excluded child text is never retrieved, even on a retry or a project change in the queue", async (t) => {
  const a = turn();
  const b = turn(thread("child", "secret"), start + 1000, 0, "delivery", "one");
  const retry = turn(b.t, start + 2000, 6, "delivery", "one");
  retry.events[0].data.retryOfRequestId = "req0";
  const f = fixture(a, b, retry);
  t.after(() => f.harness.lifecycle.dispose());
  await f.sync();
  const blocked = { ...opts, excluded: ["secret"] };
  const [root, delegate] = units(f.store, f.store.messages(day), blocked);
  const send = async (prompt: string) => {
    assert.doesNotMatch(prompt, /Reply-child|Request-child/);
    return answer(["m0", "m1"]);
  };
  await analyze(f.store, f.bb.sdk.threads, root, blocked, send, signal);
  assert.equal(
    await analyze(f.store, f.bb.sdk.threads, delegate, blocked, send, signal),
    false,
  );
  a.t.projectId = "secret";
  await assert.rejects(
    analyze(f.store, f.bb.sdk.threads, root, blocked, send, signal),
    /Source changed/,
  );
  assert.equal(f.harness.inspection.sdk.callsTo("threads.message").length, 2);
});

test("Unplanned requires explicit evidence, including context around the quoted span", async (t) => {
  const sample = turn();
  const f = fixture(sample);
  t.after(() => f.harness.lifecycle.dispose());
  for (const [text, quote, plan] of [
    ["Update guide", "Update guide", "Unknown"],
    ["Unexpected test result", "Unexpected test result", "Unknown"],
    ["Change of plans. Fix this now.", "Change of plans", "Unplanned"],
    ["This was not an unexpected outage.", "unexpected outage", "Unknown"],
    ["Was this unplanned?", "unplanned", "Unknown"],
    [
      "If this is an unexpected request, tell me.",
      "unexpected request",
      "Unknown",
    ],
    ["Unexpected outage outside the plan.", "Unexpected outage", "Unplanned"],
    ["Внеплановая задача, обнови сайт.", "Внеплановая задача", "Unplanned"],
    ["Это не внеплановая задача.", "внеплановая задача", "Unknown"],
  ]) {
    sample.user.text = text;
    sample.t.updatedAt++;
    await f.sync();
    const [u] = units(f.store, f.store.messages(day), opts);
    const task = { ...JSON.parse(answer()).tasks[0], quote };
    await analyze(
      f.store,
      f.bb.sdk.threads,
      u,
      opts,
      async () => JSON.stringify({ tasks: [task] }),
      signal,
    );
    assert.equal(
      f.store.assessments(day, day)[0].observations[0].plan,
      plan,
      text,
    );
  }
});
