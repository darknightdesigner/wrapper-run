# eve conversations in T3's thread screens

Can T3's thread screens draw a conversation from eve, the cloud agent, without making the cloud
pretend to be a T3 server? Yes, mostly. Every recorded eve conversation draws through T3's real
read-only timeline (`ReadOnlyThreadTimeline`, the same one the guest page and linked threads use),
with no change to any T3 file. What is left are small display gaps, listed below.

The code is fork-only and lives in [`apps/web/src/eve/`](../../apps/web/src/eve):

| File                                 | What it does                                                                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eveStream.ts`                       | The shape of eve's stream lines we read, written as a schema. A renamed field fails to decode; a fact type eve adds later is skipped.                                                                                                 |
| `eveThreadProjection.ts`             | Turns one eve session into the thread shape T3's screens draw (`OrchestrationV2ThreadProjection`). Pure functions.                                                                                                                    |
| `eveTurnItemSource.ts`               | Lets an opened row read its details from the translated thread itself.                                                                                                                                                                |
| `fixtures/`                          | The 13 recorded conversations (eve 1.7.0, made-up content). `*.wire.json` holds the same data as recorded (the repo formatter re-wrapped it); `*.client.json` keeps only eve's client's final state, which the tests compare against. |
| `eveThreadProjection.test.ts`        | Every fixture translates, nothing eve sent is unknown, T3's own schema accepts the result, and it shows every text and tool eve's own client shows. Plus a few precise checks per scenario.                                           |
| `EveThreadTimeline.browser.test.tsx` | Draws each fixture through the real timeline and checks what a person reads.                                                                                                                                                          |

## What the translation reads

It reads eve's stream lines (what `GET /eve/v1/session/:id/stream` sends), not eve's client state.
The client state loses things the screens need:

- A stopped reply looks finished there. Only the stream says it was cut off (`interrupted: true`).
- A failed turn has no message there. The stream puts the error on the turn, where it can be drawn.
- The client state has no times on parts, so "Worked for 3s" could not be shown.
- The stream is eve's stored history: reconnecting or loading history returns the same lines.

No `eve` package was added. The few shapes we read are declared in our own schema, so an eve
upgrade that changes them fails the tests instead of drawing something wrong. A child session read
through eve's client arrives as parsed events, which `eveEventsAsStreamLines` turns back into lines.

## What each eve piece becomes

Patterns are copied from T3's provider adapters; the source is named in each row.

| eve                                                                                                                                                                                    | T3 item                                                                                        | Copied from                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `turn.started` … `turn.settled`                                                                                                                                                        | one run: `completed`, `interrupted` (stopped), `failed`, `waiting` while paused                | the orchestrator's run statuses                 |
| `delivery.consumed` with text                                                                                                                                                          | `user_message` (`turn_start`; a second message in the same turn is a `steer`)                  |                                                 |
| `content.completed`, `kind: text`                                                                                                                                                      | `assistant_message`; the turn's `reply` is marked `final_answer`, narration has no phase       | `ClaudeAdapterV2.ts`, ACP adapter               |
| `content.completed`, `kind: reasoning`                                                                                                                                                 | `reasoning`                                                                                    |                                                 |
| `content.completed` with `interrupted: true`                                                                                                                                           | the message's status is `interrupted`                                                          |                                                 |
| `content.delta` (a part not finished yet)                                                                                                                                              | the same item with `streaming: true`; dropped if the turn ends first, as eve's client drops it |                                                 |
| `call.*` for `bash`                                                                                                                                                                    | `command_execution` (command, stdout + stderr, exit code; a non-zero exit shows failed)        | `openCodeToolTurnItem`, `openCodeCommandFailed` |
| `call.*` for `write_file`                                                                                                                                                              | `file_change` (path, new text)                                                                 | OpenCode `toolItems.ts`                         |
| `call.*` for `add_task`, `update_task`, `list_tasks`                                                                                                                                   | `todo_list` with the whole list the tool returned; older lists marked superseded               | `ClaudeAdapterV2.ts` (TodoWrite)                |
| `call.*` with `kind: agent`                                                                                                                                                            | `subagent` with the task, the result, and a link to the child session's own thread             |                                                 |
| any other `call.*` (`read_file`, `list_files`, `open_file`, `save_file`, …)                                                                                                            | `dynamic_tool` with name, input and output                                                     | OpenCode `toolItems.ts`                         |
| `call.settled` `failed`                                                                                                                                                                | the tool's status is `failed`; its message is the output                                       |                                                 |
| `call.settled` `rejected`                                                                                                                                                              | status `cancelled` and `toolNonExecutionKind: "declined"`                                      | `CodexAdapterV2.ts`                             |
| `call.*` with `kind: control` or `hidden: true` (`eve__task_wait`)                                                                                                                     | left out, as eve's own `showsActivity` does                                                    | eve docs                                        |
| `interaction.opened`, `kind: approval`                                                                                                                                                 | `approval_request`: waiting, then `completed` (approved) or `cancelled` (declined)             | the orchestrator's approval answer              |
| `interaction.opened`, `kind: question`                                                                                                                                                 | `user_input_request` in place of the `ask_question` tool, with the answer                      | the orchestrator; OpenCode's question fallbacks |
| `turn.settled` `cancelled` (after a cancel delivery)                                                                                                                                   | `run_interrupt_request` + `run_interrupt_result` "Stopped by user"                             | `runInterruptResult.ts`                         |
| `turn.settled` `failed`                                                                                                                                                                | `error` item with eve's code and message ("Provider error")                                    |                                                 |
| `child.opened`                                                                                                                                                                         | the subagent item's `childThreadId`                                                            |                                                 |
| `model.started`                                                                                                                                                                        | the thread's model name                                                                        |                                                 |
| `session.started`, `delivery.admitted`/`settled`, `model.requested`/`settled`, `response.*`, `task.started`, `child.sent`, `usage.recorded`, `call.input`, `call.progress`, heartbeats | read but not drawn (see gaps)                                                                  |                                                 |

Message part types (`text`, `reasoning`, `tool`) all come from the stream facts above; `file` and
`interaction` parts were never recorded and are not mapped.

## Gaps

### eve has it, the screens cannot draw it yet

1. **A declined approval looks almost like an approved one.** The declined tool's icon turns red
   and opening it shows "denied / not run", but the "Approve Save file?" row reads the same either
   way. T3 draws Codex's declined tools the same way; it only writes "Declined" for commands.
   Smallest fix: show the decision on T3's approval row (a T3 change, worth offering upstream).
2. **The subagent's own conversation cannot be opened.** It is translated into its own thread and
   the subagent row points at it, but the read-only timeline ignores "open thread". Smallest fix:
   when wiring, pass an open handler that shows the child thread, as `LinkedThreadPane` does.
3. **Tool names are raw.** Tools without an eve label show as "Save_file", "List_files". eve's
   labels ("Run echo hello-fixture") are kept as titles, but T3's command rows show the command.
   Smallest fix: have eve label every tool, or add eve's tools to T3's tool presentation names.
4. **Saved files show as JSON, not as a file card.** `save_file` returns a file id and URL; T3 could
   show it as an attachment on the reply, but the page needs a URL it is allowed to open. Fix later
   with the cloud's file links.
5. **Live tool progress is not shown.** Streamed tool input (`call.input`) and early output
   (`call.progress`) are skipped, so a running tool appears at `call.requested`. Smallest fix: open
   the tool item at its first `call.input` and update output from `call.progress`.
6. **Cost and tokens** (`usage.recorded`) are not shown. T3 shows usage outside the timeline.
7. **Who sent a message** (`principal`) is dropped; every message reads as "You". This matters for
   multi-user. T3's guest messages (`linkedSender`, guest names) are the pattern to follow.
8. **Single line breaks join.** The haiku's three lines show as one line, because T3's Markdown
   treats one line break as a space, for every provider.
9. **No eve icon.** The subagent avatar shows "EV" initials. Fix when the UI is wired.
10. **Not recorded yet:** `edit_file`, `web_fetch`, `web_search`, `glob`, `grep`, `propose_plan`, and
    the `file`/`interaction` message parts (sign-in, budget prompt, free-standing question). They
    draw as generic tools or not at all until recorded. `propose_plan` would map to T3's
    `proposed_plan`, and sign-in to T3's sign-in notice, once real samples exist.

### The screens expect it, eve does not provide it

1. **A project.** Every T3 thread belongs to one; the translation uses a fixed `eve` project.
   Decide this with the sidebar plan below.
2. **A title.** eve sessions have none; the translation takes it as input (the cloud's chat title).
3. **A question header and option descriptions.** T3 requires both. The translation falls back as
   OpenCode's adapter does ("Question 1", and the label as the description). The header only shows
   on the live answering panel, and in English only.
4. **A provider and model T3 knows.** The thread uses a provider instance named `eve` and the model
   from `model.started`. No such instance exists in T3's settings, so model pickers find nothing.
5. **Checkpoints, diffs, branches.** eve works in a cloud sandbox, so revert and diff controls have
   nothing to show. They are already off in the read-only timeline.
6. **Execution nodes, attempts, runtime requests, provider sessions, messages.** Left empty, as the
   guest page does. The read-only timeline does not need them. The full chat screen does: its
   approve and answer buttons read `runtimeRequests`. Add them when answering is wired.
7. **Times per item.** eve stamps lines, not parts, so a part gets the time of the line that
   started it. "Worked for" is accurate to a line.

## What a live hookup still needs (recommendations, not built)

1. **eve's client pointed at the cloud.** Use `Client` from `eve/client` with a base URL to Wrapper
   Cloud, open the session stream, and feed its events through `eveEventsAsStreamLines` and
   `decodeEveStreamLines` into `eveThreadProjection`. Translating the whole session on every line is
   fine for now; long chats will want the incremental pattern the guest stream uses.
2. **Cross-origin permission on the cloud's eve channel** (`agent/channels/eve.ts`) for the web
   app's origin, the desktop app's origin and local dev.
3. **The person's sign-in token** (WorkOS) sent with every eve request, checked by the eve channel.
4. **T3's composer sending to eve.** The read-only timeline's `children` slot is where the composer
   goes, as on the guest page: send is `session.send({ message })`, answers are
   `send({ answers })`, stop is `cancel()`.
5. **A place in the sidebar.** Follow the linked-environment pattern: an "eve" group whose threads
   open in a pane like `LinkedThreadPane`, listed from the cloud's chat rows.

## Re-recording after an eve upgrade

The recorder lives with the fixtures outside this repo (`eve-fixtures/scripts/`, see its README).
Re-record, copy the `*.wire.json` files and the `final` part of each `*.client.json` into
`fixtures/`, and run the two test files. A failing "every fact is known" test names the new or
changed eve facts to map.

The browser test is one file with one case per conversation. T3 keeps browser tests rare because
they are slow; this one stays because it is the proof that the real screens can draw eve.
