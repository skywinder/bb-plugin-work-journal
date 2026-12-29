import { createHash } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Store, Marker, Message } from "./store.ts";
import { dateAt, type Era } from "./dates.ts";

type Threads = BbPluginApi["sdk"]["threads"];
type Event = Awaited<ReturnType<Threads["events"]["list"]>>[number];
type Row = Awaited<ReturnType<Threads["message"]>>["message"];
type Thread = Awaited<ReturnType<Threads["list"]>>[number];
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");

function marker(e: Event): Marker {
  const m = {
    seq: e.seq,
    turn: e.scope.kind === "turn" ? e.scope.turnId : null,
    request: null,
    retry: null,
    plugin: null,
    state: "",
  };
  if (e.type === "client/turn/requested")
    return {
      ...m,
      state: "request",
      request: e.data.requestId,
      retry: e.data.retryOfRequestId ?? null,
      plugin: e.data.originPluginId ?? null,
    };
  if (e.type === "turn/input/accepted")
    return { ...m, state: "accepted", request: e.data.clientRequestId };
  if (e.type === "turn/started" && e.data.parentToolCallId)
    return { ...m, state: "nested" };
  if (e.type === "turn/completed") return { ...m, state: e.data.status };
  return m;
}

function projectRows(
  thread: Thread,
  markers: Marker[],
  rows: Row[],
  topLevel: Set<string>,
  eras: Era[],
) {
  const requests = new Map(
    markers.filter((m) => m.state === "request").map((m) => [m.seq, m]),
  );
  const byId = new Map([...requests.values()].map((m) => [m.request, m]));
  const accepted = new Map(
    markers
      .filter((m) => m.state === "accepted")
      .map((m) => [m.request, m.turn]),
  );
  const finished = new Set(
    markers.filter((m) => m.state === "completed").map((m) => m.turn),
  );
  const nested = new Set(
    markers.filter((m) => m.state === "nested").map((m) => m.turn),
  );
  const replies = new Map<string, Message>();
  const owners = new Map<string, Message | null>();
  const messages: Message[] = [];
  let owner: Message | null = null;
  const first = rows.find((r) => r.role === "user");
  for (const row of rows) {
    if (row.turnId && nested.has(row.turnId)) continue;
    const base = {
      seq: row.messageSeq,
      thread: thread.id,
      at: row.createdAt,
      day: dateAt(row.createdAt, eras),
      project: thread.projectId,
      digest: digest(row.text),
    };
    if (row.role === "user") {
      let req = requests.get(row.messageSeq);
      const turn = row.turnId ?? accepted.get(req?.request ?? null);
      const visited = new Set<string>();
      while (req?.retry && !visited.has(req.retry)) {
        visited.add(req.retry);
        req = byId.get(req.retry);
      }
      const plugin =
        req?.plugin ?? (row === first ? thread.originPluginId : null);
      owner = null;
      if (
        row.initiator !== "system" &&
        row.turnRequest.status !== "rejected" &&
        plugin !== "work-journal"
      ) {
        const origin =
          plugin === "automations"
            ? "automations"
            : !req || row.turnRequest.isGrouped
              ? "other"
              : row.senderThreadId
                ? "delegate"
                : !plugin && row.initiator === "user"
                  ? "user"
                  : "other";
        owner = {
          ...base,
          kind: "Request",
          request: thread.id + ":" + (req?.request ?? row.messageSeq),
          origin,
          sender: row.senderThreadId,
        };
        messages.push(owner);
      }
      if (turn) owners.set(turn, owner);
    } else if (row.turnId) {
      const source = owners.has(row.turnId) ? owners.get(row.turnId) : owner;
      if (!source) continue;
      owners.set(row.turnId, source);
      const msg: Message = {
        ...base,
        kind: "Progress",
        request: source.request,
        origin: source.origin,
        sender: source.sender,
      };
      messages.push(msg);
      if (finished.has(row.turnId) && topLevel.has(row.id))
        replies.set(row.turnId, msg);
    }
  }
  for (const reply of replies.values()) reply.kind = "Result";
  return messages;
}

export async function syncThread(
  store: Store,
  threads: Threads,
  t: Thread,
  eras: Era[],
  signal: AbortSignal,
  force = false,
) {
  if (
    t.visibility !== "visible" ||
    t.deletedAt != null ||
    t.originPluginId === "work-journal"
  ) {
    store.forget(t.id);
    return;
  }
  store.archive([t], eras);
  const prev = store.source(t.id);
  if (
    !force &&
    prev &&
    !prev.failed &&
    prev.updated === t.updatedAt &&
    prev.project === t.projectId &&
    prev.parent === t.parentThreadId &&
    t.status !== "active"
  )
    return;
  try {
    let cursor = prev?.cursor ?? 0;
    const delta: Marker[] = [];
    for (;;) {
      const page = await threads.events.list({
        threadId: t.id,
        signal,
        limit: 100,
        order: "asc",
        ...(cursor ? { afterSeq: cursor } : {}),
        types: [
          "client/turn/requested",
          "turn/started",
          "turn/completed",
          "turn/input/accepted",
        ],
      });
      delta.push(...page.map(marker));
      if (!page.length) break;
      const last = page.at(-1)!.seq;
      if (last <= cursor) throw Error("Event cursor stalled");
      cursor = last;
      if (page.length < 100) break;
    }
    // Re-read visible rows on changed threads even when an in-place edit
    // did not advance the event sequence. Never persist tool or message text.
    const rows = new Map<string, Row>();
    const topLevel = new Set<string>();
    let before: { anchorSeq: number; anchorId: string } | null = null;
    const seen = new Set<string>();
    do {
      signal.throwIfAborted();
      const page: Extract<
        Awaited<ReturnType<Threads["timeline"]>>,
        { rows: unknown }
      > = await threads.timeline({
        threadId: t.id,
        signal,
        includeNestedRows: true,
        deferContent: true,
        ...(before
          ? {
              beforeAnchorSeq: before.anchorSeq,
              beforeAnchorId: before.anchorId,
            }
          : {}),
      });
      for (const row of page.rows) {
        if (row.kind === "conversation") {
          rows.set(row.id, row);
          topLevel.add(row.id);
        }
        if (row.kind === "turn")
          for (const child of row.children ?? []) {
            if (child.kind === "conversation" && child.turnId === row.turnId)
              rows.set(child.id, child);
          }
      }
      before = page.timelinePage.olderCursor;
      if (before && seen.has(before.anchorId))
        throw Error("Timeline cursor stalled");
      if (before) seen.add(before.anchorId);
    } while (before);
    signal.throwIfAborted();
    const messages = projectRows(
      t,
      [...store.markers(t.id), ...delta],
      [...rows.values()].sort((a, b) => a.messageSeq - b.messageSeq),
      topLevel,
      eras,
    );
    store.replace(
      {
        id: t.id,
        project: t.projectId,
        parent: t.parentThreadId,
        updated: t.updatedAt,
        cursor,
        failed: 0,
      },
      delta,
      messages,
    );
  } catch {
    signal.throwIfAborted();
    store.failed(t.id, t.projectId);
  }
}

export async function syncAll(
  store: Store,
  threads: Threads,
  eras: Era[],
  signal: AbortSignal,
  progress = () => {},
  changed = new Set<string>(),
  titles?: Map<string, string>,
) {
  const inventory = new Map<string, Thread>();
  store.put("scanning", true);
  try {
    for (const archived of [false, true]) {
      for (let offset = 0; ; offset += 100) {
        const page = await threads.list({
          archived,
          limit: 100,
          offset,
          includeHidden: false,
          signal,
        });
        signal.throwIfAborted();
        for (const t of page) inventory.set(t.id, t);
        if (page.length < 100) break;
      }
    }
    store.put("inventory", inventory.size);
    // Confirm absences independently, since offset pagination can race moves.
    const missing = (
      store.db.prepare("SELECT id FROM source").pluck().all() as string[]
    ).filter((id) => !inventory.has(id));
    for (let i = 0; i < missing.length; i += 100) {
      const ids = missing.slice(i, i + 100);
      for (const archived of [false, true]) {
        for (const t of await threads.list({
          archived,
          threadIds: ids,
          limit: 100,
          signal,
        }))
          inventory.set(t.id, t);
      }
      signal.throwIfAborted();
      for (const id of ids) if (!inventory.has(id)) store.forget(id);
    }
    if (titles) {
      titles.clear();
      for (const t of inventory.values()) {
        if (t.visibility === "visible" && t.deletedAt == null)
          titles.set(
            t.id,
            (t.title || t.titleFallback || "Untitled thread").slice(0, 180),
          );
      }
    }
    const rebuild = store.get<number>("readerVersion", 0) !== 3;
    let count = 0;
    for (const t of [...inventory.values()].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    )) {
      signal.throwIfAborted();
      await syncThread(
        store,
        threads,
        t,
        eras,
        signal,
        rebuild || changed.has(t.id),
      );
      if (++count % 25 === 0) {
        progress();
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    signal.throwIfAborted();
    store.put("readerVersion", 3);
    store.put("lastSync", Date.now());
    store.put("inventoryError", false);
  } catch {
    if (!signal.aborted) store.put("inventoryError", true);
  } finally {
    if (!signal.aborted) store.put("scanning", false);
  }
}
