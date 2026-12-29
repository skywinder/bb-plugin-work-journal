import { randomUUID } from "node:crypto";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { Store } from "./src/store.ts";
import { syncAll } from "./src/history.ts";
import { options, apiUrl, connect, type Options } from "./src/providers.ts";
import {
  currentEra,
  defaults,
  inbox,
  preview,
  processRange,
  recent,
  reconcile,
  setClock,
  view,
  type Range,
  type View,
} from "./src/journal.ts";
import { type Era, add, monday, reportingDay } from "./src/dates.ts";
import { activity, type Activity } from "./src/activity.ts";
import { formatReport } from "./src/cli.ts";

const date = z.iso.date().refine((d) => d >= "1970-01-05" && d <= "9998-12-31");
const periodInput = z.object({
  date: date.optional(),
  weekly: z.boolean(),
  threeDays: z.boolean().optional(),
});
const selection = z.object({ options, period: periodInput.optional() });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm");
const zone = z
  .string()
  .max(100)
  .refine((s) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: s });
      return !!s;
    } catch {
      return false;
    }
  }, "Choose a valid time zone");
const cardSchema = z.custom<ReturnType<typeof inbox> & { thread: string }>();
export type Page = {
  report: View;
  activity?: Activity | null;
  projects: Record<string, string>;
  days: string[];
  analysis: Options | null;
  enabled: boolean;
  paused: boolean;
  running: boolean;
  error: boolean;
  model: string;
  endpoint: string;
  thread: string;
  clock: Era;
  inventory: number;
};
export const rpcContract = defineRpcContract({
  journal_page: { input: periodInput, output: z.custom<Page>() },
  journal_inbox: { input: z.null(), output: cardSchema },
  journal_read: { input: z.object({ day: date }), output: z.boolean() },
  journal_preview: {
    input: selection,
    output: z.object({
      token: z.string(),
      eligible: z.number(),
      excluded: z.number(),
      pending: z.number(),
      from: date,
      to: date,
    }),
  },
  journal_start: {
    input: z.object({ token: z.string().uuid() }),
    output: z.boolean(),
  },
  journal_stop: { input: z.null(), output: z.boolean() },
  journal_refresh: { input: z.null(), output: z.boolean() },
  journal_clear: { input: z.literal("CLEAR"), output: z.boolean() },
  journal_clock: {
    input: z.object({
      recap: time,
      cutoff: time,
      zone,
      deliveryThread: z.string().trim().max(256),
    }),
    output: z.boolean(),
  },
});

export default async function plugin(bb: BbPluginApi) {
  const store = new Store(bb.storage.database());
  const settings = bb.settings.define({
    deliveryThread: {
      type: "string",
      label: "Delivery thread ID",
      description:
        "Show the evening card above this conversation. Leave empty to hide it.",
      default: "",
    },
    zone: {
      type: "string",
      label: "Reporting time zone",
      description: "IANA time zone, for example Europe/London",
      default: Intl.DateTimeFormat().resolvedOptions().timeZone,
      experimental_schema: zone,
    },
    recap: {
      type: "string",
      label: "Evening recap",
      default: "22:00",
      experimental_schema: time,
    },
    cutoff: {
      type: "string",
      label: "New day starts",
      default: "04:00",
      experimental_schema: time,
    },
    model: {
      type: "string",
      label: "Model",
      description: "Required for API access. Leave blank for CLI defaults.",
      default: "",
      experimental_schema: z
        .string()
        .max(256)
        .regex(/^(?!-)[^\s]*$/),
    },
    endpoint: {
      type: "string",
      label: "Chat completions URL",
      description:
        "Full HTTPS endpoint or loopback HTTP URL, including /v1/chat/completions.",
      default: "",
      experimental_schema: z
        .string()
        .max(2048)
        .refine((v) => {
          try {
            if (v) apiUrl(v);
            return true;
          } catch {
            return false;
          }
        }, "Use HTTPS or loopback HTTP, without credentials or query parameters"),
    },
    apiKey: { type: "string", label: "API key", secret: true },
  });
  let config = await settings.get();
  const clock = () => ({
    zone: config.zone,
    recap: config.recap,
    cutoff: config.cutoff,
  });
  const today = () => reportingDay(Date.now(), clock());
  const analysis = () => options.nullable().parse(store.get("options", null));
  const preferences = () => analysis() ?? defaults;
  const paused = () => store.get("paused", false);
  const target = () => JSON.stringify([config.model, config.endpoint]);
  const enabled = () =>
    !paused() &&
    store.get("enabled", false) &&
    store.get("target", "") === target();
  const eras = () => store.get<Era[]>("eras", []);
  if (!paused()) setClock(store, clock(), Date.now());
  let generation = new AbortController();
  let job: AbortController | undefined;
  let scan: Promise<void> | undefined;
  let proposal:
    | {
        token: string;
        opts: Options;
        range: Range;
        initial: boolean;
        expires: number;
        count: number;
      }
    | undefined;
  const titles = new Map<string, string>();
  let dirty = true;
  let changed = new Set<string>();
  const notify = () => {
    if (!generation.signal.aborted) bb.realtime.publish("journal-changed", {});
  };
  const projects = () => store.get<Record<string, string>>("projects", {});
  function stop() {
    job?.abort();
    job = undefined;
    proposal = undefined;
    store.put("enabled", false);
    store.put("error", false);
  }
  function issue() {
    if (
      !paused() &&
      store.get("lastSync", 0) &&
      !store.get("inventoryError", false) &&
      reconcile(store, Date.now(), preferences())
    )
      notify();
  }
  settings.onChange((next, prev) => {
    if (
      next.model !== prev.model ||
      next.endpoint !== prev.endpoint ||
      next.apiKey !== prev.apiKey
    )
      stop();
    issue();
    config = next;
    if (!paused()) setClock(store, clock(), Date.now());
    notify();
  });

  function start(range: Range, opts: Options) {
    if (job || !enabled()) return;
    const controller = (job = new AbortController());
    store.put("error", false);
    notify();
    void processRange(
      store,
      bb.sdk.threads,
      range,
      opts,
      connect(opts.provider, config),
      controller.signal,
      notify,
    )
      .catch(() => {
        if (!controller.signal.aborted) store.put("error", true);
      })
      .finally(() => {
        if (job === controller) {
          job = undefined;
          notify();
        }
      });
  }

  function refresh() {
    if (scan || paused()) return scan;
    const signal = generation.signal;
    dirty = false;
    const queued = changed;
    changed = new Set<string>();
    scan = (async () => {
      const names = await bb.sdk.projects.list({
        includePersonal: true,
        signal,
      });
      signal.throwIfAborted();
      store.put(
        "projects",
        Object.fromEntries(names.map((p) => [p.id, p.name])),
      );
    })()
      .catch(() => {})
      .then(async () => {
        if (signal.aborted) return;
        await syncAll(
          store,
          bb.sdk.threads,
          eras(),
          signal,
          notify,
          queued,
          titles,
        );
        if (signal.aborted) return;
        issue();
        const opts = analysis();
        if (
          opts &&
          enabled() &&
          !store.get("inventoryError", false) &&
          !store.get("error", false)
        )
          start(recent(today()), opts);
      })
      .finally(() => {
        if (!signal.aborted) {
          scan = undefined;
          notify();
        }
      });
    return scan;
  }
  function halt() {
    generation.abort();
    job?.abort();
    job = undefined;
    scan = undefined;
    proposal = undefined;
  }
  bb.onDispose(halt);
  bb.background.service("index", {
    async start(signal) {
      signal.addEventListener("abort", halt, { once: true });
      try {
        await refresh();
      } finally {
        signal.removeEventListener("abort", halt);
      }
    },
  });
  bb.background.schedule("recap", "* * * * *", async () => {
    if (paused()) return;
    if (dirty || scan || Date.now() - store.get("lastSync", 0) > 15 * 60000)
      await refresh();
    issue();
  });
  for (const name of [
    "thread.idle",
    "thread.created",
    "thread.active",
    "thread.failed",
    "thread.unarchived",
    "experimental_thread.events",
  ] as const)
    bb.events.on(name, ({ thread }) => {
      if (paused() || thread.visibility !== "visible") return;
      changed.add(thread.id);
      dirty = true;
    });
  bb.events.on("thread.archived", ({ thread }) => {
    if (!paused()) store.archive([thread], eras());
    dirty = true;
  });
  bb.events.on("thread.deleted", ({ thread }) => {
    titles.delete(thread.id);
    store.forget(thread.id);
    dirty = true;
    notify();
  });

  bb.rpc.register(rpcContract, {
    journal_page: ({ date, weekly, threeDays }) => {
      const now = today();
      const days = store.unread();
      const report = view(
        store,
        date ?? (threeDays ? now : days[0]) ?? now,
        weekly,
        preferences(),
        now,
        !weekly && !!threeDays,
      );
      if (paused()) report.clock = { ...clock(), since: 0 };
      const names = projects();
      for (const id of store.db
        .prepare("SELECT DISTINCT project FROM source")
        .pluck()
        .all() as string[])
        names[id] ??= id;
      return {
        report,
        activity: paused()
          ? null
          : activity(store, report, titles, preferences()),
        projects: names,
        days,
        analysis: analysis(),
        running: !!job,
        enabled: enabled(),
        paused: paused(),
        error: store.get("error", false),
        model: config.model,
        endpoint: config.endpoint,
        thread: config.deliveryThread,
        clock: { ...clock(), since: 0 },
        inventory: store.get("inventory", 0),
      };
    },
    journal_inbox: () => ({ ...inbox(store), thread: config.deliveryThread }),
    journal_read: ({ day }) => {
      if (store.read(day)) notify();
      return true;
    },
    journal_preview: ({ options: opts, period }) => {
      if (
        scan ||
        paused() ||
        !store.get("lastSync", 0) ||
        store.get("inventoryError", false)
      )
        throw Error("Wait for a successful local index refresh.");
      if (opts.provider === "api" && (!config.model || !config.endpoint))
        throw Error("Set the endpoint and model in plugin settings first.");
      const d = period?.date ?? today();
      const range = period
        ? {
            from: period.weekly ? monday(d) : period.threeDays ? add(d, -2) : d,
            to: period.weekly ? add(monday(d), 6) : d,
          }
        : recent(today());
      const counts = preview(store, range, opts);
      const token = randomUUID();
      proposal = {
        token,
        opts,
        range,
        initial: !period,
        expires: Date.now() + 300000,
        count: counts.pending,
      };
      return { ...counts, ...range, token };
    },
    journal_start: ({ token }) => {
      const p = proposal;
      if (
        !p ||
        token !== p.token ||
        p.expires < Date.now() ||
        paused() ||
        preview(store, p.range, p.opts).pending !== p.count
      )
        throw Error(
          "The selection or index changed. Review the estimate again.",
        );
      if (
        !p.initial &&
        (!enabled() || JSON.stringify(p.opts) !== JSON.stringify(analysis()))
      )
        throw Error("Enable these analysis settings first.");
      stop();
      store.put("options", p.opts);
      store.put("target", target());
      store.put("enabled", true);
      start(p.range, p.opts);
      return true;
    },
    journal_stop: () => {
      stop();
      notify();
      return true;
    },
    journal_refresh: () => {
      if (paused()) {
        store.put("paused", false);
        setClock(store, clock(), Date.now());
      }
      void refresh();
      return true;
    },
    journal_clear: () => {
      halt();
      generation = new AbortController();
      changed.clear();
      titles.clear();
      store.clear();
      store.put("paused", true);
      notify();
      return true;
    },
    journal_clock: async (input) => {
      await settings.experimental_set(input);
      return true;
    },
  });
  const usage = "bb work-journal day|week [YYYY-MM-DD] [--json]";
  bb.cli.register({
    name: "work-journal",
    summary: "Read a saved work journal day or week",
    commands: ["day", "week"].map((name) => ({
      name,
      summary: "Read a reporting " + name,
      usage,
    })),
    async run(argv) {
      const [command, when, ...rest] = argv.filter((a) => a !== "--json");
      if (!command || command === "--help" || command === "help")
        return { exitCode: 0, stdout: usage };
      const d = date.safeParse(when ?? today());
      if (
        rest.length ||
        !d.success ||
        !(command === "day" || command === "week")
      )
        return { exitCode: 1, stderr: usage };
      if (paused())
        return {
          exitCode: 1,
          stderr: "Journal cleared. Resume indexing in Work Journal.",
        };
      const data = view(
        store,
        d.data,
        command === "week",
        preferences(),
        today(),
      );
      const json = argv.includes("--json");
      const text = json ? JSON.stringify(data) : formatReport(data, projects());
      if (Buffer.byteLength(text) > 96000) {
        if (json)
          return {
            exitCode: 1,
            stderr:
              "Report too large. Read individual days or open Work Journal.",
          };
        return {
          exitCode: 0,
          stdout:
            text.slice(0, 22000) + "\n… Open Work Journal for the full report.",
        };
      }
      return { exitCode: 0, stdout: text };
    },
  });
}
