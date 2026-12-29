import { useCallback, useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  useRpc,
  useRealtime,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import type { Page, rpcContract } from "./server.ts";
import type { Options } from "./src/providers.ts";
import type { inbox } from "./src/journal.ts";
import {
  Report,
  Button,
  muted,
  field,
  plural,
  dateLabel,
} from "./src/report.tsx";

function useInbox() {
  const rpc = useRpc<typeof rpcContract>();
  const [state, setState] = useState<
    (ReturnType<typeof inbox> & { thread: string }) | null
  >(null);
  const refresh = useCallback(() => {
    rpc.call("journal_inbox").then(setState, () => setState(null));
  }, [rpc]);
  useEffect(refresh, [refresh]);
  useRealtime("journal-changed", refresh);
  return state;
}
export function useBadge() {
  const count = useInbox()?.days.length;
  return count ? { count, label: plural(count, "unread recap") } : null;
}
function Card({ threadId }: { threadId: string }) {
  const state = useInbox();
  const navigate = useBbNavigate();
  if (!state?.card || !state.thread || state.thread !== threadId) return null;
  const c = state.card;
  const pending = c.stats.eligible > c.stats.analyzed;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/50 px-4 py-2 text-xs">
      <div className="min-w-0 flex-1 basis-44">
        <p className={muted}>
          {c.reconstructed ? "Reconstructed" : "Evening recap"} ·{" "}
          {dateLabel(c.day)} · {c.recap}
        </p>
        <strong>
          {pending && !c.count
            ? plural(c.stats.requests + c.stats.replies, "message")
            : plural(c.count, "task") +
              " · " +
              c.statuses.Completed +
              " completed"}{" "}
          · {plural(c.stats.threads, "active thread")}
        </strong>
        <p className="truncate">
          {c.summary || (pending ? "Analysis pending" : "No assessed outcomes")}
        </p>
      </div>
      <Button
        onClick={() =>
          navigate.toPluginPanel("journal", { subPath: "day/" + c.day })
        }
      >
        Open journal →
      </Button>
    </div>
  );
}

type Estimate = {
  selection: string;
  token: string;
  eligible: number;
  excluded: number;
  pending: number;
  from: string;
  to: string;
};
const providers = {
  codex: "Codex CLI",
  claude: "Claude Code",
  api: "OpenAI-compatible API",
};
const inputs = {
  standard: "Requests and final replies",
  final: "Final replies only",
  progress: "Conversation with progress updates",
};
function Settings({ page, refresh }: { page: Page; refresh: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [provider, choose] = useState<Options["provider"] | "">(
    page.analysis?.provider ?? "",
  );
  const [mode, setMode] = useState<Options["mode"]>(
    page.analysis?.mode ?? "standard",
  );
  const [excluded, setExcluded] = useState(page.analysis?.excluded ?? []);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const { date, weekly, threeDays } = page.report;
  const selection = JSON.stringify([
    provider,
    mode,
    excluded,
    date,
    weekly,
    threeDays,
    page.endpoint,
    page.model,
  ]);
  useEffect(() => {
    setEstimate(null);
    setMessage("");
  }, [
    date,
    weekly,
    threeDays,
    provider,
    mode,
    excluded,
    page.enabled,
    page.model,
    page.endpoint,
  ]);
  function submit(work: () => Promise<unknown>, ok = "") {
    setBusy(true);
    setMessage("");
    work()
      .then(
        () => {
          setMessage(ok);
          refresh();
        },
        (e) => setMessage(e instanceof Error ? e.message : "Unable to save"),
      )
      .finally(() => setBusy(false));
  }
  function review(period = false) {
    if (!provider) return;
    const options = { provider, mode, excluded };
    submit(async () =>
      setEstimate({
        selection,
        ...(await rpc.call("journal_preview", {
          options,
          ...(period ? { period: { date, weekly, threeDays } } : {}),
        })),
      }),
    );
  }
  const canRequest =
    page.enabled &&
    !page.running &&
    page.analysis?.provider === provider &&
    page.analysis.mode === mode &&
    JSON.stringify(page.analysis.excluded) === JSON.stringify(excluded);
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <strong>
          {page.paused
            ? "Indexing paused"
            : page.running
              ? "Analyzing…"
              : page.error
                ? "Analysis pending · Check your connection"
                : page.enabled
                  ? "Analysis enabled"
                  : "Local only"}
        </strong>
        {page.report.coverage.scanning ? (
          <span>
            Indexing {page.report.coverage.indexed} of {page.inventory} threads…
          </span>
        ) : null}
        {page.report.coverage.inventoryError ? (
          <span>History incomplete · Refresh to retry</span>
        ) : null}
        {page.enabled && (
          <Button
            disabled={busy}
            onClick={() => submit(() => rpc.call("journal_stop"))}
          >
            Stop analysis
          </Button>
        )}
        {canRequest && (
          <Button disabled={busy} onClick={() => review(true)}>
            Analyze period
          </Button>
        )}
        <Button
          className="ml-auto"
          disabled={busy || page.report.coverage.scanning}
          onClick={() => submit(() => rpc.call("journal_refresh"))}
        >
          {page.paused ? "Resume indexing" : "Refresh index"}
        </Button>
      </div>
      {!page.paused && (
        <details>
          <summary className="cursor-pointer font-medium">
            Analysis settings
          </summary>
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-3">
              <label className="grid min-w-0 flex-1 basis-48 gap-1">
                Connection
                <select
                  className={field}
                  value={provider}
                  onChange={(e) => choose(e.target.value as typeof provider)}
                >
                  <option value="">Choose a provider</option>
                  {Object.entries(providers).map(([k, v]) => (
                    <option value={k} key={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 flex-1 basis-48 gap-1">
                Model input
                <select
                  className={field}
                  value={mode}
                  onChange={(e) => setMode(e.target.value as typeof mode)}
                >
                  {Object.entries(inputs).map(([k, v]) => (
                    <option value={k} key={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => navigate.experimental_toSettings()}>
                Model and credentials ↗
              </Button>
              <span className="break-all">
                {page.model || "CLI default"}{" "}
                {provider === "api" ? page.endpoint : ""}
              </span>
            </div>
            <fieldset>
              <legend className="mb-2 font-medium">
                Exclude projects from analysis
              </legend>
              <div className="grid max-h-36 gap-1 overflow-y-auto rounded-md border border-border p-2 sm:grid-cols-2">
                {Object.entries(page.projects)
                  .sort((a, b) => a[1].localeCompare(b[1]))
                  .map(([id, name]) => (
                    <label
                      key={id}
                      className="flex items-center gap-2 break-all"
                    >
                      <input
                        type="checkbox"
                        checked={excluded.includes(id)}
                        onChange={(e) =>
                          setExcluded(
                            e.target.checked
                              ? [...excluded, id]
                              : excluded.filter((p) => p !== id),
                          )
                        }
                      />
                      {name}
                    </label>
                  ))}
              </div>
            </fieldset>
            <p className={muted}>
              Includes short goal summaries. Quotes in replies can contain
              private information. Cloud CLIs send text to their providers.
              Codex read-only mode can still allow tools. Exclusions keep local
              counts and cannot recall previous transmissions.
            </p>
            {page.enabled && (
              <p>
                Current settings stay active until you stop analysis or confirm
                a new selection.
              </p>
            )}
            <Button
              disabled={busy || !provider || page.running}
              onClick={() => review()}
            >
              Review last 7 days
            </Button>
          </div>
        </details>
      )}
      {estimate && estimate.selection === selection && provider && (
        <div className="space-y-2 rounded-md bg-muted p-3">
          <p>
            <strong>
              {estimate.from} – {estimate.to}
            </strong>{" "}
            · {estimate.eligible} eligible requests · {estimate.excluded}{" "}
            excluded · {estimate.pending} pending analysis units
          </p>
          <p>
            {providers[provider]} · {inputs[mode]} · {excluded.length} excluded
            projects
          </p>
          <p>
            Confirm to send permitted text for this range. Each pending unit can
            use one model call. The latest seven reporting days will be analyzed
            automatically. Quota or charges may apply.
          </p>
          <div className="flex flex-wrap gap-1">
            <Button
              disabled={busy}
              onClick={() =>
                submit(async () => {
                  await rpc.call("journal_start", { token: estimate.token });
                  setEstimate(null);
                })
              }
            >
              Confirm analysis
            </Button>
            <Button onClick={() => setEstimate(null)}>Cancel</Button>
          </div>
        </div>
      )}
      <details>
        <summary className="cursor-pointer font-medium">
          Schedule, delivery and data
        </summary>
        <form
          key={JSON.stringify(page.clock) + page.thread}
          className="my-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const get = (key: string) => String(data.get(key));
            submit(
              () =>
                rpc.call("journal_clock", {
                  zone: get("zone"),
                  recap: get("recap"),
                  cutoff: get("cutoff"),
                  deliveryThread: get("thread"),
                }),
              "Schedule saved",
            );
          }}
        >
          <div className="flex flex-wrap gap-2">
            <label className="grid gap-1">
              Recap
              <input
                required
                className={field}
                name="recap"
                type="time"
                defaultValue={page.clock.recap}
              />
            </label>
            <label className="grid gap-1">
              New day
              <input
                required
                className={field}
                name="cutoff"
                type="time"
                defaultValue={page.clock.cutoff}
              />
            </label>
            <label className="grid min-w-0 flex-1 basis-40 gap-1">
              Time zone
              <input
                required
                className={field}
                name="zone"
                defaultValue={page.clock.zone}
              />
            </label>
          </div>
          <label className="grid gap-1">
            Delivery thread ID · Leave empty to hide the card
            <input name="thread" className={field} defaultValue={page.thread} />
          </label>
          <Button type="submit" disabled={busy}>
            Save schedule
          </Button>
        </form>
        {confirm ? (
          <div className="space-y-2">
            <p>
              Delete the local index, all assessments and recaps, clear
              exclusions and pause indexing? BB settings and credentials remain.
            </p>
            <Button
              disabled={busy}
              className="text-destructive"
              onClick={() => submit(() => rpc.call("journal_clear", "CLEAR"))}
            >
              Delete journal data
            </Button>
            <Button onClick={() => setConfirm(false)}>Cancel</Button>
          </div>
        ) : (
          <Button className="text-destructive" onClick={() => setConfirm(true)}>
            Clear data…
          </Button>
        )}
      </details>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
function Journal({ subPath }: { subPath: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState(false);
  const [kind, date] = subPath.split("/");
  const request = useRef(0);
  const navigation = useRef(navigate);
  navigation.current = navigate;
  const refresh = useCallback(() => {
    const id = ++request.current;
    rpc
      .call("journal_page", {
        weekly: kind === "week",
        threeDays: kind === "recent",
        ...(date ? { date } : {}),
      })
      .then(
        (next) => {
          if (id !== request.current) return;
          setPage(next);
          setError(false);
          if (!date && kind !== "recent") {
            const showActivity =
              !kind && !next.days.length && !next.enabled && !next.paused;
            navigation.current.toPluginPanel("journal", {
              subPath: showActivity ? "recent" : "day/" + next.report.date,
              replace: true,
            });
          }
        },
        () => {
          if (id === request.current) setError(true);
        },
      );
  }, [date, kind, rpc]);
  useEffect(refresh, [refresh]);
  useRealtime("journal-changed", refresh);
  const read =
    page &&
    !page.report.weekly &&
    !page.report.threeDays &&
    kind === "day" &&
    page.report.date === date &&
    page.days.includes(date);
  useEffect(() => {
    if (read)
      void rpc.call("journal_read", { day: date }).catch(() => setError(true));
  }, [rpc, date, read]);
  function go(date: string, weekly = false, threeDays = false) {
    navigate.toPluginPanel("journal", {
      subPath: (weekly ? "week/" : threeDays ? "recent/" : "day/") + date,
    });
  }
  if (error)
    return (
      <div className="p-4">
        Unable to read this report.{" "}
        <Button onClick={() => navigate.toPluginPanel("journal")}>
          Open journal
        </Button>
      </div>
    );
  if (!page) return <p className="p-4 text-sm">Loading journal…</p>;
  return (
    <div className="h-full overflow-y-auto p-3 text-sm text-foreground md:p-5">
      <main className="mx-auto w-full max-w-3xl space-y-4 pb-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-semibold tracking-tight text-lg">Work Journal</h1>
          <details className="group w-full" open={page.paused || undefined}>
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
              {page.paused
                ? "Indexing paused"
                : page.running
                  ? "Analyzing…"
                  : page.error
                    ? "Analysis pending"
                    : page.enabled
                      ? "Analysis enabled"
                      : "Local only"}{" "}
              · Journal settings
            </summary>
            <div className="mt-2">
              <Settings
                key={String(page.paused)}
                page={page}
                refresh={refresh}
              />
            </div>
          </details>
        </div>
        {page.days.length > 0 && (
          <div className="flex flex-wrap gap-1 text-xs">
            Unread{" "}
            {page.days.slice(0, 7).map((d) => (
              <Button key={d} onClick={() => go(d)}>
                {dateLabel(d)}
              </Button>
            ))}
          </div>
        )}
        {!page.paused && (
          <Report
            key={page.report.date + page.report.weekly + page.report.threeDays}
            page={page}
            go={go}
            open={(id, messageSeq) => navigate.toThread(id, { messageSeq })}
          />
        )}
      </main>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "journal",
    path: "journal",
    title: "Work Journal",
    icon: "BookOpen",
    component: Journal,
    experimental_useBadge: useBadge,
  });
  app.slots.experimental_threadHeaderRow?.({ id: "recap", component: Card });
});
