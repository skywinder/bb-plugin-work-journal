import {
  makeThreadResponse,
  createFakePluginHost,
} from "@get-bb/plugin-sdk/testing";
import { Store } from "../src/store.ts";
import { syncAll } from "../src/history.ts";

export const clock = { since: 0, zone: "UTC", cutoff: "04:00", recap: "22:00" };
export const start = Date.parse("2026-12-21T10:00Z");
export function thread(id = "one", projectId = "shop", at = start) {
  return makeThreadResponse({
    id,
    projectId,
    createdAt: at,
    updatedAt: at,
    visibility: "visible",
    archivedAt: null,
    deletedAt: null,
    originPluginId: null,
    parentThreadId: null,
    status: "idle",
  });
}
export function turn(
  t = thread(),
  at = start,
  offset = 0,
  originPluginId?: string,
  senderThreadId?: string,
) {
  const turnId = "turn" + offset;
  const seq = offset + 1;
  const requestId = "req" + offset;
  const user = {
    kind: "conversation",
    role: "user",
    id: "u" + offset,
    threadId: t.id,
    turnId: null,
    createdAt: at,
    messageSeq: seq,
    text: "Request-" + t.id,
    initiator: senderThreadId ? "agent" : "user",
    senderThreadId: senderThreadId ?? null,
    turnRequest: { status: "accepted", isGrouped: false },
    attachments: { files: ["attachment-private"] },
  };
  const reply = {
    kind: "conversation",
    role: "assistant",
    id: "a" + offset,
    threadId: t.id,
    turnId,
    createdAt: at + 500,
    messageSeq: seq + 3,
    text: "Reply-" + t.id + " https://example.org/pull/3",
  };
  const rows = [
    user,
    {
      ...reply,
      id: "p" + offset,
      messageSeq: seq + 2,
      text: "Progress-" + t.id,
      createdAt: at + 200,
    },
    { kind: "work", text: "private tool output", messageSeq: 0 },
    reply,
  ];
  const scope = { kind: "turn", turnId };
  const events = [
    {
      type: "client/turn/requested",
      seq,
      scope: { kind: "thread" },
      data: {
        requestId,
        originPluginId,
        retryOfRequestId: undefined as string | undefined,
      },
    },
    { type: "turn/started", seq: seq + 1, scope, data: {} },
    {
      type: "turn/completed",
      seq: seq + 4,
      scope,
      data: { status: "completed" },
    },
  ];
  return { rows, events, reply, user, t };
}
export function fixture(...turns: ReturnType<typeof turn>[]) {
  const failures = new Set<string>();
  const reads = { message: 0, timeline: 0 };
  const requests: { threadId: string; afterSeq?: number }[] = [];
  const list = [...new Map(turns.map((x) => [x.t.id, x.t])).values()];
  const rows = (id: string) =>
    turns.filter((x) => x.t.id === id).flatMap((x) => x.rows);
  const { bb, harness } = createFakePluginHost({
    pluginId: "work-journal",
    sdk: {
      threads: {
        list: async (args) =>
          list.filter(
            (t) =>
              !!t.archivedAt === args.archived &&
              (!args.threadIds || args.threadIds.includes(t.id)),
          ) as never,
        events: {
          list: async (args) => {
            requests.push(args as { threadId: string });
            return turns
              .filter((x) => x.t.id === args.threadId)
              .flatMap((x) => x.events)
              .filter((e) => e.seq > Number(args.afterSeq ?? 0)) as never;
          },
        },
        timeline: async (args) => {
          reads.timeline++;
          if (failures.has(args.threadId)) throw Error("unavailable");
          return {
            rows: rows(args.threadId),
            timelinePage: { olderCursor: null },
          } as never;
        },
        message: async ({ threadId, seq }) => {
          reads.message++;
          return {
            message: rows(threadId).find((r) => r.messageSeq === seq),
          } as never;
        },
        get: async ({ threadId }) =>
          list.find((t) => t.id === threadId) as never,
      },
      projects: { list: async () => [] as never },
    },
  });
  const store = new Store(bb.storage.database());
  const sync = () =>
    syncAll(store, bb.sdk.threads, [clock], new AbortController().signal);
  return { bb, harness, store, sync, failures, requests, list, reads };
}
