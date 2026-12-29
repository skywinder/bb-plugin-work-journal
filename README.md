# BB Work Journal

Work Journal gives you a daily recap and a Monday–Sunday review across BB projects. Open **Work Journal** in the BB navigation rail or **More**. Pick a date, switch between **Day** and **Week**, or select a day on the chart. Expand a goal to visit its **Request** and **Result** messages.

The local index works immediately. **Model analysis is off until you choose a connection, review project exclusions and confirm the import.** Reading a report never invokes a model.

## Install locally

Use BB 0.52.1 with the matching Plugin SDK 0.6.343, a recent Node.js and npm. The tested development environment used Node 26. The test harness needs the native development dependency `better-sqlite3`. BB supplies SQLite at runtime.

```sh
npm ci --include=dev
bb plugin types --check
npm run typecheck
npm test
npm run build
bb plugin install . --yes
```

A path installation uses this checkout. Keep it available. After changing the code, rebuild and run `bb plugin reload work-journal`. The package is private and the build output is ignored by Git.

## Set up your journal

1. Open **Schedule, delivery and data**. Check the IANA time zone and save it. The zone starts with the BB server's local zone. The default recap is **22:00** and the new day starts at **04:00**. Enter a delivery thread ID to show a compact card above that conversation. Leave it empty for page-only use.
2. Allow the local index to finish. It reads visible active and archived threads across projects through the BB SDK. **Coverage** shows the oldest observed activity, failed reads, exclusions, uncertain origins and analysis progress. Use **Refresh index** to retry a scan.
3. Open **Analysis settings**. Choose a connection and input mode. Select every project to exclude. Counts for excluded projects stay local. For an API connection, set its full chat completions URL, model and optional secret under **Model and credentials** in the plugin settings.
4. Choose **Review last 7 days**. Review the eligible and excluded request counts and the number of pending analysis units. Each unit can use a separate model call. A request with work on both sides of a recap or across dates can have multiple units. Large imports can consume significant quota.
5. Choose **Confirm analysis** to start and allow future processing. This covers the current reporting day and the previous six. For older work, select a day or week, choose **Analyze period**, review the dates and confirm. **Stop analysis** cancels the active job and disables automatic analysis.

To change providers or narrow permissions, stop analysis first, change the selection and confirm a fresh estimate. The current selection remains active until stopped or replaced. Changing the model, URL or key disables analysis. A failed connection leaves previous assessments visible with **Analysis pending**. Check CLI login, model, endpoint and quota, then review and confirm the affected period again. Work Journal never selects an alternative provider on failure.

### Connections

| Choice | Setup on the BB server | Considerations |
| --- | --- | --- |
| Codex CLI | Install and sign in to `codex`. Leave Model empty for the CLI default. | Uses an ephemeral, read-only session in a temporary directory with shell tools, apps, web search, subagents and memories disabled by flags. Read-only execution does not guarantee tool isolation. |
| Claude Code | Install and sign in to `claude`. Leave Model empty for the CLI default. | Uses print and safe modes, disables built-in tools and session persistence, and requests strict MCP configuration. Managed hooks and built-in capabilities can still apply. |
| OpenAI-compatible API | Use a URL such as `http://127.0.0.1:8080/v1/chat/completions` and the model name. Enter the key in BB's secret field. | Sends a text-only chat request. Uses HTTPS except on loopback. Redirects, URL credentials and query parameters are rejected. The endpoint must return a JSON string in `choices[0].message.content`. |

The CLIs must be on the BB server's PATH. They receive a limited environment for account discovery. Cloud services can receive and retain submitted text even when their CLI runs locally. Use a trusted endpoint. Do not put credentials in the URL, repository, CLI history or a chat.

### Input and retention

| Mode | Conversation material sent |
| --- | --- |
| Requests and final replies | Relevant visible requests and inferred final replies. This is the default. |
| Final replies only | Inferred final replies. The local Request link survives a late reply. Requests without a final reply in the period are listed separately from eligible calls. |
| Conversation with progress updates | Requests, final replies and visible assistant progress. |

Each mode can include short prior goal summaries produced with the same provider, input mode and exclusion list. Before reuse, Work Journal checks the source threads of a summary and any earlier summaries supplied to it against the local index and BB's live inventory. Older assessments without this source history remain readable and stay out of new prompts. The reader omits tool events, attachment bodies, file rows and system notifications. Permitted message text can contain pasted files, quotes or secrets. Only use a provider you trust with that text. The analysis limits excerpts to 24 messages, approximately 30,000 message characters per call, and up to 32 goal candidates. Changes to permissions cannot recall earlier transmissions.

BB stores the local index, message fingerprints, relationships, source links, observations, coverage, reports and read state in the plugin's SQLite database on the server. The journal stores summaries and links that can themselves be sensitive. It does not mirror full conversations. No external links are fetched automatically.

**Clear data… → Delete journal data** removes journal records, including exclusions, and pauses indexing. **Resume indexing** rebuilds local statistics. You must review exclusions and confirm again before model analysis. The schedule, thread ID and connection settings remain in BB. Remove credentials separately in plugin settings. Clear data before uninstalling if you want to remove retained history. Database deletion is logical and does not erase backups or provider records.

## Read a recap

- **Personal** groups goals across threads, using the originating project for totals and listing contributors in the evidence. A question can be Completed by a direct answer. Other states are In progress, Blocked and Explored. Outcomes are reported claims. Unmatched delegated work appears separately when the journal cannot identify which of several goals it supports.
- **Evening recap** preserves the wording, counts, time zone and statuses at issue. **Now** appears when a later assessment differs. **Analysis supplement** covers earlier work assessed after issue. **After recap** covers actual later activity until the cutoff. For example, Monday at 23:30 and Tuesday at 01:15 both belong to Monday. Tuesday begins at 04:00.
- **Week** counts each personal goal once and uses the last assessment within that week. The chart counts one appearance per active day, including late work. Follow retrospective findings to the supporting tasks. Planning defaults to Unknown. A planned or unexpected classification requires a model-supplied quote present in the cited input. Unplanned also requires explicit wording about an unexpected request, incident or change of plan. This conservative check recognizes English and Russian phrases. Ambiguous wording can remain Unknown.
- **Background** separates observed automation requests and their delegates. A successful delegate step alone does not clear a parent alert. **BB activity** counts visible requests and inferred final replies, with intermediate messages listed separately. Archive totals count distinct visible changed threads. App attribution appears only with confirmed source evidence.
- The badge counts unread recaps. The card opens the latest unread day. Viewing that day marks it read. The card stays outside the transcript and starts no turn. A missing thread or unsupported header slot leaves the page available.

### Commands and agent skill

```sh
bb work-journal day
bb work-journal day 2026-12-21
bb work-journal week 2026-12-27
bb work-journal week --json
```

The optional date selects a reporting day or the week containing it. The commands read the journal without marking it read. The included [work-journal skill](skills/work-journal/SKILL.md) supports requests such as “Summarize my work on December 21, 2026” or “Review the week containing December 27, 2026 and link the blockers.” Asking an agent for a recap shares the resulting report with that agent. Use the page for local viewing.

## Design and verification

- [Approved release plan and acceptance checks](docs/BB-activity-plan.md)
- [Interactive preview with fictional data](docs/BB-work-journal-preview.html)
- [Research and component comparison](docs/BB-work-journal-research.md)
- [Implementation, verification and known limits](docs/verification.md)
- [Third-party notices and source revisions](THIRD_PARTY_NOTICES.md)
