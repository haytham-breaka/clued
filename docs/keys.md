# Keys

Back to the [README](../README.md) · [Using clued](usage.md) · [Commands](commands.md)

| Key | Does |
|---|---|
| Enter | send |
| Alt+Enter, Ctrl+J, Shift+Enter | new line. Ctrl+J works in every terminal; Shift+Enter only where the terminal sends it apart from Enter (see [Shift+Enter](#shiftenter)) |
| Esc | back to the chat from an agent's, request's, job's, command's or the game's view, `/setup`, `/feedback` or `/review` (also `← back` at the start of its title line); else end a search, cancel a reply, close the `?` legend, close a panel row opened by a click on its mark, dismiss Claude's question, or interrupt Claude. An Esc right after one of these closed (within a second, or when the Esc before it closed something) never interrupts Claude: it says "Esc again to interrupt Claude", and the next Esc does |
| Ctrl+C | clear the input or interrupt; twice to quit (while Claude works, the quit card asks first) |
| Ctrl+D | in an empty box, quit (the quit card while Claude works) |
| Alt+↑ / Alt+↓ | go through your recent messages; the chat scrolls to each |
| Alt+→ / Alt+← | on a message (Alt+↑/↓) with nothing typed: from it to its reply, and back. While you type: jump words |
| Alt+R | reply to the reply you are on: the one Alt+→, Ctrl+N or a click in the panel went to, or the reply to the message Alt+↑/↓ picked; else Claude's latest. The chat goes to it, and the reply quotes it, as `↩ reply` under it does |
| Alt+S | save the message Alt+↑/↓ picked to get back to later, or unsave it |
| Alt+1 … Alt+5 | open the panel's tab at that place in its tab row (`★ 2 · Artifacts 4 · PRs 2 …`: Alt+1 is the first shown); again folds it. Esc right after folds it too. On a Mac, Option must act as Alt for this (see [below](#option--on-a-mac)) |
| Ctrl+F | search your messages |
| Ctrl+G | a game while Claude works (or any time): Comet, in the chat's place. Ctrl+G or Esc closes it. After 15 s of waiting, a line at the bottom of the chat suggests it: a click on it opens the game, its `✕` stops the hint (`/game hints on` brings it back) |
| Ctrl+T | every session: this one, the others running and those stopped lately, in the chat's place; Enter takes this window to one, `t` opens it in a new tab ([details](usage.md#every-session-ctrlt)). Ctrl+T or Esc closes it |
| Ctrl+Z | take back the message you just sent, while it can still be taken back (back in the box, as ↑ in an empty box) |
| Ctrl+N | next unread reply |
| Ctrl+O | show or hide Claude's steps |
| Tab | while Claude works on a message of yours: your newest message in queue (or in its hold) goes into that work at once (`↪ add to current`); one just added there that Claude hasn't read yet goes back to wait for a turn of its own (`↪ send as its own turn instead`). See [Sending while Claude works](usage.md#sending-while-claude-works). With the command list open, Tab picks the command |
| Shift+Tab | next permission mode, shown under the status line: default, accept edits, plan, auto, then bypass permissions when Claude Code was launched with `--allow-dangerously-skip-permissions` or `--dangerously-skip-permissions` (clued passes both through: `clued --allow-dangerously-skip-permissions`), and any other mode the session started in (`clued --permission-mode <mode>`) or Claude Code reported. A mode Claude Code refuses (auto when your account doesn't have it, say) shows its reason in a toast and is skipped for the rest of the session; a switch it doesn't answer within 3 s says so in a toast |
| ↑ in an empty box | take back your last message to edit, while Claude hasn't read it: in its hold time, in queue, or queued in Claude Code. Its text, images and reply come back in the box. Once Claude has it, ↑ goes to earlier messages |
| ↑ / ↓ | move between rows of a long message; from the top row, earlier messages |
| Ctrl+← / Ctrl+→, Alt+← / Alt+→ (⌥← / ⌥→) | jump words |
| Ctrl+Backspace / Alt+Backspace (⌥⌫) | delete the word before the cursor (Ctrl+W: up to the last space) |
| Ctrl+Delete / Alt+Delete (⌥⌦, fn+⌥⌫ on a laptop) / Alt+D | delete the word after the cursor |
| Ctrl+V or Alt+V | add the image on the clipboard |
| PgUp / PgDn | scroll |

On a question card, a number picks an option and Enter sends it. The last number is `✎ Other`: what you type in the box is then your answer (typing alone chooses it too), and with one answer allowed, digits go to the box from then on. Esc dismisses the question, and also closes what a command like `/status` shows.

In the panel's **Artifacts** tab, once opening it from the tab row (a click, or its Alt+number), or a click on a sub-tab or a row's mark, gave it the keys: ↑↓ move through the open sub-tab's rows, ←/→ switch to the sub-tab beside it (Artifacts, Images, Links, Files; the first row of each), Enter opens the one picked, `j` goes to it in the chat, `x` or Delete removes it from the tab (nothing is deleted), `u` brings back the one removed last (in its sub-tab), and Esc goes back to typing (and closes the row's details; right after you opened the tab, Esc folds it). Any other key goes back to typing too, and types.

In `/setup`, ↑↓ (or a number) picks an extra, Enter shows what installing it does, `y` installs it and `n` or Esc doesn't; Esc or `← back` goes back to the chat.

In `/feedback`, the input box edits the field picked in the view: Tab and Shift+Tab (or ↑↓ past a field's text) go between Title, Description, Images and Diagnostics. Enter goes from the title to the description, and from the description opens the preview; Alt+Enter is a new line in the description. Ctrl+V or Alt+V (or a dropped file) attaches an image, as `[image N]` where you type. In Images, Enter adds the image whose path you typed, ↑↓ and Space pick one pasted in the chat, Backspace drops the last one. In Diagnostics, Space switches them on or off. In the preview, `y` or Enter opens the issue on GitHub and `n` or Esc goes back to editing; Esc or `← back` from the form goes back to the chat, the draft kept for the next `/feedback`.

In `/review`, ↑↓ scroll a line, PgUp/PgDn (or Space) a page, Home and End go to the top and the end. `[` and `]` go to the previous and next file, `o` to the overview, `v` marks the file you are in as viewed (or not), Ctrl+P opens the file picker (type to narrow it, ↑↓ to choose, Enter to go, Esc to close), `g` opens the PR on GitHub and `r` loads it again. `?` asks Claude about what is picked or selected (the picked lines, else the selected thread or comment, else, on the overview, the whole PR) in a small input under it, the question ready and selected: Enter sends, Alt+Enter is a new line, Esc drops it. The answer comes in under it. With a question's conversation selected, `r` (or `?`) follows up there, `c` folds it, and `n` / `N` stop at it as at threads; `↗ in chat` on an answer goes to it in the chat. On a selected thread, `f` fix it, `d` draft a reply, `R` resolve and `w` write your own reply (`w` and `?` on a comment too); on its draft, `p` post, `e` edit and `x` discard. `a` adds a note on the picked lines, or on the selected thread or comment (Enter keeps it, nothing is sent); on a selected note, `e` edits it and `x` removes it; `S` opens the send box with every note and what goes with them, and Enter there sends them to Claude in one message. On a big PR (more than 8 files or 400 lines), `G` asks Claude to sort the files into chapters (it sends the file list, the hunk headers and the description, no code); once sorted, `G` switches between chapter order and the usual order, and a click on a chapter's heading folds its files. On the overview with nothing selected, `w` writes a new comment on the PR itself; its draft takes `p`, `e` and `x` too. Posting and resolving ask first: `y` goes ahead, `n` or Esc doesn't. A click on a line number picks that line, Shift+click or a drag picks more; Esc clears them. While you write a reply, the box has the keys: Enter keeps it as a draft, Esc drops it. Every other key stays in the review, so nothing reaches the input box; Esc or `← back` goes back to the chat. After `↗ in chat`, Esc with the box empty (or `← back to the review`) goes back to the review, where you were. Ctrl+C still interrupts Claude, and Claude's permission prompts and questions still take their keys.

On the quit card (`/exit`, Ctrl+C twice or Ctrl+D while Claude works), `k` keeps the session running in the background, `s` stops it, and Esc or Ctrl+C goes back to the chat. Enter does nothing there; every other key waits for one of those.

In the game (Ctrl+G), the arrows or WASD steer, Space pauses and plays on (or starts a new run after one ends), and Enter starts a new run too. Every other key goes to the game and does nothing, so nothing reaches the input box; Esc, Ctrl+G or `← back` goes back to the chat. Ctrl+C still interrupts Claude.

On the `/model` card (`/effort` opens it too), ↑/↓ (or a number) picks a model, ←/→ changes the effort, and Enter or a click switches. Esc cancels.

## Option (⌥) on a Mac

Ctrl+Backspace and Ctrl+W delete a word in every terminal, with no setting. For the Option keys (⌥⌫, ⌥← / ⌥→, ⌥⌦):

- **iTerm2 3.5.12 or later works with no setting** (Option left at its default, Normal). iTerm2 has the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/): as clued starts, it asks the terminal for it, and once the terminal says yes, iTerm2 sends ⌥⌫ apart from ⌫. ⌥ with a letter still types what macOS makes of it (∫ for ⌥B), as before. clued turns the protocol off again whenever it gives the terminal back: when it quits, reloads, stops on an error, or is suspended.
- **Other terminals with the protocol** (kitty, Ghostty, WezTerm and others) are asked the same way. If ⌥⌫ still deletes one letter in one of them, set its Option key to act as Alt.
- **Terminal.app** doesn't have the protocol: turn on Settings › Profiles › Keyboard › **Use Option as Meta key**. ⌥← and ⌥→ work without it.
- **An older iTerm2:** Settings › Profiles › Keys › General › **Left Option key: Esc+** (and the right one too, if you use it). ⌥← and ⌥→ work without it.
- **Inside tmux** (or screen), clued gets what tmux sends, and tmux doesn't have the protocol: use the setting for your terminal above, so ⌥⌫ reaches tmux as Esc and Backspace.

On Windows Terminal and Linux terminals, Alt is Alt: Alt+Backspace and Alt+← / Alt+→ work as they always did.

With Option as Meta or Esc+, ⌥ and a letter no longer type characters like ∫ or é: that is the trade the setting makes, in every app.

If a terminal misbehaves after clued asks it (keys that do nothing, or odd characters as clued starts), start clued with `CLUED_KEYS=legacy` (for example `export CLUED_KEYS=legacy` in `~/.zshrc`): clued then never asks, and the keys work as they did before. `CLUED_KEYS=kitty` turns the protocol on without asking, for a terminal that has it but whose answer doesn't reach clued.

## Shift+Enter

Shift+Enter is a new line wherever the terminal tells clued it isn't plain Enter. Most terminals send the two the same, so there clued can't tell them apart and Shift+Enter sends, as Enter does.

- **A new line:** terminals with the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/), which clued asks for as it starts (see above): iTerm2 3.5.12 or later, kitty, Ghostty, foot, Alacritty, Windows Terminal 1.25 or later, and WezTerm with `config.enable_kitty_keyboard = true`. Also any terminal that sends xterm's modifyOtherKeys form of the key (tmux does with its `extended-keys` option on, when the terminal outside sends it apart too).
- **Sends, as Enter:** Terminal.app, an older iTerm2 or Windows Terminal, inside tmux or screen (unless tmux passes the key on as above), and other terminals without the protocol. `CLUED_KEYS=legacy` turns it off everywhere.

**Ctrl+J** is a new line in every terminal (unless the terminal app keeps it for itself, as VS Code does for its panel). Alt+Enter is too, wherever Alt reaches clued: Windows Terminal and Linux terminals, and on a Mac with the protocol or with Option set to act as Alt (above).

Where Enter picks or starts something rather than sends (the game, `/setup`, the `/model` card, the session picker, `/review` outside a reply or a question, the `/feedback` preview), Shift+Enter does what Enter does. While you type in the box (a message, an answer to Claude's question, a `/review` reply or question, the `/feedback` description) it is a new line, as Alt+Enter is.

## Selecting text

Drag over the chat or the input box to select text; it's copied when you let go. A double-click selects a word, a path or a URL. With text selected, Ctrl+C copies it again and Esc drops it. In the input box, typing or Backspace replaces the selection.

To select across the panel too, hold ⌥ (Option) in iTerm2 or Shift in Windows Terminal: the terminal then selects instead of the app.

A click on a link in Claude's words opens it in your browser; a drag over it still selects its text.
