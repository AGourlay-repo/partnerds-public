---
description: "Configure and operate the local Partnerds workspace, including durable partnership records, scoped chats, agreement PDFs, readable projections, and index recovery."
kind: "package-reference"
---
# @deepseek-ai/dsh-experimental-partnerds

## Summary

Partnerds gives the Web harness a local partnership workspace with multiple chats per partner, dashboard records, and reviewed agreement evidence. It stores canonical JSON and original PDFs in the user's `Documents/Partnerds` folder, while readable Markdown views make the folder easy to inspect. A derived SQLite index rebuilds from canonical files after loss or corruption. Choose the opt-in profile when partnership isolation and local ownership matter; the ordinary Web profile remains unchanged.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount Partnerds through the supplied profile patch, then use an absolute `dataDirectory` only for an isolated deployment or test.

### When to choose it

Choose Partnerds for a single-user partnership workspace whose Host owns durable records and original agreements. Keep the ordinary Web profile when the partnership dashboard, scoped chat folders, and agreement review workflow are unnecessary.

### Minimal configuration

The checked-in [`partnerds/cordis.patch.yml`](../../../partnerds/cordis.patch.yml) supplies the ordinary mount. An isolated override replaces that row's configuration:

```yaml
- id: partnerds
  config:
    dataDirectory: /private/tmp/partnerds-vault-test
```

| Field | Default | Meaning |
|---|---|---|
| `dataDirectory` | `<home>/Documents/Partnerds` | Absolute Host directory for canonical data and generated views. |
| `timeoutMs` | `120000` | Maximum model request duration in milliseconds. |
| `maxTokens` | `4096` | Maximum generated tokens per model request. |
| `maxContextCharacters` | `60000` | Maximum assembled model context before rejection. |
| `sparsePageCharacters` | `40` | Minimum local text characters for a readable rather than sparse page classification. |
| `documentMaxBytes` | `5242880` | Maximum decoded PDF upload bytes. |
| `documentMaxPages` | `200` | Maximum original page count for a new local reading. |
| `documentMaxCharacters` | `1000000` | Maximum page-text characters for a new local reading. |
| `documentTimeoutMs` | `30000` | Asynchronous local reading deadline in milliseconds, followed by awaited PDF.js cleanup. |
| `externalRefreshMs` | `3000` | Milliseconds between an open client's checks for changes another program made to `.partnerds/portfolio.json`; at least `500`. |
| `logoTimeoutMs` | `15000` | Deadline in milliseconds for one website logo lookup. |
| `logoPageMaxBytes` | `1048576` | Bytes of a website homepage or web app manifest read during a logo lookup; later bytes are ignored. |
| `logoImageMaxBytes` | `2097152` | Largest logo image downloaded or saved, in bytes. |
| `logoMaxCandidates` | `8` | Most images one logo lookup downloads; at most `20`. |
| `searchContextCharacters` | `240` | Characters from each side of a page break joined into one page-boundary passage of the agreement search index, and of neighbouring page text returned with each search passage; at least `20`. |
| `searchMaxPassages` | `10` | Most passages one agreement search returns; at most `50`. |
| `searchMaxQueryCharacters` | `200` | Longest accepted agreement search text in characters. |
| `summaryMaxTranscriptCharacters` | `200000` | Longest Partnerds Pal transcript, in characters, that a meeting summary reads. |
| `summaryMaxContextCharacters` | `240000` | Maximum assembled model context for a meeting summary, which includes its whole transcript. |
| `summaryContextLines` | `4` | Transcript lines shown before and after the line a suggested action item came from. |
| `summaryMaxTokens` | `16000` | Longest meeting summary answer in model output tokens; it holds every suggested task, so it is larger than `maxTokens`. |
| `extractionMaxTokens` | `16000` | Longest agreement extraction answer in model output tokens; it allows cited agreement facts and actions as well as the summary. |
| `extractionTimeoutMs` | `240000` | Longest agreement extraction request in milliseconds; longer than `timeoutMs` because long agreements can need more processing time. |
| `autoSummarize` | `false` | Whether Partnerds summarizes each new Partnerds Pal meeting by itself, sending its transcript to the summary model. |
| `summaryProvider` | none | Provider of the model meeting summaries use until a model is chosen for that job on the Models page; set with `summaryModel`, or neither for the default model. |
| `summaryModel` | none | Model meeting summaries use until a model is chosen for that job on the Models page; set with `summaryProvider`, or neither for the default model. |
| `pro` | `false` | Whether this installation unlocks subscription-only plugins; defaults to `false`. |
| `examplePortfolioOnly` | `false` | Whether this build ships with the fictional example portfolio only and refuses local real-portfolio reads and writes (`true` in `partnerds/cordis.patch.yml`). |
| `allowExternalLogoLookup` | `true` | Whether website logo lookups may make outbound HTTPS requests (`false` in `partnerds/cordis.patch.yml`). |
| `deviceSharingEnabled` | `true` | Whether Same Wi-Fi and Tailscale multi-device sharing are enabled (`false` in `partnerds/cordis.patch.yml`). |

The Plugins page lists Partnerds Pal and the planned plugins (`Partner Brief`, `Agreement Intelligence`, `Meeting Intelligence`, and `Email, calendar & CRM`) as subscription-only plugins. The Host's `plan` request reports `{ pro, subscriptionRequired, examplePortfolioOnly, allowExternalLogoLookup, deviceSharingEnabled }` from configuration without reading storage. Without an active subscription (`pro: false`), or when the Host cannot be asked, every plugin remains visible as subscription-required and locked.

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-experimental-partnerds) is the exhaustive source for accepted fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

In Settings → Other devices, Same Wi-Fi starts off each launch. On a trusted private network, turn it on from the Mac at its authenticated loopback address. Scan the single-use code within two minutes and verify the temporary HTTPS certificate’s SHA-256 fingerprint on the Mac before accepting it. If verification is unavailable, use Tailscale. Same Wi-Fi requires the macOS Wi-Fi interface, private IPv4 and a reachable peer on the same subnet. Quit or turn it off to disconnect all LAN devices. A new session gets a new certificate and port. The certificate lasts one day. Tailscale retains its separate reconnect preference. Setting `tailscaleMode` to `mock` simulates both choices without network discovery or sharing.

<details>
<summary>Implementation internals — click to expand</summary>

Partnerds stores partnership records in `.partnerds/portfolio.json`, chats in `.partnerds/chats/`, agreement metadata in `.partnerds/agreements/`, and original PDF bytes in readable partnership folders. It generates `Partnership.md`, chat Markdown, agreement extraction Markdown, and `Settings/dashboard.json`; external edits to those views are replaced and are not imported. Readable names include stable ID suffixes, so duplicate labels stay distinct and renames preserve identity.

The canonical portfolio is format version 3. Each partnership holds an optional public https website, an optional logo record naming the image format, the SHA-256 of the image bytes, and the https address they came from, an agreement term, deliverables, meetings, tasks that may link to a deliverable and a meeting, and an `extensions` record keyed by lowercase namespace for custom code. Startup rewrites a valid version 2 file once as version 3 after copying its exact bytes to `.partnerds/recovery/portfolio.v2-<timestamp>.json`. The model receives the version 2 partnership record fields, the meeting each task came from, and each meeting's date, title, notes, and source, newest first; websites, logos, terms, deliverables, deliverable links, and extensions are not sent. The prompt also states the Host's local date, so the model can tell held meetings from planned ones. A Partnerds Pal meeting's notes name its audio and transcript files, but questions do not send the transcript text. A version 3 partnership stored without `website` and `logo` parses with both null. `checkPartnerdsData` in [`src/data-check.ts`](src/data-check.ts) validates the canonical portfolio without writing and names the first failing file, record, and field; it reports a version 2 file as failing until Partnerds next opens the folder.

Portfolio shows Upcoming and Overdue. In Overdue, select the square to complete a task or the row text to open its partnership. In Portfolio reports and layout, a positive overdue count under Open tasks moves focus to Overdue.

Portfolio reports and layout shows four numbers from [`src/portfolio-metrics.ts`](src/portfolio-metrics.ts): partnerships that are not closed with the count added this month, meetings held this month against last month, unfinished tasks with the overdue count, and partnerships going quiet, meaning 30 days without a held meeting. Selecting Going quiet narrows the partnership list to those partners. Portfolio growth counts every partnership from the day it was added until it closes, and Pipeline beside it shows partnerships per stage; both follow the Show growth option. Internal working groups are left out of these numbers.

In an empty assistant field, Tab copies the displayed example question into an editable draft without sending it. Tab moves focus when the field contains text or shows no example question. Shift+Tab always moves focus backward.

The partner Overview begins with header figures: agreement value, days until renewal with the renewal date, next meeting, and overdue tasks; each figure appears only when it applies, so the renewal count needs a term end date of today or later and the overdue count appears only above zero. The timeline below them shows one lane per deliverable with its date span, completed share, and a milestone at the due date, plus one marker for each task linked to the deliverable whose due date falls inside the visible range, showing done, open, or overdue state. Tasks linked to no deliverable share an Other tasks lane after the deliverable lanes in every lane order; it has task markers and task rows but no bar, milestone, or Edit button, and its Add task adds a task without a deliverable. A lane's progress also counts its undated tasks, which have no marker. Selecting a lane expands one row per task with its state word, owner, and due date. The Term range includes every task's due date; when nothing is dated but a lane holds tasks, the chart shows the quarter around today. Below 601 pixels each lane name sits above a full-width track, and up to 768 pixels or on a touch screen every control is a 44-pixel target, as the [phone and tablet layout decision](../../../.agents/notes/implemented/feature/2026-10-16-partnerds-phone-and-tablet-layout.md) describes. A meetings row, a today line, a legend, and Term, Quarter, and Month zoom controls complete the chart. Coming up lists open tasks: overdue tasks and tasks due within the Coming up window (14 days by default), with later and undated open tasks in a disclosure, a completion control for each task, and the agreement evidence for tasks that have it. Recent meetings lists the latest held meetings (three by default), each opening to its notes and the tasks created from it. [`src/timeline.ts`](src/timeline.ts) derives ranges, lanes, task states, and meeting order from the stored records at read time and stores none of them. Each partnership saves its layout options in its dashboard view, and the defaults reproduce the layout without options. Customize view, a disclosure at the end of the Overview ([`src/client/LayoutControls.tsx`](src/client/LayoutControls.tsx)), sets the timeline's starting zoom, the Meetings row (hiding it keeps the renewal marker, and meetings alone no longer make a chart), whether completed deliverables are shown or collapsed, the Coming up window (7, 14, or 30 days) and owner (all, us, or partner), Recent meetings and their count (3 or 5), and the lane order (agreement order, due date, or behind schedule first), beside the summary, health, and Coming up toggles. Asking the assistant changes the same options, and a portfolio prompt cannot change partner-only options. Every change records a restore point; Undo last change returns to the previous one and Restore default resets every option. The Term, Quarter, and Month pills change the current view without saving. Collapsed completed deliverables group the lanes whose tasks are all done under one Completed lane toggle at the bottom; behind schedule first sorts lanes by overdue task count, then due date; due date puts undated lanes last. The header and timeline are always shown. `touchpointDays` keeps governing its own panel. Northline Outdoors, Harbour Supply, and Cedar Coffee carry fictional terms, deliverables, and tasks, and the first two also carry meetings; Fieldwork Co. has none of these and shows the empty timeline message.

Editing happens in dialogs on the Overview. Each lane has an Edit button that opens the deliverable editor for its title, dates, and colour, and Add deliverable in the timeline heading opens the same editor empty; selecting a lane name still toggles its task rows. Tasks are added and edited from a lane or from Coming up, and Add commitment opens the same task dialog. Task dialogs and meeting task rows use a compact Owner field. Browsers with customizable selects wrap long goal names in a scrollable list. Log meeting in the header records a date, title, notes, the deliverables discussed (as checkboxes), and new tasks in one save; any meeting marker in the timeline's Meetings row, including a future or older one, and the Next meeting figure open that meeting's editor for its date, title, notes, and deliverables discussed, as does the Edit button on an opened meeting in Recent meetings; tasks created from a meeting are edited as tasks. A meeting dated today counts as held: it appears in Recent meetings, and Next meeting shows only meetings after today. Deleting a deliverable asks for confirmation in its dialog and keeps its tasks, which become unassigned, and its meetings, which drop it from deliverables discussed; deleting a task removes only that task, and deleting a meeting keeps the tasks created from it, which stop linking to it, and removes its meeting copy. Each save validates against the stored-data limits, keeps the form open if the write fails, and regenerates the readable Markdown copies, including one file per meeting. In example mode, edits stay in memory. [`src/editing.ts`](src/editing.ts) holds the pure operations behind these dialogs, and they remove duplicate deliverable links from a meeting while keeping order.

A Partnerds Pal meeting whose notes name a transcript gets an AI summary and suggested action items from one model request, which [`src/meeting-transcript.ts`](src/meeting-transcript.ts) and [`src/meeting-summary.ts`](src/meeting-summary.ts) prepare: the Host reads that `.txt` file from the partner's `Meetings` folder, refusing other paths, symbolic links, and transcripts longer than `summaryMaxTranscriptCharacters`, and sends it once as untrusted evidence with the partnership record. Each request is logged as a Harness Session and keeps no in-memory history. The request lists the partnership's deliverable titles, and the answer holds the summary, up to three suggested new deliverables (an event, campaign, product, report, or proposal the call starts), and up to 60 action items, each with a title, an owner (us, partner, or unstated), a due date, the existing or suggested deliverable it works toward (matched by title, ignoring case), and the transcript line it came from. A suggested deliverable that repeats an existing title is dropped. [`src/meeting-summaries.ts`](src/meeting-summaries.ts) stores one record per meeting under `.partnerds/meetings/`. With `autoSummarize`, the Host summarizes, one at a time, every Pal meeting that has neither a summary in its notes nor a stored record, at startup and after each change another program makes to the portfolio, using `summaryProvider` and `summaryModel`; it puts the summary under an `AI summary` heading at the start of the notes through a locked write that cannot conflict with a save, and stores a failed attempt so it is not retried automatically. Editing such a meeting also offers Summarize transcript, which uses the model chosen in that partnership's dashboard chat, replaces the stored record only on success (a suggestion whose title matches one already added or dismissed keeps that decision), and places the summary in the notes field without saving. Saved summaries reach later questions as meeting notes. In a real partnership chat or dashboard question, **Attach meeting transcript** lets you explicitly include one Pal transcript with that message instead of agreement evidence. The Host resolves the meeting under the selected partnership, uses the same safe transcript reader, and logs the model request including the supplied transcript. The selector clears after a successful send; another message requires another selection. The app shows deliverables as goals, the partnership outcomes tasks work toward, and the partner owner as Their team; stored field names are unchanged. In Recent meetings, each meeting row shows its count of pending suggestions, and opening a Pal meeting with a transcript replaces its notes with [`MeetingInsights`](src/client/SuggestedActions.tsx): it reads the Host's `meetingInsights` request and, when the meeting has no summary yet, calls `summarizeMeetingNow`, which shares any run already in progress, puts the summary in the notes, and stores a failure for Try again. The summary shows as its opening sentence and Discussed, Decisions, and Follow-ups lists ([`summaryParts`](src/meeting-summary.ts)), followed by the count of waiting suggested goals and tasks and Assign tasks, which opens the [`AssignTasks`](src/client/AssignTasks.tsx) form. Summarize again (`summarizeMeetingNow` with `again`) reruns a finished summary, replaces the summary at the start of the notes, and keeps decisions already made on suggestions with matching titles. The form handles one goal at a time: a suggested goal (one per goal name the call gave tasks, too), a goal already on the partnership, or a new goal, with an editable name, start, and due date. Tasks matched to that goal start ticked; every other waiting task is listed below it unticked. Each task row has an editable name, an owner (Our team, with a note, when the call did not say), a due date, and Show in transcript. A ticked task with no date takes the goal's due date. Adding saves the goal (next unused colour) and the ticked tasks, linked to the meeting and added to its goals discussed, in one write ([`addMeetingGoalWithTasks`](src/editing.ts)), records the decisions through `resolveDeliverableSuggestion` or `resolveSuggestion`, and moves to the next goal. Skip this goal dismisses a suggested goal and keeps its tasks; Add the rest without a goal and Dismiss the rest handle every waiting task at once. The request gives the call's date and a five-week calendar from it, so a stated date or a day or week said relative to the call ("Friday", "midweek next week", the later of "Friday or Monday") becomes a date, and Partnerds drops any due date earlier than the call; a vague time stays undated. The summary prompt asks for every possible task the call mentions, agreed, offered, asked for, suggested, or only raised as an idea, including small ones, ones that fit no goal, steps offered for when the partnership goes ahead, and fallback plans, and tells the model never to judge which ones matter, because the user decides what is relevant; each step appears once, with mentions of the same step merged, up to 60, written from the user's side (we or our for the user's organization, the partner's name for the partner, never you or my); it names the partner as Their team and lists the tasks the meeting already has, which it must not repeat even reworded, and which also count as covering a Follow-ups point, and Partnerds adds any Follow-ups point that no returned or existing task covers as a task of its own (covered means sharing three step words, or half of either side's, with filler words and the partner's name left out; owner from a `You:` or `Them:` prefix, or from a point that starts with the partner's name or they for Their team, or with we, you, or I for Our team), so no agreed step is lost. It asks for a goal on every task, an existing one when it fits and otherwise one of the new goals it returns; a goal name that matches neither is kept on the task as `goalTitle`, and a task whose suggested goal was dismissed takes that goal's title. Show in transcript loads from the Host's `actionItemContext` request the transcript lines around the line that best shares words with the task's quote (up to `summaryContextLines` either side, the quoted line marked) and offers Open full transcript (`openMeetingTranscript`). A suggested task whose title matches a task already linked to that meeting, or a suggested goal whose title matches an existing goal, is no longer offered or counted, so work added by hand or kept through Summarize again does not come back. The [meeting history decision](../../../.agents/notes/implemented/feature/2026-11-13-partnerds-assistant-meeting-history.md) owns the design.

Partnerds regenerates readable Markdown copies under `Partnerships/<Partner>--<suffix>/` at startup and whenever the stored revision changes (every save raises it, as does another program's change to `portfolio.json`); canonical data stays in `.partnerds/portfolio.json`, and external edits to the copies are replaced at the next revision change or restart. `Partnership.md` lists the summary, stage, attention, the agreement term (start, end, and value, or Not recorded), one section per deliverable with its dates and linked tasks as `- [x]` or `- [ ]` lines with owner and due date, tasks without a deliverable, and the meetings newest first, each linking to its file. Each meeting is also written to `Meetings/<date> <title>--<suffix>.md` with its deliverables discussed, notes, and the tasks created from it. Partnerds owns only files in `Meetings/` whose names end with `--` and twelve lowercase hexadecimal characters before `.md`; it deletes those whose meeting was removed or renamed and never touches other files there, so later Partnerds Pal transcriptions can use their own names. Agreement-derived facts carry an `(agreement page N)` reference when evidence exists. While it reads, the dialog shows the Partnerds mark drawing its two networks into the shield; it stays still under reduced motion.

New agreement extractions return a short set of grouped goals and tasks alongside cited agreement facts, signing date, and optional opportunities. The review shows facts first and lets users select or edit proposed tasks before creating records. Optional opportunities stay in the report. A task whose party cannot be matched requires an explicit team selection, and relative timing stays readable on the task while its calendar date stays unset. Proposal IDs derive from the stored agreement. Applying the same goal or task twice leaves the existing record in place, and selecting a term changes only the stated parts. Older reports and pasted context keep their assignment form and retain their existing term fallback rules. Partnership chat receives the summary, value, and extracted items without deliverable links. [The compact agreement review decision](../../../.agents/notes/implemented/feature/2026-12-08-partnerds-compact-agreement-review.md) describes the selection and evidence rules.

The Add Partnership dialog ([`src/client/AddPartnership.tsx`](src/client/AddPartnership.tsx)) asks for the partner's name, then offers three starts: upload an agreement PDF, paste another AI tool's answer, or start blank. The paste start shows a prompt, with the name inserted, to copy into that tool; it asks for four headings: summary, agreement term, deliverables, and tasks. Partnerds reads an uploaded PDF, or extracts items from the pasted text, through draft methods that write no Partnerds data and keep no in-memory history; their model request is logged as a Harness session like any extraction. A loading view lists the reading stages, then a review shows the suggested records and offers Coming up, summary, and health as dashboard options. The Host retains the latest draft preflight in memory for up to five minutes so extraction and prompt retry can reuse the same page text. The review always offers Back and Start blank. The review confirmation saves the partnership, then stores the original PDF as a reviewed agreement; `attachReviewedAgreement` validates the extraction against locally read pages before storing anything. Pasted context proposes items without source references. Cancelling at any step saves nothing. A new partnership's sections setting adds one "Set up when the partnership was added" restore point when it differs from the default. A failed read opens a problem step with Try again, Start blank, and Back. Example mode offers only Start blank, because example partners cannot store files.

Another program, such as Partnerds Pal, may write `.partnerds/portfolio.json` while Partnerds is open. It holds `portfolio.json.lock`, rereads the file, raises `revision` by one, and replaces the file by rename. An open client calls the Host's `portfolioRevision` every `externalRefreshMs`; the interval is Host configuration that the Host's `refreshInterval` reports without reading storage, so polling continues through storage failures, and example mode is never refreshed from disk. When the stored revision is newer than the last one the Host projected, the Host rebuilds the partner folders, `Partnership.md`, meeting copies, and index rows once under the lock before it answers, and the client then reloads the portfolio. A portfolio read returns the revision and partners of the one document it projected. The top line shows "Updated from another app" until the next save or reload. An open edit dialog keeps its draft, and saving applies the edit to the latest record. A save made from an older revision still fails with "Portfolio changed. Reload before saving again.", and the next check recovers. No check runs while a save is in flight. A failed check shows its error until the next successful check. While `portfolio.json.lock` is held, saves wait about two seconds and then fail, and startup waits the same time and then reports an error. A failed startup is retried on the next request, so Partnerds recovers once the lock is released or, for an orphaned lock left by a program that stopped, removed. A check waits only when it finds a newer stored revision to project.

Startup validates canonical JSON, checks the SQLite schema and integrity, and reconciles `.partnerds/index.db` from canonical files. A missing index rebuilds automatically. A corrupt index moves to `.partnerds/recovery/` before rebuilding, while malformed canonical data stops startup without replacing the source. Atomic replacement, revision checks, contained paths, symlink rejection, and owner-only permissions protect managed writes.

The index also holds agreement page text for local keyword search ([`src/agreement-search.ts`](src/agreement-search.ts)). Each agreement with local page text, or with a report saved before local text was retained, contributes one passage per non-empty page and one passage joining the end and start of each pair of consecutive non-empty pages, each stored with its partnership ID, agreement ID and name, original page numbers, original-PDF SHA-256, and reader version. Each agreement reconciliation rewrites only agreements whose text, name, version, or passage count changed and deletes the rows of removed agreements, so no stale or duplicate passage remains. An index whose full-text rows disagree with its passages, or that has another schema version, moves to `.partnerds/recovery/` with its write-ahead log files and rebuilds. The index uses SQLite FTS5 with English word stemming and accent folding; no text leaves the Host, and the model's context is unchanged. The Host's `searchAgreements(partner, query)` request reconciles the agreement rows first, then returns up to `searchMaxPassages` ranked passages from that stored partnership's agreements only; it rejects other partnership IDs and search text longer than `searchMaxQueryCharacters`. Only the letter and digit words of the search text reach FTS5, each quoted, so typed query syntax has no effect. Each hit names the agreement ID and name, the first and last original page, an excerpt of at most 64 words, and up to `searchContextCharacters` from the end of the previous page and the start of the next page. A page-boundary passage is returned only when neither of its pages matches alone, so one clause is cited once. When no passage holds every word, passages holding any word are returned and the result is marked `any`. No screen uses this request yet. The [agreement keyword search decision](../../../.agents/notes/implemented/feature/2026-10-16-partnerds-agreement-keyword-search.md) owns the design.

PDFs cross the Remote interface as base64, are decoded before persistence, and are re-encoded only for download or extraction. Agreement metadata keeps extracted pages, citations, quotations, processing state, review state, and the Harness Session ID separate from original bytes and manual commitments. The sidebar lists partner names and initials under My partners and Examples. Clicking a name opens that partner's dashboard; the adjacent chat control reveals its conversations. My Portfolio opens the real portfolio dashboard, and the Examples heading opens the example dashboard. Example records and conversations remain in memory. In the prompt box, Enter sends and Shift+Enter inserts a newline; input-method composition, repeated keydown events, and busy requests do not send another prompt. The sidebar exposes the serving Host's folder opener only when the Host supports it.

In workspace Chat, **Start my day** lists overdue commitments across the current workspace. Select a task to open its partner. Opening the briefing preserves the draft and sends no model request.

Each partner-dashboard question creates a separate saved chat and displays only the latest answer. Continue in chat opens its dedicated history; New chat opens an empty chat without inference. Reloading the dashboard does not load old answers. Existing conversations remain available in the sidebar. Portfolio-level prompts retain their existing history behavior.

Archive removes a conversation from the active sidebar list; Archived chats offers Restore. Readable transcripts follow the state in each partnership's `Chats` or `Archived chats` folder; Restore moves the transcript back. Canonical messages remain in place, and Harness Session logs remain separate. Reconciliation repairs transcript locations from canonical archive status. Restore is required before continuing an archived chat. Archive does not erase private data or cancel an already running model request.

Folder information and the desktop folder action remain available when canonical loading fails, so users can inspect the configured folder without replacing unreadable records. Invalid directory configuration rejects both operations; native opener failures remain visible.

Successful local PDF reading saves page-number-ordered text and reading outcomes in the agreement's `localText` record before any model request. The record identifies the original bytes by SHA-256, the PDF.js release plus Partnerds extractor revision, and the sparse-page threshold. Failed or cancelled model attempts retain that text, and retries reuse it only when those values match. Agreement records without `localText` remain readable and acquire it on their next local processing attempt; ready facts and their review state remain unchanged.

Local reading classifies each original page as readable, sparse, suspected scanned, or failed. Blank covers and short signature pages retain their positions without failing the document. Image-only and failed pages retain empty text entries, and other pages remain available for fact extraction. Page reading results show uncertain coverage beside the original, and the model receives those outcomes with the page text. No readable text means no model request. The [local PDF reading decision](../../../.agents/notes/implemented/feature/2026-10-02-partnerds-local-pdf-reading.md) owns the heuristic limits.

Upload size, local page count, local text length, and local processing time have independent limits; none uses the model-context budget. Exceeding a reading limit rejects the whole reading rather than saving a silently truncated result. Password-protected PDFs require a separately uploaded unlocked original. A model-budget rejection retains successfully saved local text for a retry. The [document limits decision](../../../.agents/notes/implemented/feature/2026-10-02-partnerds-document-limits.md) owns admission and timeout semantics.

| Source | Responsibility |
|---|---|
| [`src/vault-storage.ts`](src/vault-storage.ts) | Canonical portfolio, projections, index reconciliation, paths, and permissions. |
| [`src/meeting-summary.ts`](src/meeting-summary.ts) | Summary prompt, reading the model's summary and action items, the transcript file name in Pal meeting notes, and placing a summary in the notes. |
| [`src/meeting-transcript.ts`](src/meeting-transcript.ts) | Reads a Pal meeting's transcript from the partner's Meetings folder. |
| [`src/meeting-summaries.ts`](src/meeting-summaries.ts) | Stored summary records and the status of each suggested action item. |
| [`src/client/SuggestedActions.tsx`](src/client/SuggestedActions.tsx) | A meeting's summary panel and its Assign tasks form, which saves each goal group as it is added. |
| [`src/client/AssignTasks.tsx`](src/client/AssignTasks.tsx) | Assign tasks form shared by meeting and agreement reviews: pick a goal, tick its tasks, add them together. |
| [`src/client/SuggestionFields.tsx`](src/client/SuggestionFields.tsx) | Task name, owner, and Show in transcript fields for suggested tasks. |
| [`src/client/DateField.tsx`](src/client/DateField.tsx) | Optional date field that reads No date when empty and can be cleared. |
| [`src/readable-copies.ts`](src/readable-copies.ts) | Markdown for `Partnership.md` and each meeting file, and the meeting file names. |
| [`src/conversation-store.ts`](src/conversation-store.ts) | Partner-scoped canonical chats and readable chat projections. |
| [`src/attachments.ts`](src/attachments.ts) | Original PDFs and canonical agreement metadata. |
| [`src/agreement-search.ts`](src/agreement-search.ts) | Agreement page passages, their full-text index, and reconciliation with canonical agreements. |
| [`src/pdf-text.ts`](src/pdf-text.ts) | Local PDF text and original-page reading outcomes. |
| [`src/assistant.ts`](src/assistant.ts) | Scoped model requests and Harness Session attribution. |
| [`src/model-task.ts`](src/model-task.ts) | Names of the jobs Partnerds sends to a model. |
| [`src/model-jobs.ts`](src/model-jobs.ts) | The `partnerds-model-jobs` settings section: the model chosen for each job. |
| [`src/client/JobModels.tsx`](src/client/JobModels.tsx) | Models page card that chooses the model for each job. |
| [`src/data-check.ts`](src/data-check.ts) | Read-only validation of the canonical portfolio. |
| [`src/client/Sidebar.tsx`](src/client/Sidebar.tsx) | Partnership navigation and Host-folder action. |
| [`src/timeline.ts`](src/timeline.ts) | Read-time timeline ranges, lanes, task states, Coming up grouping, and meeting selection. |
| [`src/client/PartnerTimeline.tsx`](src/client/PartnerTimeline.tsx) | Deliverable lanes, task markers, meetings row, today line, legend, and zoom. |
| [`src/client/PartnerActivity.tsx`](src/client/PartnerActivity.tsx) | Header figures, Coming up, and Recent meetings. |
| [`src/editing.ts`](src/editing.ts) | Pure operations to add, edit, and delete deliverables, tasks, and meetings. |
| [`src/client/EditDialogs.tsx`](src/client/EditDialogs.tsx) | Deliverable and task dialogs, with validation and delete confirmation. |
| [`src/client/LayoutControls.tsx`](src/client/LayoutControls.tsx) | Customize view disclosure: partner layout options, Undo last change, and Restore default. |
| [`src/client/MeetingDialog.tsx`](src/client/MeetingDialog.tsx) | Log meeting and edit meeting dialog. |
| [`src/agreement-proposal.ts`](src/agreement-proposal.ts) | Proposal of term, deliverables, tasks, and summary from one processed agreement. |
| [`src/client/AgreementReview.tsx`](src/client/AgreementReview.tsx) | Agreement tab review: ticked term and summary, and goals and tasks assigned with Assign tasks. |
| [`src/client/AddPartnership.tsx`](src/client/AddPartnership.tsx) | Guided Add Partnership dialog: three starts, reading stages, review, and problem step. |
| [`src/client/format.ts`](src/client/format.ts) | Locale-aware calendar-date text that does not shift with the viewer's time zone. |
| [`src/logo-finder.ts`](src/logo-finder.ts) | Website logo lookup over address-checked connections and PNG redrawing. |
| [`src/logo-files.ts`](src/logo-files.ts) | Saved `Logo.png` per partnership, read back only while it matches its record. |

In Edit partnership, choose a local image or drop one PNG, JPEG, WebP, GIF, or SVG onto the logo section. The preview stays local until Save changes. Cancel discards the selection.

Logo lookup is Host-side and uses no model or logo service. `findLogos(website)` reads the header logos and icons a website publishes in its homepage and web app manifest, downloads them through `publicHttpNetwork` from `dsh-web-fetch-http` (public addresses only, pinned connections, https redirects that repeat the address check), and redraws each with `sharp` as a PNG of at most 256 pixels per side, so SVG scripts and image metadata are discarded. `saveLogo` writes the chosen image as `Logo.png` in the partnership folder and returns the logo record for the client's next portfolio write; `logoImage` returns the file only while it matches the record's SHA-256. The design is in the [partner logo lookup Agent Note](../../../.agents/notes/proposed/feature/2026-10-13-partner-logo-lookup.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Partnerds launch guide](../../../partnerds/README.md) — run the opt-in profile and isolated development setup.
- [Partnerds vault storage decision](../../../.agents/notes/implemented/architecture/2026-09-22-partnerds-vault-storage.md) — storage authorities and recovery rationale.
- [Partnerds local portfolio decision](../../../.agents/notes/implemented/architecture/2026-09-11-partnerds-local-portfolio-preview.md) — workspace and model isolation rationale.
- [Configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-experimental-partnerds) — generated configuration reference.

-----

<a id="model-experience"></a>
## Model Experience

### Partnership chat

#### What the model sees

The fixed Partnerds persona, the selected portfolio or one partnership record, the selected chat's completed turns, the current dashboard configuration, and that partnership's agreement evidence. The prompt offers the configured default and models advertised by registered providers, and Host validation rejects unavailable routes. Agreement text is labelled as untrusted evidence. No other partnership chat enters the request, and the agent receives no executable tools. Completed turns retain timestamps, provider and model attribution, their model job, and their Harness Session ID; fictional examples stay in memory. Every request names its job from [`MODEL_TASKS`](src/model-task.ts): `agreement-reading` (stored or draft agreement PDFs), `context-import` (pasted text from another AI tool), `question` (chat answers), `dashboard-suggestion` (dashboard design proposals), or `meeting-summary` (Pal transcript summaries). The job prefixes the Harness Session ID (`partnerds-<task>-<uuid>`), and a chat turn stores it as `task` and in its transcript's metadata line; chat turns stored before job names have none. The job is not sent to the model; the [model job names decision](../../../.agents/notes/implemented/feature/2026-11-20-partnerds-model-job-names.md) owns it. A request that names no model uses the model chosen for its job in the `partnerds-model-jobs` settings section, which the Models page card **Model for each Partnerds job** edits; a job without a choice, and every job when no settings service is mounted, uses the default model, and `summaryProvider` with `summaryModel` is the composition value for `meeting-summary`. A model picked in a chat, or passed to a summary request, still wins. A chosen model the catalog no longer lists fails the request before it is sent, naming the Models page; the [model per job decision](../../../.agents/notes/implemented/feature/2026-11-29-partnerds-model-per-job.md) owns it.

#### Token effect

The selected records with their meeting notes, agreement pages, and up to eight completed chat turns contribute input tokens. `maxContextCharacters` rejects oversized assembled context before a request. The configured `maxTokens` limits output. Model-visible context is also retained in Harness Session logs under `DSH_HOME`.

#### KV Cache effect

Each question creates a fresh Harness Session, so Partnerds does not reuse a prior chat Session's KV cache. Repeated persona and partnership prefixes may still receive provider-managed prefix caching when the selected route supports it.

### Agreement extraction

#### What the model sees

The fixed extraction instruction, the selected partnership, the PDF's extracted page text with original page numbers and reading outcomes, and no tools. The model must return source quotations and page numbers for the value, term dates, deliverables, and items, which the Host validates before persistence.

#### Token effect

Extracted PDF page text and the partnership record contribute input tokens once per processing attempt. Confirmation of an existing ready report makes no model request.

#### KV Cache effect

Each processing attempt creates a fresh Harness Session. No cache continuity is promised between extraction attempts or between extraction and partnership chat requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

Partnerds targets a local, single-user workspace. A version 2 portfolio upgrades once to version 3 with its original copied to `.partnerds/recovery/`; other portfolio versions are refused.

- No cloud synchronization, multi-user editing, generated-view import, or Obsidian integration.
- No automatic encryption, OCR, or amendment reconciliation.
- Page classifications cannot prove complete reading: PDF.js may recover malformed content without an error, and image-only detection does not recognize text. Local deadlines do not preempt synchronous PDF.js computation. Documents that exceed the model budget retain local text but cannot complete fact extraction without a larger budget; bounded extraction batches are not available.
- Logo lookup finds header logos only when the site names them as logos; `.ico` favicons, websites behind bot protection, and websites reachable only through a proxy yield no candidates.
- Portfolio prompts without a partnership chat retain history only for the mounted Host process; canonical multi-chat persistence belongs to partnership chats.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
