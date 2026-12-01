# Keys

Back to the [README](../README.md) · [Using clued](usage.md) · [Commands](commands.md)

| Key | Does |
|---|---|
| Enter / Alt+Enter | send / new line |
| Esc | back to the chat from an agent's, request's, job's, command's or the game's view, `/setup`, `/feedback` or `/review` (also `← back` at the start of its title line); else end a search, cancel a reply, close the `?` legend, dismiss Claude's question, or interrupt Claude. An Esc right after one of these closed (within a second, or when the Esc before it closed something) never interrupts Claude: it says "Esc again to interrupt Claude", and the next Esc does |
| Ctrl+C | clear the input or interrupt; twice to quit |
| Alt+↑ / Alt+↓ | go through your recent messages; the chat scrolls to each |
| Alt+→ / Alt+← | from a message to its reply, and back |
| Alt+R | reply to the reply you are on: the one Alt+→, Ctrl+N or a click in the panel went to, or the reply to the message Alt+↑/↓ picked; else Claude's latest. The chat goes to it, and the reply quotes it, as `↩ reply` under it does |
| Alt+S | save the message Alt+↑/↓ picked to get back to later, or unsave it |
| Ctrl+F | search your messages |
| Ctrl+G | a game while Claude works (or any time): Comet, in the chat's place. Ctrl+G or Esc closes it. After 15 s of waiting, a line at the bottom of the chat suggests it: a click on it opens the game, its `✕` stops the hint (`/game hints on` brings it back) |
| Ctrl+Z | take back the message you just sent, while it can still be taken back (back in the box, as ↑ in an empty box) |
| Ctrl+N | next unread reply |
| Ctrl+O | show or hide Claude's steps |
| Shift+Tab | next permission mode (default, accept edits, plan, and bypass or auto when you started in it), shown under the status line |
| ↑ in an empty box | take back your last message to edit, while Claude hasn't read it: in its hold time, in queue, or queued in Claude Code. Its text, images and reply come back in the box. Once Claude has it, ↑ goes to earlier messages |
| ↑ / ↓ | move between rows of a long message; from the top row, earlier messages |
| Ctrl+← / Ctrl+→ | jump words |
| Ctrl+Backspace / Alt+Backspace (⌥⌫) | delete the word before the cursor (Ctrl+W: up to the last space) |
| Ctrl+Delete / Alt+D | delete the word after the cursor |
| Ctrl+V or Alt+V | add the image on the clipboard |
| PgUp / PgDn | scroll |

On a question card, a number picks an option and Enter sends it. Esc dismisses the question, and also closes what a command like `/status` shows.

In `/setup`, ↑↓ (or a number) picks an extra, Enter shows what installing it does, `y` installs it and `n` or Esc doesn't; Esc or `← back` goes back to the chat.

In `/feedback`, the input box edits the field picked in the view: Tab and Shift+Tab (or ↑↓ past a field's text) go between Title, Description, Images and Diagnostics. Enter goes from the title to the description, and from the description opens the preview; Alt+Enter is a new line in the description. Ctrl+V or Alt+V (or a dropped file) attaches an image, as `[image N]` where you type. In Images, Enter adds the image whose path you typed, ↑↓ and Space pick one pasted in the chat, Backspace drops the last one. In Diagnostics, Space switches them on or off. In the preview, `y` or Enter opens the issue on GitHub and `n` or Esc goes back to editing; Esc or `← back` from the form goes back to the chat, the draft kept for the next `/feedback`.

In `/review`, ↑↓ scroll a line, PgUp/PgDn (or Space) a page, Home and End go to the top and the end. `[` and `]` go to the previous and next file, `o` to the overview, `v` marks the file you are in as viewed (or not), Ctrl+P opens the file picker (type to narrow it, ↑↓ to choose, Enter to go, Esc to close), `g` opens the PR on GitHub and `r` loads it again. `?` asks Claude about what is picked or selected: the picked lines, else the selected thread or comment, else (on the overview) the whole PR. On a selected thread, `f` fix it, `d` draft a reply, `R` resolve and `w` write your own reply (`w` and `?` on a comment too); on its draft, `p` post, `e` edit and `x` discard. Posting and resolving ask first: `y` goes ahead, `n` or Esc doesn't. A click on a line number picks that line, Shift+click or a drag picks more; Esc clears them. While you write a reply, the box has the keys: Enter keeps it as a draft, Esc drops it. Every other key stays in the review, so nothing reaches the input box; Esc or `← back` goes back to the chat. After an ask, Esc with the box empty (or `← back to the review`) goes back to the review, where you were. Ctrl+C still interrupts Claude, and Claude's permission prompts and questions still take their keys.

In the game (Ctrl+G), the arrows or WASD steer, Space pauses and plays on (or starts a new run after one ends), and Enter starts a new run too. Every other key goes to the game and does nothing, so nothing reaches the input box; Esc, Ctrl+G or `← back` goes back to the chat. Ctrl+C still interrupts Claude.

On the `/model` card (`/effort` opens it too), ↑/↓ (or a number) picks a model, ←/→ changes the effort, and Enter or a click switches. Esc cancels.

## Selecting text

Drag over the chat or the input box to select text; it's copied when you let go. A double-click selects a word, a path or a URL. With text selected, Ctrl+C copies it again and Esc drops it. In the input box, typing or Backspace replaces the selection.

To select across the panel too, hold ⌥ (Option) in iTerm2 or Shift in Windows Terminal: the terminal then selects instead of the app.
