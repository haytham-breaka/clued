# Using clued

How the screen works and what each part does. For the keys see [keys.md](keys.md), for the slash commands [commands.md](commands.md), and to install it the [README](../README.md#quick-start).

Like `claude`, clued works on the folder you start it in, and sessions are Claude Code's own, kept per folder. `/reload` restarts the app on the same session, for example after an [update](#updates).

A very big session (hundreds of megabytes, from long tool outputs and screenshots) opens on its last part, about 64 MB of it: a line at the top of the chat says how much came before, and `↑ load earlier` there loads as much again each time. A huge tool output in it shows its start and how much was left out; a screenshot, however big, shows as [any other](#images-and-diagrams-in-replies). Set `CLUED_HISTORY_MB` to load more or less at first. If clued can't open a session, it says why in one line; `CLUED_DEBUG=1` also prints where it failed.

## The screen

Your messages are on the right and Claude's replies on the left, with Markdown drawn properly. A reply streams into its bubble as Claude writes it, and each part shows which message it answers from its first words. Claude's work between replies folds into one line (`⚙ 8 steps · edited 3 files · ran 4 commands ▸ show`); click it, or press Ctrl+O, to see each step.

Drag the divider to resize the panel, and click `≡` to fold it to icons. Until you drag it, the panel is 34 columns wide, and 26 in a window narrower than 120 columns, so the chat keeps room for its hints and buttons; clued remembers the width you drag it to. A panel row too long for it ends in `…`: point at it, or pick the message with Alt+↑/↓, and it grows in place to show its whole text, wrapped onto up to 3 lines inside the panel, under its words, with its time and `↩` still on its first line. The rows under it move down, and its section scrolls to keep it in view. Text longer than 3 lines ends in `…`. It works the same in every section: your messages, agents, background commands, scheduled jobs and the rest. In a narrow window the hints under the box drop their least needed parts whole, never cutting a word: `Esc interrupts` and `Ctrl+G to play` stay longest. Your own status line command runs at the bottom, fed what Claude Code would feed it (the folder is the one Claude is working in now), with the permission mode under it, as in Claude Code.

## The panel

The panel on the left has these sections:

- **Unread / Read:** replies you haven't seen yet, and the ones you have. A reply counts as read after 3 seconds on screen with the window focused.
- **★ Saved:** the messages you saved to get back to later, newest first (shown once there is one). Click one to go to it; ✕ unsaves it.
- **Waiting on you:** Claude's open questions to you. Click one to go to it and start your answer. The ✕ on the left, or `✕ dismiss` under the question, drops one you don't want to answer: its message counts as done, and your next message tells Claude not to wait for an answer.
- **Agents:** Claude first, then each agent it started, by name and role (`James (implementer)`, `Jake (explorer)`), running or just finished, with the message it is working on. Claude's own row says how many of your messages its turn is on, and `waiting on you` in yellow while its question or a permission waits for you. Click one to open its live view. Claude is told the names too, so you can write "ask Jake to check the tests". When Claude sends an agent more work, each message is a new task: the agent's row says how many tasks it has and which one it is on, and its view lists them, with the agent's own to-do list below. On the right of a running agent: `last step 12s ago`, or `running Bash 6m` while a tool runs (a long test run is not stuck), or, after 5 minutes with no new step and nothing running, `quiet 6m` in yellow: its view says it may be stuck, with ▶ continue to have Claude check on it. A background agent that a `/reload` or Claude Code's exit cut off shows ■ stopped, with ▶ continue to have Claude resume it.
- **Background:** the shell commands Claude runs in the background (a long test suite, a CI wait, a dev server), shown while there is one. Each row has the command's description, or the command itself, and how long it has been running, or whether it finished as done, failed or stopped, with its exit code when Claude Code gives one. Click one to see the whole command and its output so far, which keeps updating while it runs. `✕ stop` there asks Claude to stop it. One that failed or was stopped (a `/reload` stops them all) has `↻ run again`, in its view and on its row when there is room: it asks Claude, in the chat, to run the same command in the same folder in the background again, or to have the agent that ran it do so. Finished commands stay listed for 10 minutes. On resume they come back from the session file, and any still running then shows as stopped, since it ended with its Claude Code.
- **Not started:** right under Agents and Background, the requests Claude said it still owes work on that nothing is working on right now (no agent, no background command, not Claude's turn), one row per request, with how long each has waited. Click one to open it. ▶ start asks Claude to start on it now; while Claude is busy, `+ queue` sends the request to wait its turn instead.
- **Scheduled:** the jobs Claude set to run later, with CronCreate or a `/loop` wakeup, shown while there is one. Each shows ⏰ for recurring or ⏲ for once, what it's for, when it runs next ("every 5 min · next 14:35", "in 3 min"), and whether it's scheduled, has run, or was deleted. Click one to see its whole prompt, its schedule, who set it up and which of your messages it's for, and each run. `✕ cancel` there asks Claude to delete it. Jobs that only live in memory end when Claude Code exits, so `/reload` ends them.
- **System** (the tab beside **Scheduled**): your system's own scheduler, which runs apart from Claude Code: the lines of your crontab (Linux, WSL, macOS), and on a Mac the launch agents in `~/Library/LaunchAgents`. The tab is about the session you have open. It shows once Claude has run `crontab` or `launchctl` in this session (or written a plist in `LaunchAgents`), and from then on it lists only what Claude added or changed in this session, each marked `✻ by Claude`. `show all N jobs` below the list shows every entry, yours and other sessions' too (only this session's are marked `✻ by Claude`); `only this session's` goes back. Which of the two the tab shows is kept with the session. What Claude added or changed is kept with the session too (in `~/.clued/sessions`), so it is still marked after you quit and `--resume`, `/reload` or `/model`; another session doesn't count it as its own, and a mark goes once its entry is gone. Entries that only mention your project's folder aren't counted as this session's: a path is no sign of who added a line or when. Each entry shows what it runs, its schedule in words and its next run ("weekdays 09:00 · next Tue 09:00", "at reboot"), and for a launch agent whether it's loaded and its last exit status. clued reads the list again after each of Claude's commands that can change it, when you open the tab, and every 30 seconds while the tab shows. Click an entry to see its whole line, or what its plist says, its settings and who added it. `✕ remove` there asks first, then removes that one entry only: the crontab is written again without that line (comments and settings stay, and a copy of the old crontab goes to `~/.clued/removed`), and a launch agent is stopped with `launchctl bootout` and its plist moved to the Trash. That is the only change clued ever makes to your scheduler. Claude Code's own jobs never show here twice: CronCreate, `/loop` and routines don't use the system's scheduler, a crontab line that names a Scheduled job by its id shows under Scheduled only (its view links to it), and Claude Code's background service (`claude daemon install`) is named as such, with no `✕ remove`. When `crontab` isn't installed (WSL without cron, say), the tab says so in one line. Windows' Task Scheduler and systemd timers aren't listed.
- **Your recent messages:** each with its mark. First the ones in progress, with who is on each (`Claude`, `Maya · task 2`, or `bg` for a background command Claude runs for it, until it ends and Claude has followed up), then `in queue` (sent while Claude works, waiting for its turn), then `waiting` (Claude still owes work and nothing is on it), then the rest, newest first. Under an answered message, a dim `→` row gives the gist of its answer, room allowing. Click a message to jump to it in the chat, and click its mark to open its chain. Press `?` for what the marks mean and `⌕` to search.

The main marks: ⏳ Claude is on it, ✋ waiting on you, ✓ done, and ⚠ reply lost. `?` in the panel lists them all.

## Sending while Claude works

A message you send while Claude is busy waits in clued (`⏳ in queue`) and goes as a turn of its own when Claude's turn ends, one per turn, so each gets its own answer. A reply to the work in progress (a part of the running turn, its request, or a running agent's view) goes at once, so you can still steer. `/queue off` sends everything at once instead, into the running turn the way Claude Code does it.

Under each message, `✓ sent` means Claude Code has it, and `✓✓` means Claude has actually taken it in (a message sent into the running turn says `⏸ queued: Claude reads it at its next step` until then).

Messages still in queue when the app closes are held again when you open the session.

## A game while you wait

Ctrl+G opens Comet in the chat's place, at any time; the box says so while Claude works. Steer the comet with the arrows or WASD to gather ✦ sparks: each one makes its tail longer, every fifth lights a ★ worth 5 for a few seconds, and the sky wraps round at its edges, so the run ends only when the comet flies into its own tail. Space pauses, and starts a new run after one ends. The sky fits the window and follows it as it changes size. The best score is kept in `~/.clued/panel.json`.

When Claude has worked on your message for 15 seconds, the box is empty (or you haven't pressed a key for 5 seconds) and no view is open, a quiet line at the bottom of the chat, under Claude's work and right over the box, says `✦ Waiting? Ctrl+G to play Comet while Claude works`. A click on it opens the game. It goes when Claude's turn ends, when Claude asks you something, when you start typing or when the game opens, and comes at most once a wait. After you have played 3 runs it no longer comes; its `✕` turns it off for good, and `/game hints on` brings it back (`/game hints off` turns it off too). Both are kept in `~/.clued/panel.json` (`gamePlays`, `gameHints`). `/game` opens the game, as Ctrl+G does.

It is a view like the others: `← back`, or Esc, goes back to the chat, and the run waits, paused, for the next Ctrl+G. While it is open your keys go to the game, never to the box, so an arrow can't take back a message. When Claude answers or asks you something, the game pauses and says so (`Claude answered: Esc back to the chat`). It stays open, as a key meant for the game must not land in the chat. The game's keys don't count as you being at the tab, so notifications still come while you play.

## Taking a message back

For 3 seconds after Enter a message hasn't gone yet: `◌ sending in 3s · ✎ edit · ✕ delete` under it, and ↑ in an empty box (or Ctrl+Z) puts the last one back in the box, also while it waits in queue or in Claude Code's queue. `/hold <seconds>` changes the time, `/hold 0` sends at once.

A message that is `✓ sent` but not `✓✓` can still be deleted: Claude Code drops it from its queue when it can, and otherwise Claude is told to ignore it.

## Replies that say what they answer

A reply of Claude's that asks you something ends with `✋ waiting for your answer   ↩ answer   ✕ dismiss`. `↩ answer` starts a reply to it (the bar above the box says `↩ Answering Claude`), so your answer is attributed to that question. With just one question open, a plain message answers it too, and the empty box says so: `Answer Claude: “should the cache be…”, or write something new`. With two or more open, use `↩ answer` on the one you mean.

When one reply answers several messages, it splits into one bubble per message, each quoting what it answers. Click a quote to jump to it. When a message asks several things, each question can be answered on its own: the quote reads `↩ 2 questions`. If you send a follow-up without clicking reply, it's linked to the earlier message automatically, shown as `↩ about: …`.

## Reply to anything, react to anything

Under each of Claude's replies (each part, when a reply has several), a dim `↩ reply` always shows; hover over a message for the rest: `☆ save`, 👍 👎 ❓ 👀, `⧉ copy` and `● mark unread`. Alt+R replies from the keyboard, to the reply Alt+→ or Ctrl+N went to, or to Claude's latest. A reply quotes the message to Claude. A 👍 on a question is a go-ahead, so Claude proceeds. 👎 on a proposal or question is a no: Claude doesn't do it, undoes nothing, and asks what you'd prefer instead or offers another way. 👎 on finished work makes Claude ask what's wrong with it. ❓ asks it to explain again, more simply. Other reactions start no turn.

`☆ save` under any message, yours or one part of Claude's reply, keeps it in the panel's **★ Saved** list to get back to later; the bubble then shows `★ saved`, and a click on it again unsaves it. The list is kept with the session, so it's still there after `--resume` or `/resume`.

Claude reacts too, only where it means something: 👀 seen (for a message sent while it was busy), 👍 noted, ✅ done with nothing to add, 🎉 good news.

## Chains

The `⛓ chain` link under a message (as soon as it has a reply), or a click on its mark in the panel, opens everything connected to it: the replies, your follow-ups, the corrections, and the replies to those. Chains come from the session file and what clued keeps in `~/.clued/`, not from Claude's context, so they stay whole when Claude Code compacts the conversation. When you reply to a message from before a compaction, or more than 30 messages back, its request's chain goes to Claude with it: the first message and the last few messages and replies, trimmed to about 2,000 characters, so Claude has the context it no longer holds word for word.

## Live views of Claude and its agents

Click Claude or any agent under **Agents** for its own view: each step as it happens, with commands, output and diffs. That includes agents running in the background, whose steps Claude Code does not stream: the app reads them from the transcript Claude Code keeps for each agent. Press Esc to go back to the chat.

## Messages that never got an answer

Sometimes a reply never arrives: Claude's tag settles a message, but no reply part for it came. When the turn ends, the app asks Claude at once, in one message, to write each missing reply again; the chat shows `↻ asked Claude again for 2 replies that never arrived`. A message whose reply is still missing after that is marked `⚠ reply lost` instead of looking answered, and `↻ ask again` sends it again.

## Images

Ctrl+V adds the image on the clipboard. This works with the Windows clipboard from WSL, with macOS, and with Wayland or X11. Pasting or dropping an image file's path attaches that image. Once sent, a click on `[image N]` in your message (in the chat, the panel or a request's view) opens that image in your image viewer: Windows' own from WSL, `open` on macOS, `xdg-open` on Linux.

## Images and diagrams in replies

Claude can show you an image, a chart or a diagram right in its reply. It writes a PNG file and puts `![what it is](/absolute/path.png)` on its own line (the app's guide tells it how, and to do it unasked when a picture explains better than text: a flow, an architecture, a comparison, a chart; for a chart it renders a PNG, for example with matplotlib if it's installed). The image is drawn in the reply, under its paragraph, as wide as the bubble allows and at most 20 rows high, its shape kept. Under it is `[image: what it is]` with the file's path: a click on either opens it in your image viewer, full size. A ```` ```mermaid ```` block is drawn as a diagram in place of its code, with `⧉ copy` for its source.

What your terminal can draw, and how clued draws there:

- **iTerm2** (macOS) and **WezTerm**: iTerm2's inline images. PNG, JPEG, GIF and WebP.
- **kitty** and **Ghostty**: the kitty graphics protocol.
- **Windows Terminal 1.22 or later** (also from WSL), **foot**, **mlterm**, **xterm -ti vt340** and other terminals that say they draw Sixel: Sixel, at most 256 colours an image.
- **Anything else, and inside tmux or screen** (they don't pass images through): no image. It stays a `[image: what it is]` link that opens the file in your viewer, and nothing else is sent to the terminal.

To choose, set `CLUED_IMAGES` before you start clued: `iterm`, `kitty`, `sixel` or `off` (`auto`, the default, picks from the terminal). clued asks the terminal for its cell size in pixels, to keep an image's shape; if images come out squashed, set it yourself, for example `CLUED_IMAGE_CELL=10x20` (width × height in pixels).

**Diagrams** need the Mermaid CLI, `mmdc`, on your PATH: [`/setup`](#setup-the-optional-extras) installs it (`npm i -g @mermaid-js/mermaid-cli`, about 150 MB with the headless Chromium it draws with). Each diagram is drawn once, in clued's look, on a solid dark background so it reads the same when you open it in an image viewer: dark boxes with rounded corners and teal edges, soft blue curved arrows, in Lato or another clean sans-serif font (its config is `cache/mermaid/theme.json` and `theme.css`, rewritten at each drawing), and kept under `~/.clued/cache/mermaid/` by its source; until it is ready the code shows with `◌ drawing the diagram…` under it. Without `mmdc` the code shows as before, and the first time, a line under it says `/setup installs the diagram tool`; if `mmdc` fails, the line says why.

**Drawn diagrams.** With the [diagram-design](https://github.com/cathrynlavery/diagram-design) skill installed (an optional extra in [`/setup`](#setup-the-optional-extras)), Claude draws architecture and module diagrams with it instead of Mermaid: an HTML+SVG figure with a real layout, exported to a PNG by the skill's own exporter and shown in the reply. `/setup` makes the skill's `clued` profile (the Mermaid diagrams' dark palette) its style, but Claude starts from the skill's templates and keeps their light paper: expect a light figure on a solid background. Sequences, state flows and charts stay Mermaid blocks.

The limits:

- Only local files that exist are drawn, up to 10 MB and 40 million pixels. An image link to a URL (`![](https://…)`) is never fetched: it stays a link.
- For kitty and Sixel, a JPEG, GIF, WebP or SVG is turned into a PNG first by a tool already on your machine (`sips` on macOS, ImageMagick, `ffmpeg`, or `rsvg-convert` for SVG), and kept in `~/.clued/cache/images/`; without one it stays a link. iTerm2 draws an SVG only through such a tool too.
- An image scrolled partly out of view is cropped to its rows still in view (a JPEG in iTerm2 shows a placeholder until all of it is). Images show in the chat and a request's view; an agent's view, a reply still being written and the panel show the link.
- Selecting text across an image copies the words around it, not the image.
- **Images in Claude's steps:** a screenshot (or any image) in a tool's result, such as a browser tool's or a Read of a PNG, shows under its step as a reply's image does: drawn where the terminal can, else `[image: screenshot]` with its type and size, which a click opens. A folded step shows the link on its line. Each is kept once in `~/.clued/cache/tool-images/`, and goes after 30 days unused (`CLUED_IMAGE_DAYS`); it comes back from the session file when the session is opened again.
- You can delete `~/.clued/cache` at any time.

## Code changes in replies

When Claude shows you a code change, it writes it as a ```` ```diff ```` block with a unified diff (the app's guide asks it to, with the `--- a/path` and `+++ b/path` headers). clued draws it the way it draws Claude's own edits:

- Each file starts with a header line: its path (`old → new` for a rename, `(new)` or `(deleted)` when it says so) and how many lines it adds and removes, `+N −M`.
- Each hunk starts with a dim `⋯ line N ⋯` line, followed by the function or section name the diff gives, if there is one.
- Every line has its number in the gutter: the new file's number for kept and added lines, the old file's for removed ones, then `-` or `+`. Removed lines are on dark red and added lines on dark green. When a removed line and an added line are mostly alike, the words that changed are brighter. The code is coloured by its file's language, as in a code block. Kept lines are on the code background.
- A long diff shows its first 40 changed lines, then `▸ N more lines`. Click it to see the rest, and click `▴ fewer lines` to fold it again.
- When the chat is wide enough (the bubble has 120 or more columns), the old and new sides sit side by side, and the bubble widens past its usual 80 columns to fit them. Click a file's header (`⇆ unified` / `⇆ split`) to switch views. clued remembers your choice for that diff until you quit. In a narrower window the diff is always shown unified.
- `⧉ copy` on the first header copies the diff exactly as Claude wrote it, ready for `git apply`. Selecting rows copies only the code, without the numbers or the signs.
- Right-to-left text inside a diff (an Arabic string or comment) reads right to left within its line, and the line itself stays left to right like the rest of the code.

A ```` ```diff ```` block that isn't a unified diff, for example a few `-` and `+` lines with no `@@` hunk header, shows as before, as code with its `+` lines green and its `-` lines red.

## Reviewing a pull request

`/review` opens a GitHub pull request in the chat's place, to read it as you would on GitHub: `/review` alone opens the PR of the branch the session works on, `/review 152` that number in this folder's repository, and `/review <link to a PR>` any PR, from any folder. It all comes from the [GitHub CLI](https://cli.github.com) (`gh pr view`, `gh pr diff`, `gh api graphql` for the comments and `gh run view --log-failed` for a failing check's log), in the background: the view opens at once and says it is loading, and you can keep typing. When gh isn't installed, isn't signed in (`gh auth login`), the folder isn't a GitHub repository or the branch has no PR, the view says so, and what to do.

- The header pins `← back`, the PR's number and title, `branch → base` and, when there is room, its checks and how many review threads it has; a narrow window drops whole pieces, never cutting a word. A click on the PR's chip opens it on GitHub.
- Under it, a bar says where you are: `◂ Overview ▸`, or the file you are in, `src/x.ts · 2 of 5 · +14 −2 · 💬3 · ☐ viewed` (💬: its review threads). The files are numbered 1 to N; the overview isn't counted.
- **The overview:** the title, its author, `branch → base`, whether it is open, a draft, merged or closed, the lines it adds and removes in how many files, and each reviewer's latest review (approved in green, changes requested in red). The description is drawn as Markdown, as a reply is; a click on `▾ Description` folds it. The checks follow, each with ✓ passed, ✗ failed or ● running, and how long it took (or has run so far); a click on a check's name opens its page. Under a failing GitHub Actions check, the few lines of its log that show why (the first `FAIL`, assertion, `✗` or error, then what was expected and received, and where), the step it failed in, and `↗ full log`. Then the **conversation**: the PR's comments and the reviews that say something (with `✓ approved` or `✎ changes requested`), oldest first. The newest two people's comments are open; the ones before them fold into one row, `▸ 3 earlier comments  carol, bob, alice`, and a bot's comment folds to its first words.
- **The files**, every one in the same scroll, each under its bar, drawn the way clued draws [code changes](#code-changes-in-replies), always unified and never folded. `v` marks the file you are in as viewed: its bar says `✓ viewed` and it folds to the bar (a click on its name opens it again). clued keeps the viewed files in `~/.clued/reviews.json`, for that PR and its head commit: a new push starts them afresh, as GitHub does.
- **Review threads** sit in the files, under the line they are on (a comment on a removed line under that line), each comment with its author's initial and name, its time, and its words drawn as Markdown; a ```` ```suggestion ```` shows as a small diff of what it would change. A resolved thread starts folded to one row (`✓ resolved`); one whose line is no longer in the diff is folded at the top of its file, marked `outdated`.
- **Folding:** `c` folds or opens the selected thread or comment (or the first one on the screen), `C` all of them, and a click on a thread's first row does too. `n` and `N` select the next and previous one, in the order they are on the screen, and scroll it into view. What you fold stays folded through `r` and a resize, while the review is open.
- **The panel** shows the PR instead of your messages while the review is open: the overview, the files with their `+/−` and 💬 (the one you are in marked `▸`, the viewed ones `✓`), the review threads (`● checkout.ts:18 bob  open`, the resolved ones last), and the checks. A click goes to one.
- `[` and `]` go to the previous and next file, `o` to the overview, Ctrl+P opens a picker to go to a file by typing a few letters of its path. `g` opens the PR on GitHub, `r` loads it again (staying where you were), Esc goes back to the chat. `/review` again opens the review you left, where you left it.
- Names are always in their own colour, a bot's too (its `bot` tag says it is one).

### The PRs you are reviewing

Every PR you open with `/review` is listed in the chat's panel, under **Reviews**, until you mark it done: `✗ #152 Add discount codes  💬2 new`. The mark is its checks (`✗` failing, `●` running, `✓` passed); `💬2 new` counts the comments in its conversation since you last had it open. A merged or closed PR stays, dimmed, with `merged` or `closed`, until you mark it done. A click opens its review. With the pointer on a row, `✓ done` shows at its right: a click takes it off the list, here only (nothing is sent to GitHub). The list is the same in every session and folder: a PR from another repository (opened with `/review <link>`) is named with it, `bob/tools#12`. It is kept in `~/.clued/reviewing.json`. While the panel lists them, an open PR's status older than five minutes is looked up again in the background (`gh pr view --json state,statusCheckRollup,comments,…`), one PR at a time. With the panel folded, `⇄ 2` counts the open ones; a click opens the newest.

### Asking Claude about one part of it

Nothing about the PR goes to Claude until you ask about one part of it, and then only that part. The status line says what Claude has seen so far: `◌ Claude hasn't seen this PR`, then `◉ Claude has seen: test (macos) log · test/checkout.test.ts 12–30` (cut with `+N more` when long; the panel's **Claude has seen** section lists it all). It adds up for that PR, and is kept with the session.

- **Asking** happens in the review, under the part you ask about: `?` (or a click on `? explain`) opens a small input there, under the picked lines, the thread, the comment, the failing check, or at the overview's top for `? review this PR`. Its border says what it is (`? explain failure · test (macos)`), it holds the question ready (`Why does test (macos) fail?`), selected so that typing replaces it, and a line under it says exactly what will go: `📎 will attach test (macos) log, 8 lines · test/checkout.test.ts 12–30 · nothing else from the PR`. Enter sends, Alt+Enter is a new line, Esc drops it, nothing sent. The footer has those keys while you type.
- **The answer** comes in right there, as it is written, so you never leave the review: your question under `Y you`, then `✻ Claude · answering…` and the answer, in Markdown. The view follows it as it grows, never moving the part you asked about off the top; any key or scroll stops that. While Claude is still on something else it says `⏳ in queue` there, and answers once it gets to it. A reply that never came says `⚠ no reply arrived`, with `↻ ask again`.
- **Follow-ups:** `↩ reply` under an answer, or `r` (or `?`) with the conversation selected, opens the input under it; Enter sends, and the question and its answer stack under the others. Nothing more of the PR goes with a follow-up: Claude is told which question it follows up on, in the same session, with what it has already seen. `?` on a part you asked about before follows up there too.
- **Folding and moving:** `n` and `N` stop at each conversation, as at threads and comments; `c` folds the one selected to a row, `✻ Claude explained · 2h ago · <its first words>… · +2 follow-ups`, and `C` folds them with the threads. A click on its head does the same.
- **In the chat too:** each question is also a message in the chat, in the same Claude session, with its `📎` line, and Claude's answer is there as a reply. `↗ in chat` on an answer goes to it there; Esc with the box empty, or `← back to the review`, comes back.
- **Kept:** the conversations are kept per PR in `~/.clued/review-asks.json` (the last 200 PRs), with their answers and folds, so they are there again after clued restarts. Lines that are no longer in the PR's diff (or read differently at its new head) put their conversation at the file's top, marked `outdated · lines 42–45 changed`; one whose thread, comment or check is gone shows at the overview's top.
- **What each ask sends:**
  - `? explain` on a thread: its comments and the diff around its line (6 lines each side, in its hunk).
  - `? explain` on a comment in the conversation: that comment.
  - `? explain failure` under a failing check: about 40 lines of its log around the failure, and, when the log names a file:line (`at test/checkout.test.ts:24:41`), that file's lines around it: from the PR's diff, or from GitHub at the PR's head commit (`gh api …/contents`).
  - `? review this PR`, on the overview's Reviews row: the one ask that sends the whole diff and the description (`📎 whole diff, 5 files · description`). Not the comments.
  - **Lines:** click a line number in a diff to pick it, Shift+click or drag for more (in one file); they are marked `▌` and `◂ 4 lines picked`. `?` asks about them, with 3 lines around them. Esc clears them.
  - `✎ fix it` on a thread: the same parts as `? explain`, and Claude is asked to make the change in this folder, with its usual permission mode for edits. Only when the session's folder is the PR's repository with its branch checked out; otherwise a line under the thread says to run `gh pr checkout 152` first. clued never checks anything out.
- **Back from a message:** a click on a sent message's `📎` line, on its tag (`? explain · PR #152`), or on `⇄ show in the review` under it, opens the review on exactly what it asked about: the same lines picked again, the thread or comment selected (opened if it was folded), the failing check on a band, or the overview for `? review this PR`. It works for older messages and after clued restarts (the session keeps it). If the PR has changed since and those lines are no longer in its diff, the review opens at the file and a toast says so.
- **From the chat:** after `↗ in chat` (or a click on a `📎` line), the chat has `← back to the review` at its top, and the panel still shows the PR (a click goes back to the review, there). Esc with the box empty, or a click on `← back to the review`, opens the review where you were: the same place, folds and selection. What you write in the chat meanwhile goes as about the PR, with no part of it attached, and Claude is told which parts it has seen and not to fetch more of the PR itself.

### Replies, drafts and resolving

Every open thread has `? explain · ✎ fix it · ↩ draft a reply · ✓ resolve` under it; the newest comment in the conversation (or the one selected) has `↩ reply · ? explain`. On the overview with nothing selected, the footer starts with `n select a comment · ? explain`: `n` goes to each comment (the earlier ones once `c` unfolds their row, a bot's too), and `?` explains the one selected.

- **A new comment on the PR itself** (not on a line, not a reply): `＋ comment on the PR` ends the conversation; a click on it, or `w` on the overview with nothing selected, opens the box. Enter keeps it as `you · draft · not posted` at the end of the conversation, with `↑ post · ✎ edit · ✕ discard`. `✻ draft it with Claude` beside it has Claude draft one aside: it is sent the whole diff, the description and the conversation, which the draft says under it (`📎 sent to Claude: …`) and "Claude has seen" counts. Posting asks first, `Post this comment to GitHub as @alice? y / n`, and goes as a PR comment (`gh api …/issues/N/comments`).

- `↩ draft a reply` has Claude draft one aside, as `/btw` does (the thread and its diff go, and count in "Claude has seen"). It shows under the thread as `✻ Claude · draft reply · not posted`, with `↑ post · ✎ edit · ✕ discard`.
- `↩ reply` (or `w`) is yours: write it in the box (a reply to a comment starts with `@name`), Enter keeps it under the thread or comment as `you · draft · not posted`, Esc drops it. `✎ edit` opens a draft in the box again.
- `↑ post` and `✓ resolve` always ask first, under the thread and in the footer: `Post this reply to GitHub as @alice? y / n` (who you are comes from `gh api user`). Only `y` goes ahead; `n` or Esc doesn't. A reply to a thread goes with `gh api graphql` (addPullRequestReviewThreadReply), one to the conversation as a PR comment (`gh api …/issues/N/comments`), a resolve with `resolveReviewThread`. Once done, the comments load again; when gh fails, its words show under the draft, and the draft stays.

Nothing is ever posted or resolved without that `y`.

## Setup: the optional extras

clued works without anything more, but a few extras make it better, and `/setup` installs them. It opens a view in the chat's place (`← back` or Esc closes it) listing each one with its status: ✓ there, — missing (with what it gives you), · not for this terminal, ℹ information only.

- **Diagrams:** `mmdc`, from `npm i -g @mermaid-js/mermaid-cli`. It downloads about 150 MB (the headless Chromium it draws with) into npm's global folder; if that folder isn't yours, the confirmation says so before npm fails.
- **Diagram skill:** the [diagram-design](https://github.com/cathrynlavery/diagram-design) skill (MIT) for Claude, and what its PNG export needs. Its status says whether it is installed and whether the export runs. Installing it:
  - downloads GitHub's tarball of the repository at one pinned, reviewed commit (`795eec4`, 2.6.181; about 24 MB) and keeps only its `skills/diagram-design` folder (326 files, 5.7 MB), checked file by file against a pinned SHA-256 before anything is written, then copies it to `~/.claude/skills/diagram-design`. It is not the plugin: no marketplace, no slash commands, no updates by themselves, and nothing else in `~/.claude` changes;
  - writes the skill's profiles, `~/.diagram-design/profiles/default.md` (its own style) and `clued.md` (clued's dark look), and makes `clued` the skill's style;
  - only when no `python3` has Playwright already: makes a Python venv in `~/.local/share/diagram-design-venv` with pinned wheels from PyPI (`playwright` 1.61.0, `greenlet`, `pyee`, `typing-extensions`; about 40 MB) and has it download Chromium's headless shell (about 100 MB, into `~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on Linux). It needs Python 3.10 or later.
- **Arabic font** (Windows Terminal, from WSL): Cascadia Mono NF, for your Windows user only. Only its two Cascadia Mono NF fonts are downloaded (about 2.5 MB) out of the pinned [Cascadia Code 2407.24](https://github.com/microsoft/cascadia-code/releases/tag/v2407.24) zip, each checked against its SHA-256, copied to `%LOCALAPPDATA%\Microsoft\Windows\Fonts` and registered under `HKCU\Software\Microsoft\Windows NT\CurrentVersion\Fonts` with plain `reg.exe` (no PowerShell, which antivirus may block). Restart Windows Terminal to see it.
- **Font face** (Windows Terminal): sets `profiles.defaults.font.face` in Windows Terminal's `settings.json` (or your profile's own face, when it sets one) to `Cascadia Mono NF, Simplified Arabic Fixed`, or `Cascadia Mono NF, Courier New` when Simplified Arabic Fixed isn't installed (see [the font in Windows Terminal](#joining-arabic-letters)). The file is copied to `settings.json.bak-clued-<date>` first, and only the face's own text changes: comments and the rest stay. A different face you set is named in the confirmation before it is replaced.
- **Notification click** (Windows Terminal): the click handler [notifications](#notifications) use; its status, and set up again if it isn't there.
- **Inline images:** which [image protocol](#images-and-diagrams-in-replies) this terminal gets, and what to do when it gets none. Nothing to install.

↑↓ choose (or a number), Enter shows exactly what installing it does: what is downloaded and how much, the files written, the registry values, the settings changed. `y` installs, `n` or Esc doesn't. Its progress shows in the view, and the result in the chat.

From the shell, `clued setup` walks the same extras with a `y/N` for each, and `clued setup --check` only prints their statuses.

Nothing is ever installed without your yes. Instead, the first time an extra would have helped, clued says so once: under a Mermaid block when `mmdc` is missing, and in the chat when Arabic shows in Windows Terminal and its font face has no Cascadia Mono NF. `~/.clued/panel.json` remembers which hints were shown.

## Feedback: a bug or an idea

`/feedback` (or `clued feedback` from the shell) writes a bug report or an idea and opens it on GitHub, filled in, as a new issue for you to check and submit there. clued never posts anything itself, and the repository is public, so the issue will be too. `/feedback <text>` starts the description with what you wrote. The older names still work: `/bug`, `/report` and `/issue` in the app, `clued bug` in the shell.

The view opens in the chat's place (`← back` or Esc closes it, and the draft is kept for the next `/feedback`). Its fields are typed in the input box: a one-line **title**; a **description** (Alt+Enter for a new line); **images**, pasted with Ctrl+V or Alt+V, dropped, a file's path typed in, or picked from the ones you pasted in this chat; and **diagnostics**, shown in full and attached unless you switch them off with Space. Nothing of the conversation goes in: not your messages, Claude's replies, the hidden notes or any tool's output. Only what you type in the form, and the diagnostics.

The diagnostics are safe for a public page. They are clued's version and commit; the OS and its version, and whether it's WSL; the terminal (`TERM_PROGRAM`, whether `WT_SESSION` is set, which image protocol it gets, whether it's inside tmux); Node's version, Claude Code's and the model; the `CLUED_*` settings you set; the window's size; and the `/setup` statuses. No other environment variable is read, and every value is scrubbed: your home folder is `~`, a user's name in any path is `<user>`, emails are `<email>`, and anything that looks like a token or key is `<token>`.

Enter opens the preview: exactly the title and the body that will be filled in, under the warning "This will open a PUBLIC issue on github.com/haytham-breaka/clued. Check it for anything private before you submit." The repo's own privacy check (the patterns of `scripts/check-private.sh`, which the commit hook runs) goes over it too: an email address, a home-folder path, your git email or anything that looks like a token is highlighted in red, and it can't be opened until you edit it out (`n`); clued doesn't change your text for you. `y` or Enter opens GitHub's new-issue page in your browser (on WSL through `explorer.exe`, with no PowerShell), and the link shows in the chat too, to click or copy. A description too long for a link (about 8 KB) is cut, with a note in the issue to paste the rest in.

GitHub takes images only by a drop or a paste on its page, so they aren't in the link. They are copied to one folder, `~/.clued/bug/<time>/`, which opens as the page does: in Explorer with the first image selected (WSL), revealed in Finder (macOS, where the first is also put on the clipboard, for Cmd+V in GitHub's box), or in your file manager (Linux, the first on the clipboard with `wl-copy` or `xclip` when there). Drag them into the issue's text box on GitHub, where the body says `Screenshots: (drag them here)`; GitHub uploads them when you do. Images aren't checked or blurred, so look at each before you drag it in. These folders are deleted after 7 days.

From the shell, `clued feedback [text]` asks for the same in turn (the description and the images end with an empty line), prints the diagnostics and asks whether they go, prints the preview under the same warning (and asks again for what it flags), and opens the page after a `y`.

## Keeping it running in the background (to try)

Set `CLUED_BACKGROUND=1` before you start clued to try it: the app then runs in a process of its own, and the window shows it. Closing the window (or an SSH connection dropping) leaves the session running, Claude's turn included, and `clued attach <id>` in any window brings it back, drawn for that terminal. The id is in the line clued prints as it leaves a window, and in `~/.clued/run/`. A second window attaching takes the session from the first, which gets its terminal back with a word on where clued went. `/exit` stops the session, as before. It isn't on by default yet; the commands to list and stop sessions running in the background come with it.

## Updates

clued runs straight from its git clone, so a running clued keeps the code it started with until you `/reload`. It never reloads by itself: a reload stops the agents and background commands that are running (they show ■ stopped, with ▶ continue).

- **Releases, or main:** updates follow clued's releases: the newest `v<major>.<minor>.<patch>` tag on GitHub's main branch, the highest version (not the newest date; pre-release tags such as `v1.0.0-rc.1` aren't followed). The clone stays on its `main` branch, fast-forwarded to the release's commit. `/update main` (or `clued update main`) follows every change on main as it merges instead, and is remembered (in `~/.clued/update.json`): from then on `/update`, `clued update` and the daily check offer main's new commits. `/update release` (or `clued update release`) goes back to releases. The clone never moves back: if it is ahead of the newest release (it followed main), it stays where it is, and the card says it moves at the next release newer than its code. While there is no release at all, clued follows main and says so.

- **After a `git pull`:** when the clone's commit moves and code clued runs changed with it (not only docs or tests), a quiet line on the right of the bottom row says `↻ clued was updated: /reload to use it`. While work is running it says what a reload would stop instead, for example `/reload stops 2 running agents`. A click on it reloads. clued looks at the clone's ref files once a minute, and runs `git` only when one of them changed.
- **A newer clued on GitHub:** once a day, clued runs `git fetch` in its clone in the background (main and the tags), quietly, with a 30-second timeout and never asking for credentials (with no network it tries again an hour later). When there is a newer release, the line names it: `↑ clued v0.3.0 available: /update`. Following main, it says `↑ clued update available (3 new): /update` when main has new commits, with the newest commit's subject. The time of the last check is kept in `~/.clued/update.json`, so several clueds open at once check once between them. Set `CLUED_UPDATE_CHECK=off` before you start clued to turn the daily check and its line off; `/update` still checks when you ask.
- **`/update`:** asks GitHub, and shows a card with what would come in: `clued v0.3.0 is out: 5 new commits`, or `On main: 3 new commits` when following main, then the commits (up to 10, then how many more). `↓ update` fast-forwards the clone to exactly those commits (`git merge --ff-only`: never a merge or a rebase; if it can't fast-forward, nothing changes and the card says why). Then, if nothing is running (no Claude turn, agents or background commands), clued reloads at once. If `bin/clued` changed, it doesn't: the card says so before you update, and after it says to quit and start clued again, with `↻ reload now` to take in the rest meanwhile. Otherwise the card says what is running and offers `↻ reload when they finish` or `↻ reload now (stops them)`. While a reload waits, the bottom line says so, with `reload now` and a ✕ to cancel it (`/update cancel` does the same); it goes once nothing has run for 5 seconds and the input box is empty, so a message you are writing is never lost.
- **From the shell:** `clued update` does the same fetch and fast-forward, and prints what came in, for example `Updated to clued v0.3.0.` or `Updated to main (3f2a1bc).` `clued update main` and `clued update release` choose what to follow, as `/update main` and `/update release` do. A clued already running then shows `↻ clued was updated`.

A clone with uncommitted changes to its files, commits of its own, or on a branch other than origin's default one is never touched: `/update` and `clued update` say so and show the command to update by hand, and the daily check skips it. If `bin/clued` itself changed, a `/reload` isn't enough for that part: quit and start clued again.

## Signing in: /login and /logout

Headless Claude Code refuses its own `/login`, so clued runs Claude Code's CLI for it, `claude auth login`, and drives it from its own screen. `/login` shows a card above the input box: **Claude subscription** (the default: Pro, Max, Team or Enterprise), **Anthropic Console** (API usage billing) or **SSO**. ↑↓ or a number chooses, Enter signs in, Esc cancels. `/login console` and `/login sso` go straight to that one.

clued then opens your browser on the sign-in page (the Windows browser on WSL), and the card says so. Sign in there: the page comes back to Claude Code by itself, and clued goes on. If the browser didn't open, or can't come back (an error page at the end, as when it runs on another machine), the card has the link to sign in by hand (click it, or `copy link`): its last page shows a code. Paste the code in the input box, which becomes the code's box, and press Enter. The code shows only as dots, and goes to `claude auth login` and nowhere else: not to Claude, not to `~/.clued/sent.log`, not into the chat or the box's history. If it isn't the whole code, the card says so and you can paste it again. Esc, or the card's ✕, stops the sign-in, and nothing changes.

Signed in, a card says who as: `Signed in as you@example.com · Claude Max · Your Org`, from `claude auth status`. Claude Code then restarts on this session so it uses the new sign-in, and the conversation goes on. If Claude is working (a turn, agents or background commands), the restart waits until it has finished, and the card says so. If the sign-in fails, the card shows the CLI's reason, and nothing changes.

`/logout` asks first: `Log out of Claude Code on this machine? This signs out plain claude too.` `y` (or a click) runs `claude auth logout`, and Claude Code restarts signed out; `n` or Esc keeps the sign-in. From then on clued can't talk to Claude until you `/login` again.

When Claude Code isn't signed in, or its sign-in has run out, a message's answer is the line `✕ Not signed in to Claude Code: /login`, instead of Claude Code's own error. `/status` says who is signed in, as `claude auth status` says it now.

## Permissions

When Claude Code needs permission for a tool, clued asks you in the app, the way `claude` would: with Claude's description of the command and the whole command, wrapped (a very long one has `⧉ copy all`). Your allow and deny rules apply as usual.

## Questions with options

When Claude asks you something with options (its AskUserQuestion tool), the question shows as a `❓ Claude asks` card above the input box: each question with its header and numbered options, with their descriptions. Click an option or press its number, then Enter. When several options are allowed, each click or number ticks one on or off. To answer in your own words, type in the input box and press Enter. When Claude asks several questions at once, they come one after another on the same card. Esc, or the card's ✕, dismisses the question, and Claude is told you didn't answer it.

## Notifications

Each time Claude starts waiting on you (a reply that asks you something, a permission, a question card), you get a notification with a sound, showing the question and the project folder. Each wait notifies once.

- `/notify on` (the default) notifies every time, unless you typed or clicked in this very tab in the last 15 seconds and it still has focus: then you are looking at it already. Focus alone doesn't silence it, because a terminal can't always say whether you are looking (clued starts out counting itself focused, and you can sit in front of a window while reading something else).
- `/notify always` notifies even while you type here, `/notify off` stops them, `/notify test` sends a sample, and `/notify status` says where notifications go and, on Windows, how the last toast went and whether the click handler is set up.

Where it comes from, and what a click does:

- **iTerm2, WezTerm, Ghostty and kitty** post the notification themselves, so a click on it opens the very tab that asked. kitty plays the system's notification sound; iTerm2, WezTerm and Ghostty play what the system's notification settings say for that terminal. clued also rings the terminal's bell, which each terminal plays or shows as it is set to.
- **Windows Terminal (and WSL)** gets a Windows toast with the default notification sound, which stays in the Action Center. A click on it opens the very tab that asked and brings its window to the front, even with several windows and tabs. The tab's title also starts with `✋ 1 ·`, and the tab and taskbar button turn yellow, until you answer.
- **Other terminals on Windows** get the same toast and tab title, but a click doesn't open the tab.
- **macOS** (other terminals): Notification Center, with the Glass sound.
- **Linux**: `notify-send`, which plays no sound itself, so clued also plays the freedesktop `message-new-instant` sound with `canberra-gtk-play`, or with `paplay` when that isn't installed. With neither, there's no sound. The tab title starts with ✋ while Claude waits.

**How a click finds the tab in Windows Terminal.** Windows Terminal gives clued no way to name a tab from outside, so clued sets up a small click handler for your Windows user as it starts, apart from any toast. clued writes `%LOCALAPPDATA%\clued\focus.ps1` itself (from WSL, through `/mnt/c`) and registers a `clued-focus:` link in `HKCU\Software\Classes\clued-focus` with plain `reg.exe add` calls (your user only, no admin rights). The toast opens that link. The handler runs headless (`conhost --headless`, so no window or tab opens), finds the tab by its title through Windows' UI Automation, selects it and brings its window to the front. It runs with `-ExecutionPolicy RemoteSigned`, as Windows runs no script file by default; the file is written on your machine, so that is enough. The title ends with an invisible tag made from the tab's `WT_SESSION`, so two clued tabs on the same folder are told apart. It is set up only once, and again only when clued's handler changes. If it can't be set up, toasts still come, without the click to the tab. `/notify uninstall` removes both and turns notifications off. `/notify on` turns them back on and sets the handler up again. With the profile setting `suppressApplicationTitle`, the tab can't be found by its title, so a click only brings the window to the front.

**Antivirus (Bitdefender, say).** Some antivirus scans the command line of every PowerShell it sees and stops the ones that look like malware: a script decoded from base64 and written to disk, a registry change, `-ExecutionPolicy Bypass`, a hidden window. clued's toasts used to set the click handler up in the same command, and Bitdefender stopped each of them before PowerShell ran (from WSL: `powershell.exe: Invalid argument`), so no notification showed. Now each toast's command is only the toast, small and plain, and the handler is set up apart, without PowerShell. If a toast is still stopped, clued says so once in the app ("Windows notifications were blocked (antivirus?)"), writes each failure to `~/.clued/sent.log` (`notify-failed`), and keeps trying the next ones. `/notify status` shows what happened. If your antivirus keeps blocking them, allow `powershell.exe` (or clued) in it, then `/notify test`.

Windows Terminal Preview 1.26 can post notifications itself (OSC 777, off by default: `compatibility.allowOSC777`). clued doesn't use that yet, so you won't get two notifications for one question.

The notification shows the question's words, so they can appear on a shared screen or a lock screen. `/notify off` if that matters.

## Arabic, Hebrew and other right-to-left text

Most terminals draw each row left to right, in the order they get the characters, so Arabic or Hebrew comes out backwards, and many don't join Arabic letters. clued lays such text out itself:

- Each line of a message, a reply, a table cell or a panel preview is put in reading order (the Unicode Bidirectional Algorithm, line by line after wrapping). Arabic letters are joined, by clued or by the terminal's font (see [Joining Arabic letters](#joining-arabic-letters)).
- A paragraph that starts with an Arabic or Hebrew letter reads right to left and sits on the right of its bubble. English words, numbers, inline code, URLs and paths in it stay left to right. Code blocks stay left to right too; an Arabic string in code reads right to left in its place.
- Selecting and copying, `⧉ copy` and `/copy` give the text as written, not as drawn.
- In the input box an Arabic line sits on the right, with the cursor where the next letter goes. ← and → move one character through the text; in a line that reads right to left, ← goes forward, as in any right-to-left text field.

What each terminal does, and what clued does there:

- **Windows Terminal (and WSL), VS Code, WezTerm, Alacritty, foot and xterm** don't reorder, so clued does it (`app`, the default).
- **GNOME Terminal, Tilix and other VTE terminals** reorder by themselves. clued tells them not to (the BiDi mode escape, `CSI 8 l`) and does it itself. Inside tmux that escape may not reach the terminal: if Arabic looks backwards there, use `terminal`.
- **iTerm2 3.7.5 and later** reorder by themselves but take the BiDi mode escape, so clued tells them not to and does it itself (`app`), as in Windows Terminal: the panel's columns, mixed Arabic and English, لا and mouse selection all come out right. If Arabic looks backwards there, turn on iTerm2's Settings → Advanced → "Let apps control right-to-left reordering".
- **iTerm2 before 3.7.5, macOS Terminal, Konsole and mlterm** reorder by themselves and can't be told not to, so clued sends them the text as written (`terminal`), and they join the Arabic letters too. They reorder each whole screen row, so clued keeps the panel and the chat apart with blank cells; mixed Arabic and English, لا and mouse selection may still come out wrong. In iTerm2, update it (iTerm2 → Check for Updates). They put each row in order; clued still puts right-to-left paragraphs on the right.
  - These terminals reorder each whole screen row as one line, the panel and the chat together. So on a row with right-to-left text, clued writes a few blank cells as U+2800, a blank that the terminal reads as left to right: the row's first blank, the blanks either side of each `│` (the panel's divider, a bubble's edges, a table's columns) and the one before a panel row's time. Each column's text then stays in its own cells. Marks such as U+200E can't do this: iTerm2 drops them. The terminal's own selection copies those cells as U+2800, not as spaces; clued's copy gives the text as written.
  - Inside such a row the terminal puts the words in order left to right, so a right-to-left paragraph with English words in it shows its parts in left-to-right order.
- **kitty** turns each right-to-left word round by itself: set `force_ltr yes` in `kitty.conf`.
- **WezTerm with `bidi_enabled = true`:** use `terminal`. **iTerm2 with its right-to-left support turned off:** use `app`.

To choose, set `CLUED_BIDI` before you start clued, for example `export CLUED_BIDI=terminal` in `~/.zshrc`: `app` (clued reorders), `terminal` (the terminal does) or `off` (text is drawn as it comes, and nothing goes on the right).

### Joining Arabic letters

When clued puts a line in order (`CLUED_BIDI=app`), something still has to join its Arabic letters. A second setting, `CLUED_ARABIC`, says who:

- **`terminal`, the default in Windows Terminal:** clued sends the plain Arabic letters, in display order, and the terminal's font joins them. Windows Terminal does that well, even on text in display order. clued only keeps each mark (harakat, tanween, shadda) right after its letter, and sends a lam with its alef (لا، لأ، لإ، لآ) as the one lam-alef character, since a font can't join those two once they are reversed.
- **`app`, the default everywhere else:** clued draws each letter in its joined form itself (Unicode's Presentation Forms), for terminals that don't join Arabic.

For example `export CLUED_ARABIC=app` in `~/.zshrc`. With `CLUED_BIDI=terminal` or `off`, the terminal gets the text as written and `CLUED_ARABIC` does nothing. Either way, copying gives the text as written.

**The font in Windows Terminal.** The font needs Arabic letters. Use **Cascadia Mono NF** or **Cascadia Code / Cascadia Mono 2111 or later** (from [GitHub](https://github.com/microsoft/cascadia-code/releases)), which have Arabic and join it. The Cascadia Code and Cascadia Mono built into Windows (version 2102) have no Arabic: Windows Terminal borrows each letter from another font, and the letters don't join well. [`/setup`](#setup-the-optional-extras) installs Cascadia Mono NF and sets the font face; to do it yourself, Settings → your profile → Appearance → Font face. Cascadia has no glyph for lam-alef (لا), which clued writes as one character, so Windows borrows it from another font, and the borrowed one may not join the letter before it (خلا, ثلا). Name a second font for Windows to borrow from, after a comma: `Cascadia Mono NF, Simplified Arabic Fixed` (or `Courier New`, on every Windows). Cascadia still draws everything it has. In other terminals, with `app`, the font needs the Presentation Forms: DejaVu Sans Mono and most system fonts have them; otherwise the terminal borrows them from another font.

The limits:

- With `app`, letters Unicode has no joined forms for (a few rare ones) show unjoined, and only the lam-alef ligature is drawn.
- With `terminal`, the lam-alef character usually comes from another font than the letters around it.
- A paragraph's direction comes from its first letter: a message that starts with an English word reads left to right, with its Arabic words in order inside it.
- In mixed text the cursor goes through the text in reading order, so it can jump between an Arabic run and an English one.
- Part of a mixed line selected copies the characters in those cells, in reading order.
