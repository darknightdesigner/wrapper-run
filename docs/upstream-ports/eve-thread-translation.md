# eve conversations in T3's thread screens

Can T3's thread screens draw a conversation from eve, the cloud agent, without making the cloud
pretend to be a T3 server? Yes, mostly. All 13 recorded eve conversations draw through T3's real
read-only timeline (`ReadOnlyThreadTimeline`, the one the guest page and linked threads use), with
no change to any T3 file. What is left are display gaps, listed below.

The code is fork-only and lives in [`apps/web/src/eve/`](../../apps/web/src/eve):

| File                                 | What it does                                                                                                                                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eveStream.ts`                       | The shape of eve's stream lines we read, mirroring eve 1.7's own declared types.                                                                                                                                                                          |
| `eveThreadProjection.ts`             | Turns one eve session into the thread shape T3's screens draw (`OrchestrationV2ThreadProjection`). Pure functions.                                                                                                                                        |
| `eveTurnItemSource.ts`               | Lets an opened row read its details from the translated thread itself.                                                                                                                                                                                    |
| `fixtures/`                          | The 13 recorded conversations (eve 1.7.0, made-up content). `*.wire.json` holds the same data as recorded (the repo formatter re-wrapped it); `*.client.json` keeps only eve's client's final state, which the tests compare against.                     |
| `eveThreadProjection.test.ts`        | Every fixture translates, nothing eve sent is unknown, T3's own schema accepts the result, and it shows every text and tool eve's own client shows. Plus precise checks per scenario, and one stop-during-approval case built from eve's declared shapes. |
| `EveThreadTimeline.browser.test.tsx` | Draws each fixture through the real timeline, opens its work, and checks the words a person reads.                                                                                                                                                        |

## What the translation reads

It reads eve's stream lines (what `GET /eve/v1/session/:id/stream` sends), not eve's client state.
The client state loses things the screens need:

- A stopped reply looks finished there. Only the stream says it was cut off (`interrupted: true`).
- A failed turn has no message there. The stream puts the error on the turn, where it can be drawn.
- The client state has no times on parts, so "Worked for 3s" could not be shown.
- The stream is eve's stored history: reconnecting or loading history returns the same lines.

No `eve` package was added. `eveStream.ts` declares the fields we read the way eve's own types
declare them (`eve/dist/src/protocol/session-events`): what eve marks optional stays optional, and
eve's open sets (outcomes, kinds, phases) stay plain strings, so a value eve adds later falls to a
default branch as in eve's own selectors. A fact type we list must still decode in full, so a field
eve renames or removes fails the tests loudly; a new fact type is skipped and named by the "every
fact is known" test. A child session read through eve's client arrives as parsed events, which
`eveEventsAsStreamLines` turns back into lines.

## What each eve piece becomes

Patterns are copied from T3's provider adapters, or from eve's own client where T3 has none; the
source is named in each row.

| eve                                                                                                                                                                                                                               | T3 item                                                                                                                              | Copied from                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `turn.started` … `turn.settled`                                                                                                                                                                                                   | one run: `completed`, `interrupted` (cancelled), `failed`, `waiting` while paused                                                    | the orchestrator's run statuses                                   |
| `delivery.consumed` text parts                                                                                                                                                                                                    | `user_message` (`turn_start`; a second message in the same turn is a `steer`)                                                        |                                                                   |
| a subagent's task message (source channel `subagent`)                                                                                                                                                                             | `user_message` created by the agent, not the person                                                                                  | `NATIVE_SUBAGENT_TURN_ORIGIN` in `RunExecutionService.ts`         |
| `content.completed`, `kind: text`                                                                                                                                                                                                 | `assistant_message`; the turn's `reply` is marked `final_answer`, anything else has no phase                                         | `ClaudeAdapterV2.ts`, ACP adapter                                 |
| `content.completed`, `kind: reasoning`                                                                                                                                                                                            | `reasoning`                                                                                                                          |                                                                   |
| `content.completed` `kind`                                                                                                                                                                                                        | sets the part's kind even when the first streamed record that announced it was lost                                                  |                                                                   |
| `content.completed` with `interrupted: true`                                                                                                                                                                                      | the message's status is `interrupted`                                                                                                |                                                                   |
| `content.completed` with `valueRef` instead of `value`                                                                                                                                                                            | the text eve gives as `fallbackText` or the reference's preview                                                                      |                                                                   |
| `content.delta` (a part not finished yet)                                                                                                                                                                                         | the same item with `streaming: true`; dropped when its model run ends unfinished (or its turn ends, when the run is not known)       | eve's client (`dropRunPreviews`)                                  |
| `model.settled` `abandoned`                                                                                                                                                                                                       | that run's finished parts and calls are hidden, since a new run tries again; an `abandoned` call is hidden too                       | eve's client (`messages`)                                         |
| parts of kind `result` or `file` (and their streamed records)                                                                                                                                                                     | not drawn                                                                                                                            |                                                                   |
| `call.*` for `bash`                                                                                                                                                                                                               | `command_execution` (command, stdout + stderr, exit code; a non-zero exit shows failed)                                              | `openCodeToolTurnItem`, `openCodeCommandFailed`                   |
| `call.*` for `write_file`                                                                                                                                                                                                         | `file_change` (path, new text)                                                                                                       | OpenCode `toolItems.ts`                                           |
| `call.*` with `kind: agent`                                                                                                                                                                                                       | `subagent` with the task, the result, and a link to the child session's own thread                                                   |                                                                   |
| any other `call.*` (`read_file`, `list_files`, `open_file`, `save_file`, task tools, …)                                                                                                                                           | `dynamic_tool` with name, input and output                                                                                           | OpenCode `toolItems.ts`                                           |
| `add_task`, `update_task`, `list_tasks` that completed                                                                                                                                                                            | also one `todo_list` per turn with the latest list the tools returned, placed at the first change; a later turn's list supersedes it | Claude's TaskCreate/TaskUpdate/TaskList (`ClaudeAdapterV2.ts`)    |
| a call's title                                                                                                                                                                                                                    | `call.settled.label`, else `capability.label`, else the tool name made readable ("Save file")                                        | eve's own `callLabel` and `displayTitle`                          |
| `call.settled` `failed` (or an outcome a later eve adds)                                                                                                                                                                          | status `failed`; the output, or eve's error message (or the input error) when there is none                                          | eve's `callState`                                                 |
| `call.settled` `outputOf`                                                                                                                                                                                                         | the output of the call it points at, followed as far as it goes                                                                      | eve's `callOutputSource`                                          |
| `call.settled` `rejected`                                                                                                                                                                                                         | status `cancelled` and `toolNonExecutionKind: "declined"`                                                                            | `CodexAdapterV2.ts`                                               |
| `call.settled` `interrupted`                                                                                                                                                                                                      | status `interrupted` (reads as stopped)                                                                                              | eve's `callState`                                                 |
| a call still open when its turn ends                                                                                                                                                                                              | status `interrupted`                                                                                                                 |                                                                   |
| `call.*` with `kind: control` or `hidden: true` (`eve__task_wait`)                                                                                                                                                                | left out, as eve's own `showsActivity` does                                                                                          | eve docs                                                          |
| `interaction.opened`, `kind: approval`                                                                                                                                                                                            | `approval_request`: waiting, then `completed` if accepted, `cancelled` for any other ending                                          | the orchestrator's approval answer                                |
| `interaction.opened`, `kind: question` about a tool call                                                                                                                                                                          | `user_input_request` in place of the `ask_question` tool, with the answer                                                            | the orchestrator; OpenCode's question fallbacks                   |
| a question relayed from a subagent, or about no call                                                                                                                                                                              | its own `user_input_request` row, beside the subagent row                                                                            |                                                                   |
| `turn.settled` `cancelled` caused by the person's cancel delivery                                                                                                                                                                 | `run_interrupt_request` + `run_interrupt_result` "Stopped by user"                                                                   | `runInterruptResult.ts`                                           |
| `turn.settled` `cancelled` for any other cause                                                                                                                                                                                    | `run_interrupt_result` "Stopped by the provider"                                                                                     | `makeInterruptResultTurnItem`'s default                           |
| `turn.settled` `failed`                                                                                                                                                                                                           | `error` item ("Provider error") with eve's message, or eve's code when it sent none                                                  | `ProviderTurnStartService.ts` (`provider_error`), eve's `failure` |
| `session.ended` `failed`                                                                                                                                                                                                          | the turn it cancelled fails with the session's error instead of reading as a stop; with no such turn, an `error` item at the end     | eve's `failure(view, turnId)`                                     |
| `child.opened`                                                                                                                                                                                                                    | the subagent item's `childThreadId`                                                                                                  |                                                                   |
| `model.started`                                                                                                                                                                                                                   | that turn's model name                                                                                                               |                                                                   |
| each fact's `scope.turnId`                                                                                                                                                                                                        | which turn the fact belongs to                                                                                                       |                                                                   |
| `session.started`, `delivery.settled`, `model.requested`/`retried`, `context.started`/`settled`, `response.*`, `task.*`, `child.sent`, `usage.recorded`, `call.input`, `call.progress`, heartbeats, and any type a later eve adds | read but not drawn (see gaps)                                                                                                        |                                                                   |

## Gaps

### eve has it, the screens cannot draw it yet

1. **A declined approval looks almost like an approved one.** The declined tool's icon turns red
   and opening it shows "denied / not run", but the "Approve Save file?" row reads the same either
   way. T3 draws Codex's declined tools the same way; it only writes "Declined" for commands.
   Smallest fix: show the decision on T3's approval row (a T3 change, worth offering upstream).
2. **The subagent's own conversation cannot be opened.** It is translated into its own thread and
   the subagent row points at it, but `ReadOnlyThreadTimeline` passes `onOpenThread={ignore}` and
   takes no prop for it. Smallest fix: one T3 edit, an optional `onOpenThread` prop on
   `ReadOnlyThreadTimeline`, which the eve pane fills by showing the child thread.
3. **Saved files show as JSON, not as a file card.** `save_file` returns a file id and URL; T3 could
   show it as an attachment on the reply, but the page needs a URL it is allowed to open. The same
   holds for files the person attaches (`file` parts of a message) and eve's `file` and `result`
   reply parts, which are not drawn. Fix with the cloud's file links.
4. **Large values show only their preview.** eve sends a long reply or a big tool input or output
   by reference (`valueRef`, `inputRef`, `outputRef`). The translation shows eve's short preview.
   Smallest fix: resolve the reference through eve's client before translating.
5. **Imported history is not drawn.** A delivery can carry earlier conversation eve did not run
   (`delivery.consumed.history`). This matters for the transcript-copy plan. Smallest fix: draw its
   user and assistant text as messages and its tool parts as tool rows.
6. **Context changes are not drawn.** Compaction (`context.*`) shows nothing, and after a clear
   (`turn.started` with `follows: null` on a later turn) the earlier turns still draw as if the
   agent remembered them. Smallest fix: T3's `compaction` item and the run's `freshContext` flag.
7. **Calls inside calls draw flat.** A call owned by another call (`owner.callId`) is drawn at the
   top level. Smallest fix: set T3's `parentItemId` to the owning call's row.
8. **Sign-in and budget prompts are not drawn.** Interactions of kind `sign-in` and `budget` are
   read and skipped. T3's sign-in notice and link cards are the patterns to try once real samples
   are recorded.
9. **Background tasks and child deliveries are not drawn.** `task.started`/`task.ended` and
   `child.sent` are read and skipped; the subagent row shows the agent call's own state instead.
   Retry attempts (`model.retried`) are not drawn either.
10. **Messages eve never reads are not shown.** A message eve ignores (unread input when a stop or
    clear ends a turn) or refuses never gets a `delivery.consumed`, so the person's text does not
    appear. Smallest fix: draw an admitted delivery that settled `ignored` or `refused` as an
    unsent message, as T3 shows a guest message that was not sent.
11. **Live tool progress is not shown.** Streamed tool input (`call.input`) and early output
    (`call.progress`) are skipped, so a running tool appears at `call.requested`. Smallest fix: open
    the tool row at its first `call.input` and update output from `call.progress`.
12. **Cost and tokens** (`usage.recorded`) are not shown. T3 shows usage outside the timeline.
13. **Who sent a message** (`principal`) is dropped; every person's message reads as "You". This
    matters for multi-user. T3's guest messages (`linkedSender`, guest names) are the pattern.
14. **Single line breaks join.** The haiku's three lines show as one line, because T3's Markdown
    treats one line break as a space in every reply, for every provider.
15. **No eve icon.** The subagent avatar shows "EV" initials. Fix when the UI is wired.
16. **Not recorded yet:** `edit_file`, `web_fetch`, `web_search`, `glob`, `grep`, `propose_plan`, a
    stop while a tool runs or an approval waits, a retried model run, a session failure, sign-in, budget, and a
    free-standing question. Unknown tools draw as generic tool rows and the other endings follow
    eve's declared shapes, but none of them has a real sample yet. `propose_plan` would map to
    T3's `proposed_plan` once recorded.

### The screens expect it, eve does not provide it

1. **A project.** Every T3 thread belongs to one; the translation uses a fixed `eve` project.
   Decide this with the sidebar plan below.
2. **A title.** eve sessions have none; the translation takes it as input (the cloud's chat title).
3. **A question header and option descriptions.** T3 requires both; eve makes both optional
   (`request.title`, `option.description`). The translation uses eve's when sent and otherwise
   falls back as OpenCode's adapter does ("Question 1", and the option's label). The header only
   shows on the live answering panel, and the fallback is English only.
4. **A provider and model T3 knows.** Runs use a provider instance named `eve` and each turn's model
   from `model.started`. No such instance exists in T3's settings, so model pickers find nothing.
5. **Checkpoints, diffs, branches.** eve works in a cloud sandbox, so revert and diff controls have
   nothing to show. They are already off in the read-only timeline.
6. **Execution nodes, attempts, runtime requests, provider sessions, messages.** Left empty, as the
   guest page does. The read-only timeline does not need them. The full chat screen does: its
   approve and answer buttons read `runtimeRequests`. Add them when answering is wired.
7. **Times per item.** eve stamps lines, not parts, so a part gets the time of the line that
   started it. "Worked for" is accurate to a line.
8. **Ids that stay unique across sessions.** Run and row ids come from eve's turn, part and call
   ids, which repeat between a parent and its child session. That is fine for one thread at a
   time; prefix them with the session id once several eve threads share one client store.
9. **Translated failure wording.** When eve sends a failure without a message, its own client
   says "The turn failed."; the translation shows eve's code instead, because English copy in the
   web app must be translated.

## What a live hookup still needs (recommendations, not built)

1. **eve's client pointed at the cloud.** Use `Client` from `eve/client` with a base URL to Wrapper
   Cloud, open the session stream, and feed its events through `eveEventsAsStreamLines` and
   `decodeEveStreamLines` into `eveThreadProjection`. Decode each line on its own when live, so one
   line a newer eve changed costs that line, not the thread (the tests keep decoding strict, to
   fail loudly). Translating the whole session on every line is fine for now; long chats will want
   the incremental pattern the guest stream uses. Build `eveTurnItemSource` from each new
   projection, since it reads the projection it was given.
2. **Cross-origin permission on the cloud's eve channel** (`agent/channels/eve.ts`) for the web
   app's origin, the desktop app's origin and local dev.
3. **The person's sign-in token** (WorkOS) sent with every eve request, checked by the eve channel.
4. **T3's composer sending to eve.** The read-only timeline's `children` slot is where the composer
   goes, as on the guest page: send is `session.send({ message })`, answers are
   `send({ answers })`, stop is `cancel()`.
5. **A place in the sidebar.** Follow the linked-environment pattern: an "eve" group whose threads
   open in a pane like `LinkedThreadPane`, listed from the cloud's chat rows.

### What the final review flagged for the live hookup

An independent review approved the translator and listed these. None matters until a live stream
exists; each needs handling then.

1. **A stream replayed from the start duplicates rows.** Messages, tool calls and stop rows are
   added again under the same row ids. On reconnect the lines must replace what was there, not be
   appended.
2. **A streamed chunk with no kind is treated as reply text.** eve's own client ignores such a
   chunk. A view that joins in the middle of a thinking block would briefly show that thinking as
   reply text until the part finishes.
3. **An approval or question still open when its turn ends stays "waiting".** An open tool call in
   the same spot correctly becomes interrupted. The hand-built stop test only covers the case where
   eve closes the approval itself.
4. **An approval for a call from an abandoned model run still draws.** Only the call is hidden.
5. **A pending `save_file` approval is labelled "Command approval" with a terminal icon.**
6. **The browser test only checks that text is present,** after expanding all folded work. It would
   still pass if a reply were wrongly folded away or a failed tool lost its red state. The unit
   tests cover statuses and hidden text.

## Re-recording after an eve upgrade

The recorder lives with the fixtures outside this repo (`eve-fixtures/scripts/`, see its README).
Re-record, copy the `*.wire.json` files and the `final` part of each `*.client.json` into
`fixtures/`, and run the two test files. A failing "every fact is known" test names the new eve
facts to map; a failing decode names a field eve changed.

The browser test is one file with one case per conversation. T3 keeps browser tests rare because
they are slow; this one stays because it is the proof that the real screens can draw eve. It reads
eve's own words, and T3's wording only through T3's own label function, so a copy change upstream
does not break it.
