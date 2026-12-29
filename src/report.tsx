import type { ButtonHTMLAttributes } from "react";
import { ActivityPanel } from "./activity-panel.tsx";
import type { Page } from "../server.ts";
import { add, monday } from "./dates.ts";
import type { View } from "./journal.ts";

export function Button({
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={
        "inline-flex max-w-full cursor-pointer items-center justify-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium hover:bg-state-hover aria-pressed:bg-foreground aria-pressed:text-background focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 " +
        className
      }
      {...props}
    />
  );
}
export const muted = "text-xs text-muted-foreground";
export const field =
  "min-w-0 rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground";
export function dateLabel(day: string, weekday = false) {
  return new Date(day + "T12:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(weekday ? { weekday: "long" } : {}),
  });
}
export const plural = (n: number, s: string) =>
  n +
  " " +
  (n === 1 ? s : s.endsWith("reply") ? s.slice(0, -1) + "ies" : s + "s");
type Task = View["group"]["tasks"][number];
type Props = {
  page: Page;
  go: (date: string, weekly?: boolean, threeDays?: boolean) => void;
  open: (thread: string, seq: number) => void;
};
function Evidence({
  task,
  open,
  names,
}: {
  task: Task;
  open: Props["open"];
  names: Page["projects"];
}) {
  return (
    <details id={"goal-" + task.id} className="border-t border-border py-2">
      <summary className="cursor-pointer list-inside text-sm">
        <span className="font-medium">{task.title}</span>
        <span className={muted}>
          {" "}
          · {task.status}
          {task.now && <strong> → Now · {task.now}</strong>}
          {task.plan === "Unplanned" ? " · Unplanned" : ""}
          {task.attention ? " · Needs attention" : ""}
        </span>
        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
          {task.summary}
        </span>
      </summary>
      <div className="mt-2 space-y-2 rounded-md bg-muted/50 p-3">
        <p className={muted}>
          {task.run ? "Background" : task.plan} ·{" "}
          {task.projects.map((p) => names[p] ?? p).join(" + ")} · Reported in BB
        </p>
        {task.evidence.map((e) => (
          <div
            className="flex flex-wrap items-center gap-2 text-xs"
            key={e.thread + e.seq}
          >
            {e.available ? (
              <>
                <Button onClick={() => open(e.thread, e.seq)}>
                  {e.kind} ↗
                </Button>
                {e.links.map((url) => (
                  <a
                    className="break-all underline underline-offset-2"
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                  >
                    {url}
                  </a>
                ))}
              </>
            ) : (
              <span className={muted}>{e.kind} · Unavailable</span>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
function Findings({
  group,
  recurring,
}: {
  group: View["group"];
  recurring: string[];
}) {
  function links(items: Task[]) {
    return items.length ? (
      items.slice(0, 5).map((t, i) => (
        <span key={t.id}>
          {i > 0 ? " · " : ""}
          <button
            type="button"
            className="cursor-pointer text-left underline decoration-dotted underline-offset-2"
            onClick={(ev) => {
              const el = ev.currentTarget
                .closest("article")
                ?.querySelector<HTMLDetailsElement>(
                  "#goal-" + CSS.escape(t.id),
                );
              if (el) {
                el.open = true;
                el.scrollIntoView({ block: "nearest" });
                el.querySelector("summary")?.focus();
              }
            }}
          >
            {t.run ? "Background · " : ""}
            {t.summary}
          </button>
        </span>
      ))
    ) : (
      <span className={muted}>None identified</span>
    );
  }
  return (
    <section className="space-y-2 rounded-lg border border-border p-3 text-sm">
      <h2 className="font-semibold">Weekly retrospective</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs leading-relaxed">
        <dt className={muted}>Highlights</dt>
        <dd>{links(group.tasks.filter((t) => t.status === "Completed"))}</dd>
        <dt className={muted}>Recurring issues</dt>
        <dd>
          {links(
            [...group.tasks, ...group.background].filter((t) =>
              recurring.includes(t.id),
            ),
          )}
        </dd>
        <dt className={muted}>Still open</dt>
        <dd>
          {links(
            group.tasks.filter(
              (t) => t.status === "Blocked" || t.status === "In progress",
            ),
          )}
        </dd>
      </dl>
      <details className="border-t border-border pt-2 text-xs">
        <summary className="cursor-pointer">
          Unplanned work · {group.planning.Unplanned} confirmed
        </summary>
        <p className="my-2">
          {links(group.tasks.filter((t) => t.plan === "Unplanned"))}
        </p>
        <p className={muted}>
          {group.planning.Planned} planned · {group.planning.Unknown} unknown
        </p>
      </details>
    </section>
  );
}
function Group({
  section,
  open,
  names,
  runs,
}: {
  section: View["group"];
  open: Props["open"];
  names: Page["projects"];
  runs?: number;
}) {
  const projects = [...new Set(section.tasks.map((t) => t.primary))];
  const evidence = (t: Task) => (
    <Evidence key={t.run ?? t.id} task={t} open={open} names={names} />
  );
  return (
    <>
      {projects.map((p) => {
        const tasks = section.tasks.filter((t) => t.primary === p);
        return (
          <section key={p}>
            <h3 className="mb-1 text-sm font-semibold">
              {names[p] ?? p}{" "}
              <span className={muted}> · {plural(tasks.length, "task")}</span>
            </h3>
            {tasks.map(evidence)}
          </section>
        );
      })}
      {section.unassigned?.length > 0 && (
        <section>
          <h3 className="font-semibold">Unmatched delegated work</h3>
          <p className={muted}>
            Excluded from task totals until linked to a goal.
          </p>
          {section.unassigned.map(evidence)}
        </section>
      )}
      {(runs != null || section.background.length > 0) && (
        <section>
          <h2 className="mb-2 font-semibold">
            Background{" "}
            <span className={muted}>
              {" "}
              · {plural(runs ?? section.background.length, "observed run")}
              {section.background.length > 0 &&
                " · " +
                  section.background.filter((t) => t.attention).length +
                  " flagged for attention"}
            </span>
          </h2>
          {section.background.map(evidence)}
        </section>
      )}
    </>
  );
}
export function Report({ page, go, open }: Props) {
  const v = page.report;
  const { stats: s, coverage: c, group: g, weekly, date } = v;
  const recent = v.threeDays;
  const range = weekly || recent;
  const days = Array.from({ length: recent ? 3 : 7 }, (_, i) =>
    add(recent ? v.from : monday(date), i),
  );
  const local = !g.tasks.length && !!page.activity;
  const chart = local ? page.activity!.chart : v.chart;
  const highest = Math.max(1, ...Object.values(chart));
  const hasOutcomes = !!(
    g.tasks.length ||
    g.background.length ||
    g.unassigned.length
  );
  const projectCount = new Set(
    page.activity?.conversations.map((t) => t.project),
  ).size;
  const score = Object.entries(g.statuses)
    .filter(([, n]) => n)
    .map(([label, n]) => n + " " + label.toLowerCase());
  const names = page.projects;
  return (
    <article className="space-y-5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Button
            aria-label="Previous period"
            onClick={() =>
              go(add(date, weekly ? -7 : recent ? -3 : -1), weekly, recent)
            }
          >
            ←
          </Button>
          <input
            type="date"
            min="1970-01-05"
            max="9998-12-31"
            className={field}
            value={date}
            aria-label="Reporting date"
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid)
                go(e.target.value, weekly, recent);
            }}
          />
          <Button
            aria-label="Next period"
            onClick={() =>
              go(add(date, weekly ? 7 : recent ? 3 : 1), weekly, recent)
            }
          >
            →
          </Button>
          <Button onClick={() => go(v.today)}>Today</Button>
        </div>
        <div role="group" aria-label="Time period" className="flex gap-1">
          <Button aria-pressed={!range} onClick={() => go(date)}>
            Day
          </Button>
          <Button
            aria-pressed={recent}
            onClick={() => go(v.today, false, true)}
          >
            Last 3 days
          </Button>
          <Button aria-pressed={weekly} onClick={() => go(date, true)}>
            Week
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-muted/30 p-4">
        <div className="min-w-0 flex-1 basis-60" aria-live="polite">
          <p className={muted}>
            {local && v.issued
              ? "Full reporting day"
              : v.kind + (v.issued ? " · " + v.clock.recap : "")}{" "}
            · {v.clock.zone}
          </p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">
            {range
              ? dateLabel(v.from) + " – " + dateLabel(v.to)
              : dateLabel(date, true)}
          </h1>
          <p className="mt-2 text-sm">
            {g.tasks.length
              ? [plural(g.tasks.length, "task"), ...score].join(" · ")
              : plural(projectCount, "project") +
                " · " +
                plural(c.threads, "active thread")}
          </p>
          <p className={"mt-1 " + muted}>
            {g.tasks.length
              ? plural(new Set(g.tasks.map((t) => t.primary)).size, "project") +
                (range ? " · " + g.appearances + " daily appearances" : "")
              : plural(c.requests + c.replies, "message") +
                " · " +
                plural(c.runs, "automation run")}
          </p>
        </div>
        <div className="min-w-0 w-full max-w-64">
          <p className="mb-1 text-xs font-semibold">
            {local ? "Active threads by day" : "Tasks by day"}
          </p>
          <div
            role="group"
            aria-label={local ? "Active threads by day" : "Tasks by day"}
            className={
              "grid w-full gap-1 " + (recent ? "grid-cols-3" : "grid-cols-7")
            }
          >
            {days.map((d, i) => {
              const count = chart[d] ?? 0;
              return (
                <button
                  type="button"
                  key={d}
                  aria-label={
                    dateLabel(d, true) +
                    ", " +
                    plural(count, local ? "active thread" : "task")
                  }
                  aria-pressed={!range && date === d}
                  onClick={() => go(d)}
                  className="flex cursor-pointer flex-col items-center gap-1 rounded-md py-1 text-xs tabular-nums hover:bg-state-hover aria-pressed:bg-muted"
                >
                  <b>{count}</b>
                  <span className="flex h-11 items-end">
                    <span
                      className={
                        "block w-4 rounded-sm bg-[#0d9488] " +
                        (range || date === d ? "" : "opacity-40")
                      }
                      style={{ height: Math.max(2, (44 * count) / highest) }}
                    />
                  </span>
                  <span className={muted}>
                    {
                      ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][
                        recent
                          ? (new Date(d + "T12:00Z").getUTCDay() + 6) % 7
                          : i
                      ]
                    }
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {recent && (
        <p className={muted}>
          Reporting days start at {v.clock.cutoff} in {v.clock.zone}. Choose a
          bar to open that day.
        </p>
      )}
      {!hasOutcomes && <ActivityPanel page={page} open={open} />}
      {!hasOutcomes && (
        <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
          {!c.threads && !c.progress
            ? "No indexed messages for this period. Try Last 3 days or another date."
            : page.enabled
              ? "Analysis pending. You can browse the local activity above."
              : "Task summaries are off. Choose a provider and review exclusions in Journal settings to analyze your work."}
        </p>
      )}
      {weekly && hasOutcomes && <Findings group={g} recurring={v.recurring} />}
      {hasOutcomes && (
        <>
          {" "}
          <div>
            <h2 className="font-semibold">Personal</h2>
            <p className={muted}>
              {g.tasks.length
                ? "Expand a task for evidence"
                : "No assessed personal tasks for this period."}
              {c.eligible > c.analyzed &&
                " · " + (c.eligible - c.analyzed) + " pending"}
            </p>
          </div>
          <Group section={g} open={open} names={names} runs={s.runs} />{" "}
        </>
      )}
      <section className="space-y-1 rounded-lg bg-muted/50 p-3 text-xs">
        <p>
          <strong>BB activity{v.issued ? " at " + v.clock.recap : ""}</strong> ·{" "}
          {plural(s.threads, "active thread")} ·{" "}
          {plural(s.requests + s.replies, "message")}
        </p>
        <p className={muted}>
          {plural(s.requests, "request")} · {plural(s.replies, "final reply")} ·{" "}
          {s.progress} progress updates counted separately
        </p>
        <p>
          <strong>Archived threads</strong> ·{" "}
          {s.archives.total === null
            ? "Unknown"
            : s.archives.total + " observed"}
          {s.archives.direct != null
            ? " · " + s.archives.direct + " directly in app"
            : ""}
        </p>
      </section>
      {v.hasSupplement && (
        <section className="space-y-3">
          <h2 className="font-semibold">Analysis supplement</h2>
          <p className={muted}>Earlier work assessed after the recap</p>
          <Group section={v.supplement} names={names} open={open} />
        </section>
      )}
      {v.hasAfter && (
        <section className="space-y-3">
          <h2 className="font-semibold">
            After recap · {plural(v.afterMessages, "message")}
            {v.afterProgress > 0 &&
              " · " + plural(v.afterProgress, "progress update")}
          </h2>
          <Group section={v.after} names={names} open={open} />
        </section>
      )}
      {hasOutcomes && <ActivityPanel page={page} open={open} />}
      <details className="space-y-2 border-t border-border pt-3 text-xs">
        <summary className="cursor-pointer">
          <b>Coverage</b> · Partial · {c.analyzed} of {c.eligible} eligible
          requests analyzed
        </summary>
        <progress
          className="w-full"
          max={Math.max(1, c.eligible)}
          value={c.analyzed}
          aria-label="Eligible requests analyzed"
        />
        <p>
          {c.eligible - c.analyzed} pending · {c.excluded} excluded ·{" "}
          {c.unknown} unknown origin
          {c.waiting > 0 &&
            " · " + c.waiting + " without a final reply in this period"}
        </p>
        <p>
          {c.indexed} visible threads indexed
          {c.earliest ? " since " + c.earliest : ""} · {c.failed} failed reads.
          Automated scripts and mixed turns can be missing. Final replies are
          inferred.
        </p>
        <p>
          Archive history may omit earlier restore cycles.{" "}
          {s.archives.direct == null ? "App attribution unavailable." : ""}
        </p>
      </details>
    </article>
  );
}
