import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { fixture, turn, start, clock } from "./fixture.ts";
import { activity } from "../src/activity.ts";
import {
  defaults,
  inbox,
  processRange,
  recent,
  reconcile,
  setClock,
  view,
} from "../src/journal.ts";
import type { Page } from "../server.ts";

test("BB slots show the badge and selected card, navigate by date and message sequence, and read without analysis", async (t) => {
  t.mock.method(Date, "now", () => start + 3600000);
  const dom = new JSDOM("<!doctype html><body></body>", {
    url: "http://localhost",
  });
  const win = dom.window;
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Element: win.Element,
    Node: win.Node,
    MutationObserver: win.MutationObserver,
  });
  t.after(() => dom.window.close());
  const { loadPluginApp, renderSlot } =
    await import("@get-bb/plugin-sdk/testing/app");
  const { fireEvent, within } = await import("@testing-library/react");
  const app = await loadPluginApp(() => import("../app.tsx"));
  const f = fixture(turn());
  t.after(() => f.harness.lifecycle.dispose());
  setClock(f.store, clock, start);
  await f.sync();
  const date = "2026-12-21";
  await processRange(
    f.store,
    f.bb.sdk.threads,
    recent(date),
    defaults,
    async () =>
      JSON.stringify({
        tasks: [
          {
            match: null,
            title: "Fix totals",
            summary: "Verified invoices",
            status: "Completed",
            evidence: ["m0", "m1"],
          },
        ],
      }),
    new AbortController().signal,
  );
  reconcile(f.store, start + 12 * 3600000, defaults);
  const info = { ...inbox(f.store), thread: "selected" };
  function page(weekly: boolean): Page {
    return {
      report: view(f.store, date, weekly, defaults, date),
      analysis: null,
      enabled: false,
      paused: false,
      projects: { shop: "Shop" },
      days: info.days,
      model: "",
      endpoint: "",
      thread: info.thread,
      clock,
      inventory: 1,
      running: false,
      error: false,
    };
  }
  const rpc = {
    journal_inbox: () => info,
    journal_page: () => page(false),
    journal_read: () => true,
  };
  const header = app.threadHeaderRows[0];
  const props = {
    environment: null,
    threadId: "different",
    projectId: "example",
  };
  const other = renderSlot(header, props, { rpc });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(other.container.textContent, "");
  other.lifecycle.unmount();
  const card = renderSlot(header, { ...props, threadId: "selected" }, { rpc });
  fireEvent.click(await card.findByText(/Open journal/));
  assert.match(
    JSON.stringify(card.inspection.navigateCalls),
    /day\/2026-12-21/,
  );
  card.lifecycle.unmount();
  const nav = app.navPanels[0];
  function Badge() {
    const badge = nav.experimental_useBadge?.();
    return <span>{badge?.label}</span>;
  }
  const badge = renderSlot({ component: Badge }, {}, { rpc });
  await badge.findByText("1 unread recap");
  badge.lifecycle.unmount();
  const slot = renderSlot(nav, { subPath: "day/" + date }, { rpc });
  await slot.findByText("Fix totals");
  fireEvent.click(slot.getByText("Week"));
  fireEvent.click(slot.getByText("Fix totals"));
  fireEvent.click(slot.getByText(/Result ↗/));
  const log = JSON.stringify(slot.inspection.navigateCalls);
  assert.match(log, /week\/2026-12-21/);
  assert.match(log, /messageSeq":4/);
  assert.match(JSON.stringify(slot.inspection.rpcCalls), /journal_read/);
  assert.doesNotMatch(
    JSON.stringify(slot.inspection.rpcCalls),
    /journal_start/,
  );
  slot.lifecycle.unmount();
  const week = renderSlot(
    nav,
    { subPath: "week/" + date },
    { rpc: { ...rpc, journal_page: () => page(true) } },
  );
  await week.findByText("Weekly retrospective");
  fireEvent.click(week.getByText("Tue"));
  assert.match(
    JSON.stringify(week.inspection.navigateCalls),
    /day\/2026-12-22/,
  );
  week.lifecycle.unmount();

  const pendingCard = renderSlot(
    header,
    { ...props, threadId: "selected" },
    {
      rpc: {
        ...rpc,
        journal_inbox: () => ({
          ...info,
          card: {
            ...info.card!,
            count: 0,
            summary: "",
            stats: { ...info.card!.stats, analyzed: 0 },
          },
        }),
      },
    },
  );
  await pendingCard.findByText("Analysis pending");
  assert.match(pendingCard.container.textContent!, /2 messages/);
  assert.doesNotMatch(pendingCard.container.textContent!, /0 tasks/);
  pendingCard.lifecycle.unmount();

  const late = page(false);
  late.report.afterProgress = 1;
  late.report.hasAfter = true;
  late.report.after = late.report.group;
  late.report.group = late.report.supplement;
  const progress = renderSlot(
    nav,
    { subPath: "day/" + date },
    { rpc: { ...rpc, journal_page: () => late } },
  );
  await progress.findByText(/After recap · 0 messages · 1 progress update/);
  await progress.findByText("Fix totals");
  progress.lifecycle.unmount();

  const local = page(false);
  local.report = view(
    f.store,
    date,
    false,
    { ...defaults, excluded: ["shop"] },
    date,
    true,
  );
  local.activity = activity(
    f.store,
    local.report,
    new Map([["one", "Checkout totals"]]),
    defaults,
  );
  const recentPanel = renderSlot(
    nav,
    { subPath: "recent/" + date },
    {
      rpc: { ...rpc, journal_page: () => local },
    },
  );
  await recentPanel.findByText("Activity by project");
  assert.match(recentPanel.container.textContent!, /Active threads by day/);
  assert.doesNotMatch(recentPanel.container.textContent!, /0 tasks/);
  fireEvent.click(recentPanel.getByText("Background"));
  await recentPanel.findByText(/No matching threads/);
  fireEvent.click(recentPanel.getByText("Personal"));
  const search = recentPanel.getByLabelText("Find a project or thread");
  fireEvent.change(search, { target: { value: "unknown project" } });
  await recentPanel.findByText(/No matching threads/);
  fireEvent.change(search, { target: { value: "CHECKOUT" } });
  const projects = within(recentPanel.getByLabelText("Activity by project"));
  fireEvent.click(await projects.findByText("Shop"));
  fireEvent.click(projects.getAllByText("Checkout totals").at(-1)!);
  fireEvent.click(projects.getByText("Request ↗"));
  assert.match(
    JSON.stringify(recentPanel.inspection.navigateCalls),
    /messageSeq":1/,
  );
  assert.doesNotMatch(
    JSON.stringify(recentPanel.inspection.rpcCalls),
    /journal_read|journal_start/,
  );
  recentPanel.lifecycle.unmount();

  const home = renderSlot(
    nav,
    { subPath: "" },
    {
      rpc: { ...rpc, journal_page: () => ({ ...local, days: [] }) },
    },
  );
  await home.findByText("Activity by project");
  assert.match(JSON.stringify(home.inspection.navigateCalls), /"recent"/);
  home.lifecycle.unmount();
});
