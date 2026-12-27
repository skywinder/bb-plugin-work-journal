# BB Work Journal

An independent, English-language BB plugin that turns activity across projects into a personal work journal. Each evening, users can see what they accomplished, what remains open and how their week is going.

[Try the interactive preview](./BB-work-journal-preview.html) · [See the sample week](./BB-work-journal-preview.html#week) · [Read the comparison of existing tools](./BB-work-journal-research.md)

## First release

**Work Journal** has a dedicated page in BB with **Day** and **Week** views, a new-recap indicator and a compact evening card above one selected conversation. **Open journal** takes the user to the saved day. The card sits outside the transcript and starts no agent turn.

The plugin groups work by goal across threads. A task can span several projects and days. One thread can contain several independent tasks. Every day retains the summary issued that evening. A week counts each goal once.

The interface, reports, examples and documentation are in English. Use a compact layout that follows the BB theme, with a selectable daily chart and expandable evidence. Let users configure the delivery thread, reporting time zone, schedule, project exclusions, model connection and analysis inputs.

### Defaults

| Setting | Initial behavior |
| --- | --- |
| Evening recap | **22:00** in the local time zone saved during setup. Both settings can be changed. |
| Reporting day | **04:00** through just before 04:00 the following day. The cutoff is configurable. |
| Late work | Show **After recap** separately while preserving the original recap. |
| Unplanned work | Require explicit evidence in the conversation. Leave ambiguous cases unclassified. |
| Activity statistics | Index all available BB history locally, including visible archived threads. Show gaps. |
| Initial AI analysis | Analyze the most recent **seven reporting days**. Analyze older dates only on request. |
| Model input | **Requests and final replies**. Offer two other modes and per-project exclusions. |
| Evidence | BB messages and links already present in the conversation. No additional connected accounts required. |

## Daily experience

The [preview](./BB-work-journal-preview.html) uses fictional data. Choose **Open journal**, select **Week** or a day on the chart, and expand a task for its supporting messages. Monday shows how a past recap displays later changes. The thread header is approximate. The preview has no connection to BB or any model.

> **Sunday, Dec 27** · 2 projects
>
> **Personal** · 3 tasks · 2 completed · 1 in progress
>
> | Project | Tasks | Progress |
> | --- | ---: | --- |
> | Storefront | 2 | Fixed checkout totals. Still investigating a timeout. |
> | Docs | 1 | Published the setup guide. |
>
> **Tasks by day** · Mon ▄ ▆ ▂ █ ▄ ▂ ▆ Sun
>
> **Background** · 4 automation runs · 1 needs attention<br>
> The nightly link check found two broken links.
>
> **BB activity** · 5 active threads · 18 messages<br>
> **Archived threads** · 3 total · 1 directly in the app

**Personal.** Include work initiated by the user. Fold delegated work into the original task, even across projects. A checkout fix and two child threads that test it count as one task.

**Background.** Show independent automation runs separately, including their delegated work. A scheduled link check remains a background run even when it shares a thread with personal work. Keep retries, system notifications and the journal's own analysis out of the task count.

**BB activity.** Count distinct active threads, messages and archive activity independently of the AI assessment. Exclude hidden service threads. Activity counts can include visible threads from projects excluded from AI analysis.

**Evidence.** Expand a task to open its **Request** and **Result** messages. Surface links to commits, pull requests and documents already in the discussion without fetching them. A reported result is only as reliable as the supporting message. If that message changes or disappears, keep the saved wording and mark stale links as unavailable.

### How the day closes

Use the event's original time in the configured reporting zone. Keep one issued recap, one new-recap indicator and one read state per reporting day. A later model response about earlier activity belongs in a separate supplement. Reserve **After recap** for work that actually happened after the recap.

| Local time | What appears |
| --- | --- |
| Monday 22:00 | Save Monday's recap and show the card. |
| Monday 23:30 | Add the new activity to Monday's **After recap**. |
| Tuesday 01:15 | Add this work to Monday as well. Keep the 22:00 counts intact. |
| Tuesday 04:00 | Start Tuesday's reporting day. |

### Task history

**Automatic status updates.** Reassess affected goals as conversations develop, including when new evidence reopens an earlier task. No manual confirmation or status editing is required. Show **Now** beside a saved status only while the latest status differs.

| Day viewed | Status saved that evening | What the user sees on Wednesday |
| --- | --- | --- |
| Monday | Completed | Completed |
| Tuesday | In progress | In progress → **Now · Completed** |
| Wednesday | Completed | Completed |

In this separate example, one bug fix passed its first checks, reopened on Tuesday and passed the new checks on Wednesday. It counts as one task in the weekly recap.

**Status labels.** Use **Completed** when the evidence supports the requested outcome, **In progress** when work continues, **Blocked** when a dependency prevents progress and **Explored** for open-ended investigation. A direct answer can complete a question. A finished agent turn or an archived thread alone cannot establish completion.

### Archive counts

**Archived threads** counts distinct visible threads moved into the archive during the period. Include visible children archived with their parent. Exclude hidden service threads, repeated events and requests that left an already archived thread unchanged.

**Directly archived in app** is a subset of the total. Count only the visible targets of confirmed archive actions in the BB app. For example, archiving a parent with two visible children and one hidden worker gives **3 total** and **1 directly in the app**. Never infer a personal action from a thread's archive date.

When attribution is unavailable, keep the total and omit the personal count. Use **Partial** for known gaps and reserve zero for periods with known coverage.

## Weekly review

The [weekly example](./BB-work-journal-preview.html#week) shows **16 daily appearances and nine distinct tasks**, with seven completed, one in progress and one blocked. A task contributes once per active day to the chart and once to the weekly total. Include late work using its reporting date. Keep each earlier week's status breakdown tied to the last supported state within that week.

**Weekly retrospective.** Put the main outcomes, recurring issues and unfinished work above the task list. Link each finding to its supporting work. Mark findings from independent automations as Background. Show **Week so far** while the week is underway.

**Unplanned work.** Flag a personal goal only when the conversation explicitly describes an unexpected request, an incident outside the plan or a change of plan. A goal first mentioned on Friday can still have been planned. If the evidence is missing, show **Unknown**. No weekly planning ritual is required.

The sample contains six planned tasks, one explicitly unexpected task and two with insufficient context. These are the same nine personal tasks. Unplanned work does not increase the total.

**Coverage.** Show indexed history, analysis progress and archive attribution separately. For example, **35 of 38 eligible requests analyzed** means three are pending. Two additional requests excluded by project settings fall outside that denominator. Deduplicate retries. When the extent of history is uncertain, show **Partial** and avoid implying complete coverage.

## Model connections

| Model connection | What the user needs | Tradeoff |
| --- | --- | --- |
| Codex CLI | Codex installed and signed in on the BB server | Uses existing access and quota. Read-only mode can still allow tools to read data. |
| Claude Code | Claude Code installed and signed in on the BB server | Uses existing access and quota. Supports one-off prompts with built-in tools disabled. |
| OpenAI-compatible API | An endpoint, model and credentials if required | Supports a local or hosted model through text-only requests. |

### Analysis settings

Use the same input settings for all three connections. **Requests and final replies** is the default. Cloud models receive the submitted text even when the CLI runs on the BB server.

| Input option | Material supplied to the model | Tradeoff |
| --- | --- | --- |
| Requests and final replies | Relevant requests, final replies and a short task summary | Preserves the user's goal and the reported result. |
| Final replies only | Final replies and a short task summary | Omits direct requests but can miss requirements. Replies may quote sensitive text. |
| Conversation with progress updates | Requests, final replies, progress messages and a short task summary | Helps with interrupted work and sends more text. |

Exclude tool logs, file contents and attachments from all three inputs. Text quoted in a message is part of that message and may contain sensitive information.

Apply project exclusions before assembling requests. Do not pull material from an excluded project through a child thread, cached summary, retry or historical import. Changing the setting cannot undo an earlier transmission.

When switching to a narrower input mode, rebuild context from permitted inputs. Do not reuse summaries derived from broader permissions.

## Approved architecture and implementation choices

**Independent plugin with selective reuse.** Own the task history, user interface and provider connections. Review relevant MIT-licensed components individually and record their revisions and applicable notices. The [comparison](./BB-work-journal-research.md#five-scenario-matrix) found no candidate covering all five scenarios. Candidates were evaluated through documentation and code review without installing or running them. The [initial estimates](./BB-work-journal-research.md#effort-and-maintenance) predate the expanded weekly view.

| Layer | Responsibility | What reaches the next layer |
| --- | --- | --- |
| BB history reader | Index visible threads, request origins, archive events and relationships. Resume by event sequence and track failed reads separately. | Dated IDs, counters and source coverage. |
| Input filter | Apply project exclusions and the selected analysis mode before processing text. Remove duplicate retries and the journal's own work. | Eligible message excerpts and references. |
| Task analysis | Use one selected model to identify goals, match existing tasks and reassess statuses. Check returned evidence IDs against the permitted set. | Task updates with links to the source requests and outcomes. |
| Journal storage | Keep stable goal IDs, project associations, dated observations, issued reports, current assessments and coverage separately. | One saved view per reporting date, plus current changes. |
| BB interface | Render the page, unread indicator and selected-thread card from saved data. | Opening a report requires no new model calls. |

For example, a Storefront request delegates documentation to a Docs thread. If both concern one release, link both to one goal. Identify the originating project as primary for totals and show Docs as a contributor. An independent scheduled link check in the same conversation stays in Background.

### Reporting conventions

- Use Monday through Sunday in the saved reporting zone. With the 04:00 cutoff, Sunday continues until Monday at 04:00. A change to the schedule or time zone applies prospectively. Preserve the dates and time zones of issued recaps.
- Count the current reporting day and the previous six for the initial AI pass. Label reports reconstructed from history separately from those actually issued in the evening.
- Count visible user messages and final assistant replies separately from intermediate progress, tool events and system messages. Keep the same counting rule across model input modes. Show incomplete attribution explicitly.
- Use the originating project for additive task totals and list other contributing projects alongside it. Do not merge unrelated goals merely because they share a project.

### Processing and storage

Keep the journal's SQLite database on the BB server. Store stable goal IDs, status observations, source references, coverage, issued reports and read state. Avoid copying entire conversations. Provide a clear-data action because BB can retain plugin data after removal.

Let users select the model connection and projects before the first AI pass. Show the number of eligible requests before a large import. Older dates open with local counts and an explicit option to analyze the selected period. Reading any saved report requires no model calls.

After import, process only changed eligible discussions and affected goals. Recheck references after edits. Never switch providers automatically. If analysis fails, retain the previous assessment and display **Analysis pending** alongside available local statistics.

### BB integration

Use the BB SDK for thread history, events, plugin storage, scheduling and navigation. Use the dedicated page for browsing, the header slot for the selected thread and the navigation badge for unread status. Open source messages by thread ID and message sequence. If the thread disappears or an experimental slot is unavailable, keep the journal page usable.

BB schedules use server time and combine missed runs into one catch-up. Reconcile missing reporting dates in the saved zone on restart. Label reconstructed dates, avoid duplicate cards and mark older gaps honestly.

### Candidate components and patterns

| Candidate | Useful pattern | Gap for Work Journal |
| --- | --- | --- |
| [Paper Trail 0.1.0](https://github.com/vanZeben/bb-paper-trail/blob/v0.1.0/docs/how-it-works.md) | Ties weekly claims to supporting evidence and records gaps in source coverage. | Its documented capture sources do not include BB conversation history. |
| [Agent Calendar 1.0.1](https://github.com/charpeni/bb-plugins/tree/main/plugins/agent-calendar) | [Indexes agent turns](https://github.com/charpeni/bb-plugins/blob/main/plugins/agent-calendar/server.ts#L373-L387) and revisits changed threads. | [Navigation opens the thread](https://github.com/charpeni/bb-plugins/blob/main/plugins/agent-calendar/app.tsx#L1107). A task journal would also need to link the specific request and outcome across threads. |
| [AgentJournal](https://github.com/DavidSi123456/AgentJournal/tree/af70c1cc44f0d65b7cbec1e808483ed80d2e4294) | Keeps report versions and flags stale or missing summaries. | Its local session history lacks BB archive attribution and automatic goal tracking across projects. |
| [DevRecap](https://github.com/jquinteiroo/devrecap/tree/7114db46081a71286f9eaaa3e5e983251ae82c25) | Groups related work across sessions and checks model output against supplied evidence. | Groups are scoped to a project and get fresh identifiers, which would break continuity. |

## Implementation and verification

1. **Validate the counting rules with fictional events.** Reproduce the sample's 16 daily appearances and nine weekly goals. Split unrelated requests in one thread. Merge contributions across projects. Reopen a goal and confirm the original report stays intact.
2. **Build the local index and report storage.** Verify incremental recovery after an edit, failed read and restart. Archiving a parent with two visible children and a hidden worker must produce three total archives and one direct action when the source is known. Without attribution, omit the direct count.
3. **Integrate the three model connections.** Test all nine provider and input-mode combinations with synthetic requests. Verify exclusions during import, retries, delegated work and settings changes. Test provider failure without falling back to another service.
4. **Generate the journal and weekly review.** Verify evidence links, unavailable sources, uncertain outcomes, independent automations, coverage and unplanned work. Test the seven-day limit, optional older analysis and zero model calls when browsing saved reports.
5. **Integrate the interface and schedule in BB.** Test Day and Week navigation, compact screens, the badge and the selected-thread card. Check 22:00, 23:30, 01:15 and exactly 04:00, including the Sunday boundary. Verify recovery from downtime and time-zone changes with no duplicate alerts.
6. **Package and document the plugin.** Include English setup instructions, usage guidance, data clearing and third-party notices. Verify the installed experience in a controlled BB project. Document any untested model connections or client limitations.

### Known limits to verify against the target installation

- Available history varies. One BB 0.52.0 installation had local activity records from November 21, 2026 and app archive records from December 25. Neither date proves full coverage elsewhere.
- BB's archive event includes children archived with their parent. It does not identify the actor. A current archive date cannot recover every archive and restore cycle.
- Historical turns lack a definitive final-reply flag. Cross-check the last top-level reply against the visible timeline. Keep ambiguous outcomes unconfirmed.
- A single thread can contain personal requests and automation runs. Use each request's origin. Some script runs or mixed requests may be unobservable. Mark uncertain coverage.
- CLI login, actual model availability and tool isolation still require controlled tests. The [research report](./BB-work-journal-research.md#models-privacy-and-cost) documents the constraints of each connection.
