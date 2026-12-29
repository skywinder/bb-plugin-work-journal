import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Evidence, Observation } from "./goals.ts";
import { dateAt, type Era } from "./dates.ts";

type DB = ReturnType<BbPluginApi["storage"]["database"]>;
export type Message = Omit<Evidence, "links"> & {
  day: string;
  at: number;
  project: string;
  request: string;
  sender: string | null;
  origin: "user" | "automations" | "delegate" | "other";
};
export type Marker = {
  seq: number;
  turn: string | null;
  request: string | null;
  retry: string | null;
  plugin: string | null;
  state: string;
};
export type Source = {
  id: string;
  project: string;
  parent: string | null;
  updated: number;
  cursor: number;
  failed: number;
};
// This metadata stays in the assessment, never in a report or model prompt.
export type ContextSource = Pick<Source, "id" | "project" | "parent">;
type StoredAssessment = {
  observations: Observation[];
  sources: ContextSource[];
};
function decodeAssessment(json: string): StoredAssessment {
  const data = JSON.parse(json) as Observation[] | StoredAssessment;
  // Pre-provenance assessments remain readable, but cannot seed a new prompt.
  return Array.isArray(data) ? { observations: data, sources: [] } : data;
}
const tables = [
  "source",
  "marker",
  "message",
  "archive",
  "assessment",
  "report",
  "meta",
];
export class Store {
  constructor(readonly db: DB) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS source(id TEXT PRIMARY KEY,project TEXT,parent TEXT,updated INTEGER,cursor INTEGER,failed INTEGER);
    CREATE TABLE IF NOT EXISTS marker(thread TEXT,seq INTEGER,turn TEXT,request TEXT,retry TEXT,plugin TEXT,state TEXT,PRIMARY KEY(thread,seq));
    CREATE TABLE IF NOT EXISTS message(thread TEXT,seq INTEGER,day TEXT,at INTEGER,kind TEXT,digest TEXT,project TEXT,request TEXT,sender TEXT,origin TEXT,PRIMARY KEY(thread,seq));
    CREATE INDEX IF NOT EXISTS messages_by_date ON message(day,at);
    CREATE INDEX IF NOT EXISTS messages_by_request ON message(request,at);
    CREATE TABLE IF NOT EXISTS archive(thread TEXT,at INTEGER,day TEXT,direct INTEGER,PRIMARY KEY(thread,at));
    CREATE TABLE IF NOT EXISTS assessment(unit TEXT PRIMARY KEY,day TEXT,version TEXT,policy TEXT,observations TEXT,created INTEGER);
    CREATE INDEX IF NOT EXISTS assessments_by_date ON assessment(day);
    CREATE TABLE IF NOT EXISTS report(day TEXT PRIMARY KEY,issued INTEGER,seen INTEGER,body TEXT);
    `);
  }
  get<T>(key: string, fallback: T): T {
    const value = this.db
      .prepare("SELECT value FROM meta WHERE key=?")
      .pluck()
      .get(key);
    return typeof value === "string" ? JSON.parse(value) : fallback;
  }
  put(key: string, value: unknown) {
    this.db
      .prepare("INSERT OR REPLACE INTO meta VALUES (?,?)")
      .run(key, JSON.stringify(value));
  }
  clear() {
    this.db.transaction(() => {
      for (const table of tables) this.db.exec("DELETE FROM " + table);
    })();
    this.db.pragma("incremental_vacuum");
  }
  source(id: string) {
    return this.db.prepare("SELECT * FROM source WHERE id=?").get(id) as
      Source | undefined;
  }
  failed(id: string, project: string) {
    this.db
      .prepare(
        "INSERT INTO source VALUES(?,?,NULL,0,0,1) ON CONFLICT(id) DO UPDATE SET failed=1",
      )
      .run(id, project);
  }
  forget(id: string) {
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM source WHERE id=?").run(id);
      for (const table of ["message", "marker"])
        this.db.prepare("DELETE FROM " + table + " WHERE thread=?").run(id);
    })();
  }
  markers(id: string) {
    return this.db
      .prepare("SELECT * FROM marker WHERE thread=? ORDER BY seq")
      .all(id) as Marker[];
  }
  replace(s: Source, markers: Marker[], messages: Message[]) {
    this.db.transaction(() => {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO source VALUES (@id,@project,@parent,@updated,@cursor,@failed)",
        )
        .run(s);
      const mark = this.db.prepare(
        "INSERT OR REPLACE INTO marker VALUES (?,?,?,?,?,?,?)",
      );
      for (const m of markers)
        mark.run(s.id, m.seq, m.turn, m.request, m.retry, m.plugin, m.state);
      this.db.prepare("DELETE FROM message WHERE thread=?").run(s.id);
      const insert = this.db.prepare(
        "INSERT OR REPLACE INTO message VALUES (@thread,@seq,@day,@at,@kind,@digest,@project,@request,@sender,@origin)",
      );
      for (const m of messages) insert.run(m);
    })();
  }
  messages(from: string, to = from) {
    return this.db
      .prepare(
        "SELECT * FROM message WHERE day BETWEEN ? AND ? ORDER BY at,seq",
      )
      .all(from, to) as Message[];
  }
  originalRequest(request: string) {
    return this.db
      .prepare(
        // A surviving retry must not become the new anchor if its original
        // request has been deleted. Only the original marker owns this ID.
        `SELECT m.* FROM message m JOIN marker r ON r.thread=m.thread AND r.seq=m.seq
         WHERE m.request=? AND m.kind='Request' AND r.state='request'
           AND r.retry IS NULL AND m.request=m.thread || ':' || r.request
         ORDER BY m.at,m.seq LIMIT 1`,
      )
      .get(request) as Message | undefined;
  }
  precedingRequest(thread: string, at: number) {
    return this.db
      .prepare(
        "SELECT request FROM message WHERE thread=? AND kind='Request' AND at<=? ORDER BY at DESC,seq DESC LIMIT 1",
      )
      .pluck()
      .get(thread, at) as string | undefined;
  }
  available(
    e: Pick<Evidence, "thread" | "seq" | "digest" | "kind"> & {
      links?: string[];
    },
  ) {
    return !!this.db
      .prepare(
        "SELECT 1 FROM message JOIN source ON thread=id WHERE thread=? AND seq=? AND digest=? AND kind=? AND failed=0",
      )
      .get(e.thread, e.seq, e.digest, e.kind);
  }
  archive(
    changed: { id: string; visibility: string; archivedAt: number | null }[],
    eras: Era[],
    appTarget?: string,
  ) {
    const insert = this.db.prepare(`INSERT INTO archive VALUES(?,?,?,?)
      ON CONFLICT(thread,at) DO UPDATE SET direct=coalesce(archive.direct,excluded.direct)`);
    for (const t of changed)
      if (t.visibility === "visible" && t.archivedAt != null)
        insert.run(
          t.id,
          t.archivedAt,
          dateAt(t.archivedAt, eras),
          appTarget === undefined ? null : Number(t.id === appTarget),
        );
  }
  archives(from: string, to: string, until = Number.MAX_SAFE_INTEGER) {
    const rows = this.db
      .prepare(
        "SELECT thread,direct FROM archive WHERE day BETWEEN ? AND ? AND at<=?",
      )
      .all(from, to, until) as { thread: string; direct: number | null }[];
    const total = new Set(rows.map((r) => r.thread)).size;
    return {
      total: total || null,
      ...(total && rows.every((r) => r.direct !== null)
        ? {
            direct: new Set(rows.filter((r) => r.direct).map((r) => r.thread))
              .size,
          }
        : {}),
    };
  }
  save(
    unit: string,
    day: string,
    version: string,
    policy: string,
    observations: Observation[],
    created: number,
    sources: ContextSource[] = [],
  ) {
    this.db
      .prepare("INSERT OR REPLACE INTO assessment VALUES (?,?,?,?,?,?)")
      .run(
        unit,
        day,
        version,
        policy,
        JSON.stringify({ observations, sources }),
        created,
      );
  }
  candidates(policy: string, day: string) {
    const rows = this.db
      .prepare(
        "SELECT observations FROM assessment WHERE policy=? AND day<=? ORDER BY created DESC LIMIT 500",
      )
      .pluck()
      .all(policy, day) as string[];
    return rows.map(decodeAssessment).filter((row) => row.sources.length > 0);
  }
  assessments(from: string, to: string) {
    const rows = this.db
      .prepare(
        "SELECT * FROM assessment WHERE day BETWEEN ? AND ? ORDER BY created",
      )
      .all(from, to) as {
      unit: string;
      day: string;
      version: string;
      policy: string;
      observations: string;
      created: number;
    }[];
    return rows.map((r) => ({
      ...r,
      observations: decodeAssessment(r.observations).observations,
    }));
  }
  issue(day: string, issued: number, body: unknown, seen = false) {
    return !!this.db
      .prepare("INSERT OR IGNORE INTO report VALUES(?,?,?,?)")
      .run(day, issued, Number(seen), JSON.stringify(body)).changes;
  }
  report<T>(day: string) {
    const row = this.db.prepare("SELECT * FROM report WHERE day=?").get(day) as
      { issued: number; seen: number; body: string } | undefined;
    return row && { ...row, body: JSON.parse(row.body) as T };
  }
  read(day: string) {
    return this.db
      .prepare("UPDATE report SET seen=1 WHERE day=? AND seen=0")
      .run(day).changes;
  }
  unread() {
    return this.db
      .prepare("SELECT day FROM report WHERE seen=0 ORDER BY day DESC")
      .pluck()
      .all() as string[];
  }
}
