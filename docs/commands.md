# Commands

Back to the [README](../README.md) · [Using clued](usage.md) · [Keys](keys.md)

## Starting clued

```bash
cd ~/code/my-project
clued                  # new session in this folder
clued -c               # continue this folder's last session
clued --resume         # pick a session
clued --resume <id>    # open that session
clued --model opus     # any other flag goes to claude
clued --permission-mode auto                   # start in a permission mode
clued --allow-dangerously-skip-permissions     # bypass permissions joins Shift+Tab's modes
clued setup            # install the optional extras, each after a y
clued feedback [text]  # report a bug or suggest an idea: a preview, then GitHub's new-issue page opens for you to submit
```

Like `claude`, it works on the folder you start it in, and sessions are Claude Code's own, kept per folder.

## Slash commands

Type `/` and a menu lists the commands that match what you typed, each with a few words on what it does: clued's own, and Claude Code's with the description Claude Code gives (none when it gives none). ↑↓ move, Tab fills one in, Enter or a click runs it, Esc closes the menu.

| Command | Does |
|---|---|
| `/help` | every command, clued's and Claude Code's |
| `/status` | version, session, account (who `claude auth status` says is signed in now), model, permission mode and MCP servers |
| `/plan [description]` | plan mode, then your message |
| `/diff` | the uncommitted changes, drawn like Claude's edits |
| `/copy [N]` | Claude's last reply, or the Nth back |
| `/export [file]` | the chat as Markdown, to a file or the clipboard |
| `/branch [name]` | a new session with the conversation so far, to try another way (`/resume` shows both and goes back) |
| `/add-dir <path>` | let Claude work in another folder too, kept for this session |
| `/plugin [list \| install \| enable \| disable \| uninstall \| update <name>]` | Claude Code's plugins through its own CLI, and the session reloads them |
| `/clear` | new session |
| `/btw <question>` | a quick side question: it sees the conversation but stays out of it, answered aside even while Claude works |
| `/resume` | pick a session |
| `/model [name]` | pick a model: the list Claude Code offers, each with what it is for, the one in use ticked. ↑↓ to move, ←→ to change the effort (for models that have levels), Enter or a click to switch, Esc to cancel. `/model <name>` switches straight away, and the slash menu completes the names. The running Claude Code switches, with no restart, and the conversation goes on; the choice holds for this session, after a `/reload` too |
| `/effort [level]` | the effort level, as `/model` does it: `/effort` alone opens the same card, ←→ to change the effort; `/effort high` sets it straight away, and the slash menu completes the levels the model in use has (the one in use ticked). The running Claude Code changes, with no restart; the level holds for this session, after a `/reload` too |
| `/login [console \| sso \| add]` | sign in to Claude Code: pick a Claude subscription (the default), the Anthropic Console or SSO, or name one; or add another Claude account (`add`). clued runs `claude auth login` and opens your browser on its sign-in page; once you sign in there, clued goes on by itself. If the browser can't come back (or didn't open), the card's link shows a code: paste it in the box, which shows only dots. Then Claude Code restarts on this session with the new sign-in, once Claude's work is over. Esc cancels ([details](usage.md#signing-in-login-and-logout)) |
| `/logout` | sign out of Claude Code, after a `y`: the account of this session (for your first account, plain `claude` is signed out too): `claude auth logout`, then Claude Code restarts signed out, and clued can't talk to Claude until you `/login` |
| `/account [name]` | your Claude accounts; with a name, a new session here signed in as that account. `/login add` adds one ([details](usage.md#several-claude-accounts)) |
| `/sessions` | every session: this one, the others running in the background (by account when there are several) and those stopped lately; Enter takes this window to one, `t` opens it in a new tab, `x` stops it (as Ctrl+T does; [details](usage.md#every-session-ctrlt)) |
| `/setup` | the optional extras, each with its status: the diagram tool, the diagram-design skill for Claude, the font for Arabic in Windows Terminal, the notification click handler, and which images this terminal draws. Enter shows what installing one does; `y` installs it ([details](usage.md#setup-the-optional-extras)) |
| `/feedback [text]` | report a bug or suggest an idea: a title, a description, images, and diagnostics safe for a public page (shown in full, attached unless you switch them off). A preview shows exactly what will be filled in; `y` opens GitHub's new-issue page with it, for you to check and submit there. clued never posts anything itself ([details](usage.md#feedback-a-bug-or-an-idea)). `/bug`, `/report` and `/issue` do the same. Claude Code's own `/feedback` and `/bug` are for Claude Code: use plain `claude` for those |
| `/review [number \| link]` | review a GitHub pull request in the chat's place: its overview (description, reviews, checks) and every file's diff in one scroll, with the files marked viewed kept. Alone, the PR of this branch. It needs the GitHub CLI (`gh`), signed in. Nothing about the PR goes to Claude until you ask about one part of it (a thread, a comment, a failing check, lines you pick, or the whole PR), and then only that part; drafts are posted and threads resolved only after your `y` ([details](usage.md#reviewing-a-pull-request)) |
| `/notify on\|always\|off\|test\|status\|uninstall` | notifications, with a sound, when Claude waits on you (status: how the last one went; uninstall: remove the Windows click handler) |
| `/hold <seconds>` | time to take a message back |
| `/game [hints on\|off]` | open Comet, the game to play while Claude works (as Ctrl+G does); `hints on\|off`: the line that suggests it after a while of waiting ([details](usage.md#a-game-while-you-wait)) |
| `/queue on\|off` | hold messages while Claude works |
| `/queue smart on\|off` | while Claude works, send a message that adds to the one it's on (a correction, more detail, "also do X") into its work at once, and keep the rest in queue; on by default. Alone, `/queue smart` says how it did this session ([details](usage.md#sending-while-claude-works)) |
| `/results` | hide Claude's steps and keep its results |
| `/work folded\|edits\|all` | how much of Claude's work to show |
| `/panel` | fold the panel |
| `/reload` | restart on this session |
| `/update [main \| release \| cancel]` | the newest clued release from GitHub: the commits that would come in, then on `↓ update` a fast-forward of the clone to it (never a merge) and a `/reload`, at once when nothing runs, or when it all finishes or now, as you choose. `main` follows every change on main from then on instead (remembered), `release` goes back to releases. `cancel` calls off a reload that waits ([details](usage.md#updates)) |
| `/detach` | leave this window, the session running in the background: `clued` in this folder brings it back ([details](usage.md#keeping-it-running-in-the-background)) |
| `/exit` | quit. While Claude works it asks first: `k` keeps the session running in the background, `s` stops it, Esc neither (Enter does nothing) |

Every other slash command goes to Claude Code as usual.

## Commands headless Claude Code refuses

clued runs Claude Code headless, and headless Claude Code refuses its own /help, /status, /plan, /diff, /copy, /export, /branch, /add-dir, /plugin, /login and /logout ("isn't available in this environment"). So clued runs those itself: what they show is a card in the chat, closed with ✕ or Esc. /login and /logout run Claude Code's own CLI for it, `claude auth login` and `claude auth logout`.

Other Claude Code commands that only work in its own interactive screen, and that clued hasn't rebuilt, are still refused. For those, run `claude` in the same folder; `claude --resume` opens the same session.
