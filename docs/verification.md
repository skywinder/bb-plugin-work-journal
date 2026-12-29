# Implementation and verification

The [approved plan](BB-activity-plan.md) defines the six acceptance stages. The [preview](BB-work-journal-preview.html) is a fictional storyboard.

## Test boundaries

Run `npm test` to exercise the SDK harness, temporary SQLite databases, synthetic events, temporary CLI executables, a loopback HTTP server and a simulated DOM. The tests do not require an account or invoke a hosted model. Run `npm run typecheck`, `bb plugin types --check` and `npm run build` to check compatibility with the installed BB release.

| Stage | Automated evidence |
| --- | --- |
| 1. Counting | [Goal tests](../tests/goals.test.ts) reproduce 2, 3, 1, 4, 2, 1 and 3 appearances. The nine weekly goals have seven Completed, one In progress and one Blocked. The same nine split into six Planned, one Unplanned and two Unknown. Tests cover shared threads, cross-project contributions, reopening and removal of Now. |
| 2. Index | [Index tests](../tests/index.test.ts) use the SDK's temporary SQLite storage. They verify incremental reads, retry after a read failure, reopening the database, edits, deletion, hidden threads, nested progress and the three-archive cascade with and without direct attribution. |
| 3. Connections | [Analysis tests](../tests/analysis.test.ts) inspect actual subprocess input and HTTP request content for all nine provider and mode combinations. They exercise exclusion changes, delegated and retried work, unavailable inputs, invalid references, quoted planning evidence, interrupted turns and failure without fallback. |
| 4. Reports | [Journal tests](../tests/journal.test.ts) cover cross-project identity, automation in a personal thread, week-local status, late results, stale links, the seven-day limit, explicit older analysis, and model-free browsing. |
| 5. BB integration | [App tests](../tests/app.test.tsx) mount the panel, badge hook and selected thread header in BB's frontend harness. [Server tests](../tests/server.test.ts) exercise scheduling, consent, RPC, CLI, cleanup and SDK imports. Clock tests cover 22:00, 23:30, 01:15, exactly 04:00, the Sunday boundary, daylight saving transitions, catch-up and prospective zone changes. |
| 6. Installation | The initial path install used BB 0.52.0 with SDK 0.6.255. The current build targets BB 0.52.1 with SDK 0.6.343. Checks covered the manifest, bundles, loaded skill, CLI, local-only index, selected thread setting, plugin reload and a successful scheduler tick. See [setup and removal](../README.md). |

## Regression checks

- The three-day test in [server.test.ts](../tests/server.test.ts) crosses a Sunday boundary, checks mixed origins and dated message references, and reads the panel twice. It checks that the second read preserves the inbox and neither read calls the timeline or message SDK. [app.test.tsx](../tests/app.test.tsx) covers the local landing page, search, filters, message navigation and unread state.

- [Privacy tests](../tests/privacy.test.ts) follow a delegated request across issuance, the reporting day boundary and a retry, with unrelated intervening work in the sender thread. The tests check all three input modes and the loss of a sender. They also move a source into an excluded project before and after index refresh and verify that both direct and derived summaries stay out of prompts.
- [Journal tests](../tests/journal.test.ts) cover mixed automation and personal origins, multiple parent goals, alerts after a successful delegate step, late progress without a final reply, final-only coverage and a supplement whose newer evidence disappears. [Frontend tests](../tests/app.test.tsx) cover the progress-only section and pending card.
- On BB 0.52.1, an unread evening recap was observed in the selected thread header and the navigation badge. The observation took place after the scheduled minute, with analysis disabled. No transcript text was needed to verify the card.

## Local smoke checks

- The 0.2.0 panel follows the [Plugin Guide](https://getbb.app/plugin-guide#surface-nav-panel). It uses the navigation panel for browsing, a thread header row for the selected conversation and BB navigation for individual messages. Controls use the host theme. Endpoint and secret configuration remain in BB settings.
- With analysis disabled, the installed panel returned three reporting days of nonempty activity and thread titles. The [activity](../screenshots/activity.png), [day](../screenshots/day.png) and [week](../screenshots/week.png) captures use fictional page responses in a separate BB tab. They show the installed UI with synthetic activity and simulated assessments. A width check at 320, 390 and 1280 CSS pixels found no horizontal overflow in the activity report.

- In the installed BB web client, Chrome displayed the journal at 1120, 390 and 320 CSS pixels. The report and expanded settings fit the available width. Switching to Week and selecting a chart day opened the expected dated route.
- A separate browser check supplied fictional journal RPC responses to the installed frontend. The page showed the nine-goal week and 16 appearances. Selecting Sunday opened its three tasks and expanding a task exposed the evidence controls. The fixture never entered the live database. Badge and card delivery used the SDK harness. No live transcript was modified and no new BB thread was needed.
- A separate synthetic one-question smoke test reached Codex CLI 0.180.0 and returned a validated Completed assessment. Claude Code 2.1.358 reported no active login and the real invocation failed. API checks used a local Chat Completions test server. No remote API account, paid endpoint or production message analysis was tested.
- Scheduled delivery at the actual evening minute, physical mobile clients, and live provider behavior on ambiguous conversations were not observed. These checks do not verify complete tool isolation or the factual accuracy of model summaries.

## Design and limits

### History and attribution

The server pages active and archived thread inventories separately. Per-thread sequence checkpoints cover request lineage, accepted inputs and turn events. On changed threads it rebuilds the visible message index from paged timelines to catch in-place edits. A failed read preserves the checkpoint and old rows and marks references unavailable until a successful refresh. Only fingerprints, references and metadata enter the message index. The initial index service finishes after its scan. The durable minute schedule picks up event changes and periodically reconciles the full inventory.

BB has no definitive historical final-reply flag. The reader takes the last visible top-level reply of a successfully completed turn. Intermediate rows and interrupted work remain distinct. A successful turn alone cannot yield Completed. The assessment must cite a permitted Result. The model may still misinterpret a result.

Origins are attributed per request. Independent automation requests use their original request ID through retries. A delegate follows sender relationships back to the most recent preceding request in each sender thread. This association is heuristic for concurrent goals. Grouped requests, missing senders and unidentified plugins can leave attribution unknown. Mixed turns can share an answer. Script-only automation, skipped runs and hidden threads may have no observable request. The journal shows Partial coverage and does not read other plugins' private databases.

Current archive timestamps and observed archive events establish a lower bound. An absent archive record means Unknown. The standard BB 0.52.0 archive event has no confirmed app actor. The direct count therefore stays absent on that source. The storage adapter accepts an explicit changed target with confirmed provenance for sources that supply one. Earlier archive and restore cycles may be missing.

### Reports and scheduling

The scheduler tests the saved reporting zone every minute, using original event times for day membership. On restart it reconciles due dates since setup. An overdue run two minutes or more past its wall time is marked Reconstructed. Earlier history without an issued report is reconstructed on read. There is one SQLite report key and one read flag per reporting date. A saved report keeps its original clock. Later assessments of earlier events appear in an analysis supplement. New activity beyond the issue boundary has its own section.

Each analysis unit is a request within a reporting day and, where applicable, one side of an issuance. The server resolves the original request for every part, including a result after issuance. It rechecks visible project membership and message fingerprints before submission. Cached context records the union of source thread, project and parent identifiers from the prompt, including previous candidates. Reuse requires a matching policy, current index entries and live BB membership. A stale source can conservatively invalidate several candidates. Only candidates from the same input policy enter model context. The model selects prior goals from a bounded candidate list or describes a new one. A validated match carries its goal ID forward. Otherwise a single goal uses the original request and a split uses the request plus normalized title and duplicate occurrence. An unmatched delegate can use a unique title within the same request. Ambiguous contributions are listed separately. Very old goals outside the candidate window, multiple simultaneous requests and reordered goal splits can lead to missed or incorrect matches. The weekly review derives its linked highlights and open work from saved assessments. Recurrence uses blocked goals on multiple dates or repeated flagged automation titles.

A connection failure stops that pass. Pending work and prior assessments remain available. Review settings and retry the relevant selection. Expired estimates and changed settings require a new preview. API keys live only in BB's secret setting. The selected thread, clock and exclusions are local configuration. Review the [third-party notices](../THIRD_PARTY_NOTICES.md) for licensing and design references.
