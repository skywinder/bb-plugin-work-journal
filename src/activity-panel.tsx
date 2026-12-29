import { useState } from "react";
import type { Page } from "../server.ts";
import { wall } from "./dates.ts";

const origins = ["All", "Personal", "Background", "Unknown"] as const;
const tint = ["#0d9488", "#6366f1", "#d97706", "#0ea5e9", "#c24174"];
export function ActivityPanel({
  page,
  open,
}: {
  page: Page;
  open: (thread: string, seq: number) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<(typeof origins)[number]>("All");
  const [all, showAll] = useState(false);
  const v = page.report;
  const rows = page.activity?.conversations ?? [];
  if (!rows.length) return null;
  const byProject = new Map<string, typeof rows>();
  const query = search.toLowerCase().trim();
  for (const thread of rows) {
    const project = page.projects[thread.project] ?? thread.project;
    if (!(project + " " + thread.title).toLowerCase().includes(query)) continue;
    const entries = thread.entries.filter(
      (e) => filter === "All" || filter === e.origin,
    );
    if (!entries.length) continue;
    if (!byProject.has(thread.project)) byProject.set(thread.project, []);
    byProject.get(thread.project)!.push({ ...thread, entries });
  }
  const groups = [...byProject]
    .map(([id, threads]) => {
      const items = threads.flatMap((t) => t.entries);
      const requests = items.filter((e) => e.request != null).length;
      const replies = items.reduce((sum, e) => sum + e.replies, 0);
      return { id, threads, requests, replies, count: requests + replies };
    })
    .sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...groups.map((g) => g.count));
  return (
    <section className="space-y-3" aria-label="Activity by project">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Activity by project</h2>
          <p className="text-xs text-muted-foreground">
            {v.issued
              ? "Full reporting day, including late work"
              : "Local history"}{" "}
            · Latest threads first within each project
          </p>
        </div>
        <input
          type="search"
          aria-label="Find a project or thread"
          placeholder="Project or thread"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 max-w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
        />
      </div>
      <div
        className="flex flex-wrap gap-1"
        role="group"
        aria-label="Filter activity"
      >
        {origins.map((o) => (
          <button
            key={o}
            type="button"
            onClick={() => setFilter(o)}
            aria-pressed={filter === o}
            className="cursor-pointer rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-state-hover aria-pressed:bg-muted aria-pressed:font-semibold aria-pressed:text-foreground"
          >
            {o}
          </button>
        ))}
      </div>
      {filter === "Unknown" && (
        <p className="text-xs text-muted-foreground">
          BB could not establish who started these requests.
        </p>
      )}
      {!groups.length && (
        <p className="py-4 text-sm text-muted-foreground">
          No matching threads. Try another filter or search.
        </p>
      )}
      <div className="divide-y divide-border rounded-xl border border-border">
        {groups
          .slice(0, all ? undefined : 6)
          .map(({ id, threads, requests, replies, count }, i) => (
            <details key={id} className="group px-3 py-3">
              <summary className="flex cursor-pointer list-none items-center gap-3">
                <span
                  className="h-8 w-1 shrink-0 rounded-full"
                  style={{ backgroundColor: tint[i % tint.length] }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {page.projects[id] ?? id}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {threads[0].title}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs tabular-nums">
                  <span className="block font-medium">
                    {threads.length}{" "}
                    {threads.length === 1 ? "thread" : "threads"} · {count}{" "}
                    {count === 1 ? "message" : "messages"}
                  </span>
                  <span className="mt-2 block h-1 rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: (100 * count) / max + "%",
                        backgroundColor: tint[i % tint.length],
                      }}
                    />
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="text-muted-foreground group-open:rotate-180"
                >
                  ⌄
                </span>
              </summary>
              <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2">
                <p className="text-xs text-muted-foreground">
                  {requests} requests · {replies} final replies
                </p>
                {threads.map((t) => (
                  <details
                    key={t.id}
                    className="mt-2 border-t border-border pt-2"
                  >
                    <summary className="cursor-pointer text-sm">
                      <span className="font-medium">{t.title}</span>{" "}
                      <span className="text-xs text-muted-foreground">
                        · {wall(t.entries[0].at, v.clock.zone).time}
                      </span>
                    </summary>
                    {t.entries.map((e) => {
                      const stamp = wall(e.at, v.clock.zone);
                      return (
                        <div
                          key={
                            e.day + ":" + (e.request ?? e.result ?? e.progress)
                          }
                          className="mt-2 flex flex-wrap items-center gap-2 text-xs"
                        >
                          <span className="mr-auto text-muted-foreground">
                            {stamp.date.slice(5)} · {stamp.time} · {e.origin}
                            {e.delegated ? " · Delegated" : ""}
                          </span>
                          {t.unavailable
                            ? "Unavailable"
                            : (
                                [
                                  ["Request", e.request],
                                  ["Result", e.result],
                                  [
                                    "Progress",
                                    e.result ? undefined : e.progress,
                                  ],
                                ] as const
                              ).map(
                                ([label, seq]) =>
                                  seq != null && (
                                    <button
                                      key={label}
                                      type="button"
                                      className="cursor-pointer rounded-md border border-border bg-background px-2 py-1 hover:bg-state-hover"
                                      onClick={() => open(t.id, seq)}
                                    >
                                      {label} ↗
                                    </button>
                                  ),
                              )}
                        </div>
                      );
                    })}
                  </details>
                ))}
              </div>
            </details>
          ))}
      </div>
      {groups.length > 6 && (
        <button
          type="button"
          className="cursor-pointer text-xs font-semibold underline"
          onClick={() => showAll(!all)}
        >
          {all
            ? "Show fewer projects"
            : "Show all " + groups.length + " projects"}
        </button>
      )}
    </section>
  );
}
