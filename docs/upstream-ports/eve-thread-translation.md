# eve conversations in T3's thread screens

Can T3's thread screens draw a conversation from eve, the cloud agent, without making the cloud
pretend to be a T3 server? Yes, mostly. All 11 recorded eve conversations draw through T3's real
read-only timeline (`ReadOnlyThreadTimeline`, the one the guest page and linked threads use), with
no change to any T3 file. What is left are display gaps, listed below.

The code is fork-only and lives in [`apps/web/src/eve/`](../../apps/web/src/eve). Its fixtures are
trimmed to the events the translator reads, except `two-turns`, which stays as recorded.

## What the translation reads

It reads eve's stream lines (what `GET /eve/v1/session/:id/stream` sends), not eve's client state.
The client state loses things the screens need:

- A stopped reply looks finished there. Only the stream says it was cut off (`interrupted: true`).
- A failed turn has no message there. The stream puts the error on the turn, where it can be drawn.
- The client state has no times on parts, so "Worked for 3s" could not be shown.
- The stream is eve's stored history: reconnecting or loading history returns the same lines.

## What each eve piece becomes

Patterns are copied from T3's provider adapters, or from eve's own client where T3 has none; the
source is named in each row.

| eve                                                                                                                                                                                                  | T3 item                                                                                                                                                                                           | Copied from                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `turn.started` … `turn.settled`                                                                                                                                                                      | one run: `completed`, `interrupted` (cancelled), `failed`, `waiting` while paused                                                                                                                 | the orchestrator's run statuses                                   |
| `delivery.consumed` text parts and `history`                                                                                                                                                         | `user_message` (`turn_start`; a second message in the same turn is a `steer`); imported `history` draws earlier user, assistant and tool rows before the prompt (`runId: null`)                   |                                                                   |
| `delivery.admitted.principal`                                                                                                                                                                        | when `viewerPrincipalId` is passed, messages from another user principal carry T3's `context.guest` sender attribution (`principalNames`)                                                         | `packages/client-runtime/src/userMessage.ts`                      |
| a subagent's task message (source channel `subagent`)                                                                                                                                                | `user_message` created by the agent, not the person                                                                                                                                               | `NATIVE_SUBAGENT_TURN_ORIGIN` in `RunExecutionService.ts`         |
| `content.completed`, `kind: text`                                                                                                                                                                    | `assistant_message`; the turn's `reply` is marked `final_answer`, anything else has no phase                                                                                                      | `ClaudeAdapterV2.ts`, ACP adapter                                 |
| `content.completed`, `kind: reasoning`                                                                                                                                                               | `reasoning`                                                                                                                                                                                       |                                                                   |
| `content.completed` `kind`                                                                                                                                                                           | sets the part's kind even when the first streamed record that announced it was lost                                                                                                               |                                                                   |
| `content.completed` with `interrupted: true`                                                                                                                                                         | the message's status is `interrupted`                                                                                                                                                             |                                                                   |
| `valueRef`, `inputRef`, `outputRef`                                                                                                                                                                  | resolved from `EveSession.resolvedValues` when supplied, otherwise `fallbackText` or `preview`                                                                                                    |                                                                   |
| `content.delta` (a part not finished yet)                                                                                                                                                            | the same item with `streaming: true` (kindless continuation chunks append only to already-open parts); dropped when its model run ends unfinished                                                 | eve's client (`dropRunPreviews`)                                  |
| `model.settled` `abandoned`                                                                                                                                                                          | that run's finished parts, calls and call approvals/questions are hidden, since a new run tries again; an `abandoned` call is hidden too                                                          | eve's client (`messages`)                                         |
| `context.started` / `context.settled` (`kind: compaction`)                                                                                                                                           | `compaction` item with status, `beforeTokenCount` (from `trigger.inputTokens`), and error summary on failure                                                                                      | `MessagesTimeline.logic.ts`                                       |
| `turn.started` with `follows: null` on a later turn                                                                                                                                                  | `freshContext: true` on the run and its first `user_message`                                                                                                                                      | `TimelineUserMessageRow.tsx`                                      |
| parts of kind `result` or `file` (and their streamed records)                                                                                                                                        | not drawn                                                                                                                                                                                         |                                                                   |
| `call.*` for `bash`                                                                                                                                                                                  | `command_execution` (command, stdout + stderr, exit code; a non-zero exit shows failed)                                                                                                           | `openCodeToolTurnItem`, `openCodeCommandFailed`                   |
| `call.*` for `write_file`                                                                                                                                                                            | `file_change` (path, new text)                                                                                                                                                                    | OpenCode `toolItems.ts`                                           |
| `call.*` with `kind: agent`                                                                                                                                                                          | `subagent` with the task, the result, and a link to the child session's own thread                                                                                                                |                                                                   |
| any other `call.*` (`read_file`, `list_files`, `open_file`, `save_file`, task tools, …)                                                                                                              | `dynamic_tool` with name, input and output                                                                                                                                                        | OpenCode `toolItems.ts`                                           |
| `add_task`, `update_task`, `list_tasks` that completed                                                                                                                                               | also one `todo_list` per turn with the latest list the tools returned, placed at the first change; a later turn's list supersedes it                                                              | Claude's TaskCreate/TaskUpdate/TaskList (`ClaudeAdapterV2.ts`)    |
| a call's title                                                                                                                                                                                       | `call.settled.label`, else `capability.label`, else the tool name made readable ("Save file")                                                                                                     | eve's own `callLabel` and `displayTitle`                          |
| `call.settled` `failed` (or an outcome a later eve adds)                                                                                                                                             | status `failed`; the output, or eve's error message (or the input error) when there is none                                                                                                       | eve's `callState`                                                 |
| `call.settled` `outputOf`                                                                                                                                                                            | the output of the call it points at, followed as far as it goes                                                                                                                                   | eve's `callOutputSource`                                          |
| `call.settled` `rejected`                                                                                                                                                                            | status `cancelled` and `toolNonExecutionKind: "declined"`                                                                                                                                         | `CodexAdapterV2.ts`                                               |
| `call.settled` `interrupted`                                                                                                                                                                         | status `interrupted` (reads as stopped)                                                                                                                                                           | eve's `callState`                                                 |
| a call still open when its turn ends                                                                                                                                                                 | status `interrupted`                                                                                                                                                                              |                                                                   |
| `call.*` with `kind: control` or `hidden: true` (`eve__task_wait`)                                                                                                                                   | left out, as eve's own `showsActivity` does                                                                                                                                                       | eve docs                                                          |
| `call.requested` with `owner.callId`                                                                                                                                                                 | sets `parentItemId` to the owning call's row                                                                                                                                                      |                                                                   |
| `interaction.opened`, `kind: approval`                                                                                                                                                               | `approval_request` (`file-change` for `write_file`/`save_file`, `file-read` for `read_file`, else `command`): waiting, `interrupted` if turn ends, `completed` if accepted, `cancelled` otherwise | the orchestrator's approval answer                                |
| `interaction.opened`, `kind: question` about a tool call                                                                                                                                             | `user_input_request` in place of the `ask_question` tool, with the answer (`interrupted` if turn ends unsettled)                                                                                  | the orchestrator; OpenCode's question fallbacks                   |
| a question relayed from a subagent, or about no call                                                                                                                                                 | its own `user_input_request` row, beside the subagent row                                                                                                                                         |                                                                   |
| `turn.settled` `cancelled` caused by the person's cancel delivery                                                                                                                                    | `run_interrupt_request` + `run_interrupt_result` "Stopped by user"                                                                                                                                | `runInterruptResult.ts`                                           |
| `turn.settled` `cancelled` for any other cause                                                                                                                                                       | `run_interrupt_result` "Stopped by the provider"                                                                                                                                                  | `makeInterruptResultTurnItem`'s default                           |
| `turn.settled` `failed`                                                                                                                                                                              | `error` item ("Provider error") with eve's message, or eve's code when it sent none                                                                                                               | `ProviderTurnStartService.ts` (`provider_error`), eve's `failure` |
| `session.ended` `failed`                                                                                                                                                                             | the turn it cancelled fails with the session's error instead of reading as a stop; with no such turn, an `error` item at the end                                                                  | eve's `failure(view, turnId)`                                     |
| `child.opened`                                                                                                                                                                                       | the subagent item's `childThreadId`                                                                                                                                                               |                                                                   |
| `model.started`                                                                                                                                                                                      | that turn's model name                                                                                                                                                                            |                                                                   |
| each fact's `scope.turnId`                                                                                                                                                                           | which turn the fact belongs to                                                                                                                                                                    |                                                                   |
| `session.started`, `delivery.settled`, `model.requested`/`retried`, `response.*`, `task.*`, `child.sent`, `usage.recorded`, `call.input`, `call.progress`, heartbeats, and any type a later eve adds | read but not drawn (see gaps)                                                                                                                                                                     |                                                                   |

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
4. **Sign-in and budget prompts are not drawn.** Interactions of kind `sign-in` and `budget` are
   read and skipped. T3's sign-in notice and link cards are the patterns to try once real samples
   are recorded.
5. **Background tasks and child deliveries are not drawn.** `task.started`/`task.ended` and
   `child.sent` are read and skipped; the subagent row shows the agent call's own state instead.
   Retry attempts (`model.retried`) are not drawn either.
6. **Messages eve never reads are not shown.** A message eve ignores (unread input when a stop or
   clear ends a turn) or refuses never gets a `delivery.consumed`, so the person's text does not
   appear. Smallest fix: draw an admitted delivery that settled `ignored` or `refused` as an
   unsent message, as T3 shows a guest message that was not sent.
7. **Live tool progress is not shown.** Streamed tool input (`call.input`) and early output
   (`call.progress`) are skipped, so a running tool appears at `call.requested`. Smallest fix: open
   the tool row at its first `call.input` and update output from `call.progress`.
8. **Cost and tokens** (`usage.recorded`) are not shown. T3 shows usage outside the timeline.
9. **Long teammate messages clamp at 4,000 characters in guest attribution.** T3's `GuestMessageAttribution` caps `guest.text` at 4,000 characters, which `resolveUserMessagePresentation` renders in place of `item.text`.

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
6. **Replace rows on reconnect.** A stream replayed from the start adds messages, tool calls and
   stop rows again under the same ids.
7. **Check more than text in the browser test.** It passes even if a reply were wrongly folded away
   or a failed tool lost its red state; the unit tests cover statuses and hidden text.
8. **Resolve `ValueReference.ref` payloads in the live caller.** `eveThreadProjection` accepts
   pre-resolved values via `resolvedValues` and falls back to `preview` when absent; the live hookup
   fetches referenced payloads through eve's client and passes them in.

## Verified against real cloud chats

Tested read-only against 396 stored cloud chats from `wrapper-chat`'s development database (both
as stored and with progress events stripped): all 396 decoded with zero unknown event types and
produced projections accepted by `OrchestrationV2ThreadProjection`, including 363 imported history
items, 2 real context compactions, 2 `save_file` file-change approvals, and 842 principal-attributed
user messages.

## Re-recording after an eve upgrade

The recorder lives with the fixtures outside this repo (`eve-fixtures/scripts/`, see its README).
Re-record, copy the files into `fixtures/`, trim them as the current ones are (wire files lose the
event types the translator skips and the recording metadata, except `two-turns`; client files keep
only the session id and message parts), and run the two test files. A failing "every fact is
known" test names the new eve facts to map; a failing decode names a field eve changed.
