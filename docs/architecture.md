# How clued works

Back to the [README](../README.md) · [Using clued](usage.md)

clued starts `claude -p --input-format stream-json --output-format stream-json` and talks to it over stdin and stdout. It makes no API calls of its own: the model, tools, permissions, billing and the session itself are all Claude Code's. clued draws the screen and keeps track of the conversation.

## What clued adds to the conversation

- **The guide:** a short instruction, appended to Claude Code's system prompt with `--append-system-prompt`, asks Claude to end each reply with one hidden tag line. The tag says which of your messages the reply is about and what their status is now: on Claude, on you, or done. The guide also covers reply parts, reactions, keeping long waits in the background and how to show an image or a diagram. Today it is about 4,450 characters, or 4,100 without the diagram-design skill, whose line it adds only when `/setup` has installed it.
- **The note:** each message you send carries a short hidden note with its id (`T12`), the messages still open, and the questions it asks when there are several. A message that goes into Claude's running turn says so, and asks for its own reply part; a reply to an old message brings its request's chain (below).
- **Splitting:** when a reply answers several messages, Claude marks each part with `<<reply T12>>` lines. The app hides these and draws one bubble per part.

These cost tokens. In the [evaluation](../eval/RESULTS.md#as-overhead), the guide (3,423 characters then) and the first note added about 1,100 tokens to the first call, each note about 34 tokens, and each tag about 48 output tokens: about 9% more per session. The guide has grown since, and its cost hasn't been measured again.

## Asking again for missing replies

Claude's tag can settle a message whose reply part never came: in one test, Sonnet drafted answers in its thinking and never wrote them out. When the turn ends, clued asks Claude at once, in one message, for each reply that never arrived. One still missing after that is marked `⚠ reply lost`, with `↻ ask again`. In the evaluation's burst of 8 messages, this took clued from about half of the messages answered fully to 98%, at the cost of an extra turn ([Closing the gap](../eval/RESULTS.md#closing-the-gap-2026-11-25-later)).

## Chains after a compaction

When you reply to a message from before a compaction, or more than 30 messages back, the note carries its request's chain: the first message (clipped to 500 characters), then the last few messages and replies, trimmed to about 2,000 characters in all. In a small test (18 runs; [details](../eval/RESULTS.md#a-reply-to-a-message-from-before-a-compaction-2026-11-25)), when the compaction summary had dropped the detail asked about, the chain brought it back 2 times of 2, and plain Claude Code got it 0 times of 3.

## History

The chat comes from Claude Code's own session file (under `~/.claude/projects/`), so `--resume` and `-c` work the same way they do in `claude`. Replies Claude wrote mid-turn are also kept by clued, since the session file can miss them.

## What clued keeps in `~/.clued/`

- `sessions/<session id>.json`, one per session: which reply answers which message, reactions (and those Claude has yet to hear of, with your next message), read marks, saved messages (with their words), replies Claude wrote mid-turn, which messages were asked from `/review` (the PR and the names of the parts they attached, never the parts) and what Claude has seen of each PR, messages still in queue when the app closed, the folders `/add-dir` added, and which images each message was sent with.
- `panel.json`: the panel's width and whether it's folded, the `/notify`, `/hold` and `/queue` settings, the game's best score, how many runs were played and whether its hint is off, and which one-time `/setup` hints were shown.
- `sent.log`: every message you send, with its hidden note and the time, one line each, plus edits, deletions and answers to Claude's questions, and an `unshown` line whenever the chat took away or moved words of Claude's it had shown (why, and how many characters: never the words). It's there to debug timing problems; the app never reads it back. When the app starts, and every hour after, it drops the entries older than 7 days and keeps the file to its newest 5 MB.
- `images/`: images you pasted from the clipboard, saved as PNG files. One a message was sent with stays as long as that session's file names it, so a click on its `[image N]` still opens it. One that no session's file names (pasted and never sent, or its message deleted while held) is deleted once it is 30 days old. An image you attach by its path stays where it is, and clued never deletes it.
- `cache/`: Mermaid diagrams drawn by `mmdc` (`cache/mermaid/`), images turned into PNG to draw them (`cache/images/`), and the images in tool results, a screenshot say (`cache/tool-images/`, deleted after `CLUED_IMAGE_DAYS` unused), each named by what it was made from. Safe to delete at any time.
- `bug/<time>/`: the images of a `/feedback` report, copied there to drag into the issue on GitHub. Deleted after 7 days.
- `reviews.json`: the files you marked viewed in `/review`, per pull request and its head commit (the latest 200 pull requests).
- `reload`: the session id, for a moment during `/reload`.
- `run/`: the sessions running in the background: each one's socket, its `.json` (with its state for `clued ls`) and its log (errors only, never what you or Claude wrote), gone when it stops (the log kept after an error). `run/by-session/<session id>` names the one holder that has a session (made with O_EXCL; one left by a holder that has gone is taken over), and `run/ended/` keeps a record of a holder that went without stopping, shown once by `clued ls`. `run/recent/<session id>.json` keeps a holder's last `.json` once it stopped as asked (`/exit`, `clued stop`), for the all-sessions screen's `not running` (30 at most, two weeks; gone once the session runs again).
- `default-account.json`: who your first Claude account (`~/.claude`) is signed in as, for `clued ls` and `/account`. The other accounts are folders of their own in `~/.claude-accounts/` (see [several accounts](usage.md#several-claude-accounts)), each with `clued-account.json` saying who it is.
- `update.json`: when clued last checked GitHub for a newer version, and whether it could; and `"follow": "main"` after `/update main` (see [updates](usage.md#updates)).

Apart from that trimming (and `reload`, gone once the app is back), clued never deletes any of these itself. To change the limits, set these before you start clued (0 turns a limit off):

- `CLUED_LOG_DAYS`: how many days of `sent.log` to keep (7).
- `CLUED_LOG_MB`: the most `sent.log` may hold, in MB (5).
- `CLUED_IMAGE_DAYS`: how old an unsent pasted image gets before it is deleted, and how long a tool result's kept image goes unused (30).

To remove everything clued keeps, delete `~/.clued`; your sessions stay in Claude Code.

## Processes

- `bin/clued` is a bash loop around `node app/main.ts`. `/reload` exits with code 75, and the loop starts the app again on the same session. `clued update` runs `app/update-cli.ts` instead.
- Kept running in the background (by default; `CLUED_BACKGROUND=off` runs the app in the window): `bin/clued` runs `app/attach.ts`, the window's client, instead. It decides from the arguments and the holders running (`app/background.ts`: attach to this folder's one, ask between several, or start one), and does `clued ls`, `stop` and `attach`. It starts the app as a holder, `node app/main.ts --serve <id>`, in a session of its own (no terminal, so closing the window never hangs it up), its output in `~/.clued/run/<id>.log`; and connects to it through a Unix socket, `~/.clued/run/<id>.sock`. The client passes the keys in and the frames out (`app/wire.ts`: a type, a length, a payload); the app sees either its own terminal or the window's (`app/term.ts`), and sets up each window that attaches from that window's own environment (images, keys, right-to-left text, Windows Terminal's tab, the clipboard). `~/.clued/run/` is 0700 and checked (yours, not a symlink); each holder's `<id>.json` (0600) has its pid, folder, session and the token a window must show to attach. One window at a time: a second takes over. If no holder can start, the app runs in the window as before. A holder with no window still notifies through the system's notifier, and keeps its `.json` up to date (at most once a second) with its state, title, cost and the question it waits on. The all-sessions screen (`app/sessions.ts`, Ctrl+T) reads the `.json`s every 2 s; its Enter sends the window `bye switch` with the other holder's id, and the client connects there as it does after a reload (a stopped session gets a holder of its own first, `--serve <new id> --resume <session>`). `/reload` in a holder starts a new holder with the same id on the same session and tells the window (`bye reload`), which connects to it again. A holder with no window does the same by itself once clued's code changed on disk and nothing has run for the settle time; a window attaching to a holder on an older commit (the `.json` has it) sends `reload`, which the holder takes when nothing runs. A holder that exits on an error writes `run/ended/<id>.json` with the error. Its `.json` also has the memory it and its Claude Code take (`ps`, every 30 s). Where logind kills a user's processes at logout, the holder starts in `systemd-run --user --scope` (`holderCommand` in `app/attach.ts`).
- Updates (`app/update.ts`): the commit clued started on, compared with the clone's HEAD when its ref files' stamp changes (a stat a minute); the daily `git fetch`, and `/update`'s `git merge --ff-only`, run in a session of their own with `GIT_TERMINAL_PROMPT=0` and no askpass, so git can never ask anything on clued's terminal.
- `/btw` runs a second Claude Code, forked from the session with `--fork-session` and `--no-session-persistence`, so the side question never enters the session itself.
- `/plugin` runs Claude Code's own `claude plugin` CLI, then the session reloads its plugins.
- Notifications (`app/notify.ts`) use the terminal's own notification sequence where it has one, a Windows toast from WSL, `osascript` on macOS or `notify-send` and a sound on Linux. In Windows Terminal a click runs a per-user `clued-focus:` handler that selects the tab through UI Automation, or opens a new tab attached to a session running in the background (see [usage](usage.md#notifications)). A holder with no window posts through the system's notifier. From WSL, each Windows program clued runs gets a live `WSL_INTEROP` (`app/wsl-interop.ts`): the attached window's, else the newest socket in `/run/WSL` whose session still runs, since a holder outlives the window it started in.

## The classic layout

The older layout, Claude Code's own screen in tmux with a threads panel beside it, is still in the repo as `bin/clued-classic`: see [classic.md](classic.md).
