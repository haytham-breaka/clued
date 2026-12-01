# threadline eval

Runs the same conversations through Claude Code two ways and compares cost, context, and how well each message is answered and attributed.

- **A, threadline:** what `app/claude.ts` and `app/main.ts` send. The process is `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --permission-prompts host --append-system-prompt <APP_GUIDE>`.
  - **Message format.** Each message goes out as two text blocks: the user's text, then the hidden `[threadline]` note.
  - **The note:**
    - It comes from `flatBrief()`, and includes the quoted message when the user replies to a bubble.
    - "It asks N things: T1.1 …" is appended when `questionsOf()` finds several questions.
    - A message sent while a turn runs gets `submit()`'s "Sent while you were working on T…: answer it in its own part …" line. The app names every turn not done yet; Claude Code has usually taken in the latest message by then, which ends the earlier turns, so the eval names that one.
  - **Status updates.** A quoted reply moves its topic back to "on Claude"; otherwise a plain answer moves the one open question back, as `submit()` does.
  - **Settling.** After every `result`, the board is settled with `settleTurn(…, { flat: true })`, as `finishTurn()` does.
  - **Asking again.** Then `afterResult()` files the answer's parts and asks again, once, for every message the tag settled that no part names, as `askForLost()` does. Since 2026-11-30, as the app:
    - unmarked text replies to the messages since the last answer that its tag lists, else only the latest (`unmarkedTo()`);
    - a message merged into another topic (`same_as`) needs a part naming it;
    - a message sent while Claude works is read at Claude's next main-thread tool result; until then it is the next turn's, never lost.

    An arm on an older snapshot (`eval/frozen-2026-11-29`) keeps the old rules: unmarked text replies to every message since, and a part naming the topic a message joined is its reply. Scoring (`replyParts()`) is unchanged.
- **B, plain:** the same process, flags, model and messages, without `--append-system-prompt` and without notes. A quoted reply is sent as the quote in `> ` lines above the user's text, so both arms get the same information.
- **C, threadline + chain** (the `chain` set): A, plus the request's chain when the quoted message is from before a compaction, as `chainFor()` in `app/main.ts` adds it. The note gains `chainNote()`'s lines: the request's first message, then its last few messages and reply parts, in order, trimmed to about 2,000 characters. In the eval, the request is the quoted part's topic: its messages and the reply parts naming it. `chain-long` puts its details past the 500 characters `chainNote()` keeps of the request's first message, so the chain holds none of them.

## Frozen app code

`run.ts` never imports `app/` or `hooks/` directly. It imports snapshots from `eval/frozen/`:

- `model.ts` is a copy of `hooks/model.ts`.
- `inbox.ts` is a copy of `app/inbox.ts`.
- `guide.ts` is a copy of `app/guide.ts`: `appGuide()`, the guide `main.ts` appends (`FLAT_GUIDE`, `REPLY_GUIDE`, the app's own lines, and the diagram-design line when that skill is installed), and `busyNote()`, the note line for a message sent while Claude works. Arm A sends `appGuide(true)`, the guide with the skill line: the larger one, and what the owner's set-up gets.

`main.ts` itself can't be imported, because importing it starts the TUI; that is why the guide lives in `guide.ts`.

Take a snapshot with `eval/freeze.sh`, which:

- checks that `main.ts` still passes `appGuide()` as the system prompt and adds `busyNote()` to a message sent mid-turn, and that `guide.ts` imports only the two guides;
- copies the three files and fixes their import paths;
- refuses if a source changed in the last 60 seconds;
- writes the time and hashes to `frozen/SOURCES.txt`.

**Older snapshots.** `eval/frozen-2026-11-29/` is the snapshot of #106 (the 5,710-char guide), kept so an arm can run the old guide next to the new one: `--arm-frozen Aold=eval/frozen-2026-11-29`. `eval/frozen-2026-11-30/` is the snapshot from just before the 👎 fix: the same guide as `eval/frozen`, with the old reaction prompts (`--arm-frozen Aold=eval/frozen-2026-11-30`, as in RESULTS.md's "👎 on a proposal"). An arm's snapshot gives its run the guide, the busy note, the note, the reaction prompts and the board logic (`flatBrief`, `settleTurn`, `splitAnswer`, …); scoring always uses `eval/frozen`. Each app run records its snapshot in `guide` (folder, `guide.ts` sha256, guide length), and `results.json` keeps the other snapshots' guides under `armFrozen`.

Each `results.json` stores `frozen.sha256`, `frozen.sources`, and the full `APP_GUIDE`, `FLAT_GUIDE` and `REPLY_GUIDE` text the runs used. A run process imports the snapshot once at start, so every run of an invocation uses the same version.

## Running

```sh
eval/freeze.sh                                                   # snapshot app code (when it changed)
node --no-warnings eval/run.ts --set hard --reps 5 --concurrency 3 --judge --seed 7 --budget 15 --out ~/clued-eval-data/<date>/hard   # raw data outside the repo
node --no-warnings eval/run.ts --set baseline                    # the 5 easy pilot scenarios
node --no-warnings eval/run.ts --model opus --reps 1             # another model (both arms and the judge)
node --no-warnings eval/run.ts --rescore eval/results/hard [--judge]   # score saved runs again; no new sessions
# more repeats of an earlier run, the old guide next to the new one, then one results.json for both:
node --no-warnings eval/run.ts --set hard --arms Aold,A,B --reps 10 --arm-reps Aold=6-10,B=6-10 --arm-frozen Aold=eval/frozen-2026-11-29 --concurrency 3 --judge --seed 7 --budget 60 --out ~/clued-eval-data/<date>/hard-new
node --no-warnings eval/run.ts --merge ~/clued-eval-data/<old date>/hard:A=Aold --merge ~/clued-eval-data/<date>/hard-new --out ~/clued-eval-data/<date>/hard [--judge --budget 1]
node --no-warnings eval/run.ts --scenarios burst --reps 5 --concurrency 2 --seed 7 --judge --budget 1.9 --out eval/results/burst   # one scenario, in its own folder
```

| flag | default | meaning |
|---|---|---|
| `--set` | `hard` | `hard` (`scenarios-hard.json` on `fixture-hard/`; 9 scenarios since `burst` joined it), `baseline` (`scenarios.json` on `fixture/`), `chain` (`scenarios-chain.json` on `fixture-hard/`), `reactions` (`scenarios-reactions.json` on `fixture-hard/`: 👍 and 👎 on Claude's replies), or `all` |
| `--reps` | `1` | runs per scenario per arm. The arm order is shuffled per repeat (seeded by `--seed`). |
| `--rep-start` | `1` | the first repeat's number, for more repeats of an earlier run (`--rep-start 6 --reps 5` runs r6-r10) |
| `--arm-reps` | | `ARM=first-last,…`: an arm's own repeats (the old guide's r6-r10 next to the new guide's r1-r10) |
| `--arm-frozen` | | `ARM=folder,…`: an arm that runs another snapshot of the app code (an older guide) |
| `--concurrency` | `1` | runs at once |
| `--model` | `sonnet` | `claude --model`, for both arms and the judge |
| `--budget` | `3` | hard cap in USD for the invocation, summed from `total_cost_usd` (runs and judge). See below. |
| `--run-cap` | `1` | `--max-budget-usd` for each claude process (lowered near the end of the budget) |
| `--max-turns` | `12` | `--max-turns` for each claude process (applies per turn) |
| `--scenarios`, `--arms` | all, `A,B` | subsets; `C` is the chain arm (`--set chain --arms A,B,C`). A label starting with `B` is a plain arm, one starting with `C` a chain arm, any other (`Aold`) a clued arm |
| `--merge` | | `folder[:FROM=TO,…]`, repeatable, with `--out`: one results.json from several, arm labels renamed, then re-scored (and judged where unjudged, with `--judge`). Refuses the same scenario, arm and repeat twice, or different models |
| `--judge` | off | one blind-judge call per run |
| `--out` | `eval/results/run-<time>` | where `results.json`, `summary.md` and `raw/<scenario>-<arm>-r<rep>.jsonl` go. `results.json` holds Claude's replies and `raw/` the streams: point `--out` outside the repo (only `raw/` and logs are gitignored) |
| `--keep-tmp`, `--quiet-ms`, `--timeout-min` | off, `6000`, `12` | keep temp dirs; how long the stream must stay quiet after the last `result`; the limit per run |

**Order and budget.**

- The hard set runs before the baseline. Within a set, scenarios with fewer messages go first, so a run that stops early still has complete scenarios.
- Before starting a run, the runner estimates its cost: 1.15 × the costliest run of that scenario so far, or else 1.5 × the dearest cost per message so far × its message count.
- If spent + in-flight estimates + this estimate would pass `--budget`, the runner waits for in-flight runs. If it would still pass, it stops and records why (`stopped` in `results.json`, and the summary header).

**Repeats and order.**

- Within a scenario the runs go in rounds: round k holds every arm's k-th repeat, and an arm with more repeats spreads them over the rounds.
- The order is drawn from a key seeded by (`--seed`, scenario, arm, repeat), so a later invocation's new repeats never reuse an earlier run's label or place.
- `run.ts` refuses an `--out` that already has a `results.json`: give new repeats their own folder and `--merge` them.

**Rescoring** keeps the options saved with the results (model, seed, concurrency, …) and changes only the ones given on its command line. Before 2026-11-30 it overwrote them with the defaults, so the `results.json` of an earlier rescored run shows seed 1 and concurrency 1 (its log has the real ones), and a re-judge used the default model.

**Isolation.** Each run gets a fresh copy of its fixture in `mktemp -d /tmp/tl-eval-XXXXXX`, and claude runs only there. The runner deletes the copy afterwards, along with the two folders Claude Code makes for it even without session files: `~/.claude/projects/-tmp-tl-eval-*` (auto-memory) and `/tmp/claude-<uid>/-tmp-tl-eval-*` (task output).

## Scenario format

`scenarios*.json` define each conversation:

- `compactBefore`: a message id. Before sending it, the harness waits for idle, sends `/compact` (every arm alike) and waits for Claude Code's `compact_boundary`. The judge's transcript shows where it happened.

- `messages[]`:
  - `send`: when the message goes out:
    - `start`;
    - `idle`: the last event was a `result` and the stream has been quiet for 1.5 s;
    - `afterTool`: Claude's next main-thread tool call after the previous message, or idle;
    - `after`: `delayMs` after the previous message.

    Messages go to stdin as the app writes them, and Claude Code folds a message sent mid-turn into the running turn.
  - `quote`: `{ who: 'claude'|'me', of: <message id> }`, a reply to an earlier bubble.
    - For `claude`, A quotes the reply part (bubble) that answered `of`, as `replyTo()` does: the part text and its topic ids. B quotes the paragraphs of its answer to `of` that contain `of`'s facts, or else the whole answer.
    - For `me`, both arms quote the user's own message. The quote is clipped to 600 chars, as `flatBrief()` clips it.
  - `react`: `{ emoji, on: <message id> }`, a reaction instead of text: the user reacts to Claude's reply to `on` (the part the app shows, as for a quote). App arms send what `app/main.ts` `react()` sends, with the arm's own `reactionPrompt()`: the reply, whether it asked (it ends in a question or its topic waits on the user), and the user's earlier yes on the same reply. A snapshot from before the 👎 fix gets the reply cut to 200 characters, as `main.ts` sent it then. A reaction that starts no turn in the app (a 👍 on finished work) sends nothing. Plain arms send the quote and the emoji. The judge reads "(reacted 👎 to the assistant's reply to U1, with no text)" in every arm.
  - `rubric`: what Claude's response to the message must do, in words. The judge answers true or false for it.
  - `expect[]`: `{ name, re, about? }`. `re` is a fact the reply must contain (a JS regex, case-insensitive). `about` is a regex of words naming the fact's subject; it falls back to the message's `about`.
- `checks[]`: the project after the run. Each check is a `file` + `re` (multiline; `absent` inverts it), a `cmd`, or `py` code run with `python3 -c` in the project. `msg` ties a check to the message it judges, for example "the late correction was applied to the right item" or "the quoted port, not the tax rate, was changed".

## Metrics

**Per run** (`totals` and `metrics` in `results.json`):

- **cost**: the last `total_cost_usd` of the process, which is cumulative in stream-json mode. `usage`, `num_turns` and `duration_ms` on each `result` are per turn.
- **API calls, input tokens (fresh, cache read, cache write), output tokens**: from `stream_event` `message_start` and `message_delta`, per model request, summed. `resultUsage` holds the same sums taken from the `result` events.
- **cache ratio** = cache_read / all input.
- **context per call** = input + cache_read + cache_creation; `lastContext` is the final main-thread call. **contextWindow** comes from `modelUsage`.
- **turn time** = the summed `duration_ms`. **wall time** includes the harness's waits.

**Per message** (`score.messages`):

- **addressedFinal**: every expected fact is in a final answer after the message. **addressedAny**: the facts are anywhere in Claude's text, narration included.
- **attributed**: the arm-neutral attribution rubric. Marks, tags and topic ids are removed first. Each fact must be in a final answer, and either:
  - that turn answered only this message, or
  - the fact sits in a paragraph or bullet that also names the fact's subject (`about`).

  This catches a fact that only appears in a reply about something else, or a batch answer that never says which question a number belongs to.
- **checksOk**: the message's own project checks passed. This is where references are really tested: "change that port" must change `server.toml`, "that fee" must change `SHIPPING_FEE`, "Halve that" quoting the nails bubble must change the nails row and nothing else.
- **midTurn**: the message was sent while a turn was running.
- **Arm A only:**
  - **attribution**, from the reply parts as `splitAnswer()`/`assignParts()` build them:
    - `own`: a part only for this message;
    - `grouped`: a marked `<<reply T1,T2>>` part;
    - `shared`: only unmarked text, which replies to every message since the last answer;
    - `other`: only in another message's part;
    - `missing`.
  - **named**: a mark names this message.
  - **inTag**: a tag lists it. Per run there is also `tags` (answers carrying a tag), `badMarks` (marks naming unknown ids) and `badTagIds` (tag entries with made-up ids such as `T1-discount`).
  - **reacted**: the turn answering this message was only a tag reaction (`"react":"✅"`) with no text, which APP_GUIDE allows for small finished requests. `addressedFinal` stays false, because the facts were never stated. The summary also reports "answered or reacted".
- **Blind judge** (`--judge`): one `claude -p` call per run with no tools and its own system prompt.
  - **What it sees:** both arms rendered the same way. User messages appear as B sends them (quotes as `> ` lines). Every main-thread assistant text block appears in order, with `<<reply>>` marks, `<threadline>` tags and topic ids removed. A reaction-only reply appears as "assistant reacted to the user's last message with ✅ (no text)", which is what the user sees.
  - **Re-judging:** `transcriptSha` records what it judged. `--rescore --judge` re-judges only runs whose transcript has changed since. Pass the real `--budget`: rescore checks it against the stored spend.
  - **No blocking:** the judge runs asynchronously, so it doesn't stall the timers of concurrent runs. An earlier synchronous version delayed 5 of 60 timed sends by 4-7.5 s.
  - **What it scores, per message:** `answered` (0-2), `correct` (including whether a reference resolved to the right message), `clear` (0-2), `misattributed`; per run, `corrections_followed`. It gets the expected facts, and the `rubric` of each message that has one, for a `rubric` true or false.
- **Reactions** (the `reactions` set): `judgeRubric`, the share of rubric messages the judge passed; `noOnProposal`, the share of 👎 (❌, 🛑) sent on a reply that asked or proposed something; `noEditAfterNo`, the share of them after which Claude edited no file (Edit, Write, MultiEdit or NotebookEdit on the main thread) before the next message.

**Summary** (`summary.md`), per set:

- Mean ± sd per run for each arm.
- Each difference (every clued arm − B, A − each other clued arm, C − A) as the mean over scenarios of (mean x − mean y), with a 95% interval from a stratified bootstrap (each arm's runs resampled within each scenario, 2,000 times) and a two-sided stratified permutation p-value: arm labels shuffled within each scenario, 5,000 shuffles.
- Besides cost, tokens, context, calls, time, answered and attributed rates, checks and the judge: answered counting reply parts written mid-turn, made-up tag ids, marks naming unknown ids, and asks-again per run.
- A per-scenario table and each clued arm's overhead. `failures` in `results.json` lists every message that missed a fact, an attribution, a check or the judge, with the reply text.

## Coverage: pictures, reactions, /btw, continue

`coverage.ts` runs the features `run.ts` leaves out on `fixture-coverage/` (scenarios in `scenarios-coverage.json`); `coverage-core.ts` is its deterministic half, tested in `tests/unit/coverage-eval.test.ts`. The method and results are in RESULTS.md, under "Coverage of the remaining features" and "The diagram skill and charts".

- **Arms.** `A` clued, `As` clued with the diagram-design skill installed (in the run's project, `.claude/skills/`), `B` plain. Any other label is a variant of the kind its name starts with (`Ac` clued, `As2` with the skill, `Bx` plain) and runs wherever a scenario runs that kind.
- **`--arm-guide ARM=file,…`** gives an arm a guide of its own: the file's text is appended as it is, instead of `frozen/guide.ts`'s `appGuide()`. Each run records its guide's sha and length (`guide`), and `results.json` keeps every arm guide's text under `armGuides`.
- **The skill, counted.** A message's answer used the skill when a tool call between it and the next message loaded it (the Skill tool) or ran its files (`export_png.py`), Claude's or an agent's.
- **The review set** (`--set review`, arm A only) sends asks as `/review` sends them, about the pull request in the file's `prs` (`pr42`: SAVE10 as a percent, with a floor before VAT that a review thread and a failing test point at):
  - **The project** is a git checkout of the PR's branch: the fixture committed on `main`, the PR's head files on its branch. The PR's diff is `git diff main <branch>`.
  - **The parts** are built by `app/review-ask.ts` itself (`diffPart`, `threadParts`, `failureParts`, `wholeParts`), and the note ends with `askNote()`, as `main.ts` adds it. A follow-up attaches nothing and names the question it follows. A draft (`draft`, `draft-comment`) goes aside, forked from the session, with `draftQuestion()` and `DRAFT_NOTE`, as `/btw` does.
  - **Scored:** the facts; whether the ask's tool calls (Claude's and its agents') fetched more of the PR (`gh` at all, `git log`/`show`/`fetch`/`blame`, a `git diff` against a branch or commit, the web); looks at the checkout's files, counted apart (allowed); after `✎ fix it`, the change and that nothing was committed, pushed or posted; a draft as it would be posted (no lead-in, no app marks, at most 1,200 characters). The judge reads the parts each ask attached.
  - **`gh` is denied** in every set, since it would reach GitHub as the machine's user.
- **The summary** compares each clued arm with `B`, and every other clued arm with `A`.

```sh
node --no-warnings eval/coverage.ts --set images --arms A,Ac,As,Asc --arm-guide Ac=g/Ac.txt,Asc=g/Asc.txt --reps 10 --concurrency 5 --model opus --judge --budget 250 --out ~/clued-eval-data/<date>/images-opus
node --no-warnings eval/coverage.ts --rescore DIR1,DIR2 --out DIR3        # one results.json from two invocations
```

**The picture judge** (`picture-judge.ts`, deterministic half in `picture-judge-core.ts`, tested in `tests/unit/picture-judge.test.ts`) looks at the pictures themselves, which the coverage judge reads only as Mermaid source or a caption:

- **What it sees.** Each picture as the user would: a Mermaid block drawn with the app's own look (`app/diagrams.ts`: its theme, background and mmdc), an image as the PNG Claude wrote. It gets the question and what a good answer holds, never the arm, the guide or the tool.
- **`--rate`:** each picture alone, 1-5 for readability, layout, contrast, accuracy and overall.
- **`--pairs ARM:BASE[:maker]`:** each run's picture against the base arm's for the same question (matched by repeat), sides in a seeded order; which is better on each criterion, or the same. `:skill` keeps only the pictures the skill made.
- **`--answers ARM:BASE@scenario`:** whole answers side by side, text and pictures as shown: which serves the user better, and whether each alone would do.
- Calls are cached by content in `<out>/cache/` and logged in `<out>/ledger.jsonl`; `--budget` stops new calls.

```sh
node --no-warnings eval/picture-judge.ts --in DIR[,DIR…] --out DIR --rate --pairs Asc:A:skill --answers Ac:A@img-chart --budget 30
```

**Before a release, not with each PR.** Guide changes for pictures (the diagram skill line, charts) are checked in one pass before a release: the images set on both models, the picture judge and the hard set. The runs, and what passes, are in RESULTS.md, "What the pre-release pass should run" (2026-11-30).

## Visibility: can you see what was answered?

`visibility.ts` re-scores saved runs for a different question: for each message, can you see whether it was answered, by which reply, and what is still open? It runs no sessions. The method and results are in RESULTS.md, under "Can you see what was answered?".

```sh
node --no-warnings eval/visibility.ts --dry                                  # replay and the rules only; no model calls
node --no-warnings eval/visibility.ts --truth-judge --glance --full --budget 3
node --no-warnings eval/visibility.ts --run interleaved-A-r1 --screens --dry  # one run: transcript, marks, screens
node --no-warnings eval/visibility.ts --in eval/results/burst --out eval/results/burst/visibility --truth-judge --glance --full --budget 1.55
```

- **Arm A** replays the recorded stream through the app's own code (`app/claude.ts`, `app/inbox.ts`, `hooks/model.ts`, and `submit`/`onEvent`/`finishTurn` ported from `app/main.ts`). `panelLines()` and `chatLines()` then draw one 120 × 40 screen. **Arm B** draws the same stream as Claude Code's terminal.
  - **Since 2026-11-30 the screen is laid out as `paint()` lays it out:** the 34-column panel (`PANEL_WIDE`) and its divider, the end of the chat 83 columns wide, then the box with its placeholder ("Claude is working…", "Answer Claude: …") and the status line. Before, the panel was 38 columns and the chat had no box under it.
  - **A message is Claude's once Claude Code takes it in,** as the app knows from `--replay-user-messages`. The recordings have no echoes, so the replay takes one in as `run.ts`'s ask-again does: at once when Claude is idle, with Claude's next main-thread tool result while it works, and after a result the first one still waiting. Until then it shows in queue (`⏸ queued`), and a reply written before it is taken in stays with the earlier message.
- **The deterministic half** (replay, screens, rules, scores) is in `visibility-core.ts`, and `tests/unit/visibility.test.ts` tests it. The model calls, the cache and the summary are in `visibility.ts`.
- **Model calls** (`claude -p`, as the judge above makes them):
  - `--truth-judge`: one Sonnet call per run, for the ground truth;
  - `--glance`: one Haiku call per moment and arm;
  - `--full`: one Haiku call per run, reading the whole chat at the end.

  They run 2 at a time.
- **Budget, ledger and cache.** Every call is logged in `results/visibility/raw/ledger.jsonl`. A call that could pass `--budget` (spent so far plus 1.5 × the dearest call of its kind) is not made. Answers are cached by prompt in `results/visibility/raw/cache/`, so re-scoring costs nothing.
- **Re-reading only what changed.**
  - `--truth-from <results.json>` takes the ground truth from an earlier run (no truth calls).
  - `--readers-from <results.json>` takes readers whose screens didn't change (by default `B glance,B full read`, set with `--readers`) from an earlier run: its `misses` list every pair they got wrong, so every other pair was right. It reproduces the saved scores exactly.
  - `--arms A` makes model calls for arm A only; `--only <file>` glances only the frames listed (lines `<scenario>-<arm>-r<rep> <label>`), such as the ones a change redrew.
- **Inputs and outputs.** `--in` (default `results/hard`) and `--raw` say where the saved runs are; `--out` (default `results/visibility`) is where `results.json` and `summary.md` go. These hold ids, states and scores only, with no transcript text.

## Usability: can a new user do things in clued?

`usability/` drives the real app with an AI user. It asks a different question from the evals above: not how well Claude answers, but whether someone who knows only the top of the README can find their way around clued's screen. The results are in RESULTS.md, under "Usability (2026-11-29)".

```sh
node --no-warnings eval/usability/run.ts --tasks all --reps 5 --size 160x45 --model sonnet --persona developer --concurrency 4 --budget 60 --label sonnet-dev-160x45
node --no-warnings eval/usability/run.ts --tasks b,i --reps 3 --size 100x35 --model opus --persona nontech --label opus-nontech-100x35
node --no-warnings eval/usability/summary.ts                     # the tables, from results.jsonl
```

- **The app** runs as the e2e tests run it (`tests/e2e/harness.ts`): in its own tmux server, with `HOME` in a temp dir, and every opener, clipboard and notifier stubbed. Its Claude is the e2e fake in a scripted mode (`FAKE_USABILITY=1`, `tests/e2e/fake-usability.ts`): deterministic and free. The app keeps its own defaults (a 3-second hold on each message, and a queue while Claude works), as a new user has them.
- **The scenario** (`scenario.ts`) plays ten messages first, as a user types them: a question about the code, the staging port, an agent that reviews the payments module (what it changed is only in its view), a diff of three files, a chart, a long reply, a question back to you (per user or global cache?), a test suite left running in the background, a background agent still migrating a table, and one more answer. The `busy` variant adds a long turn and a message with a typo waiting in queue. `tests/e2e/usability-scenario.test.ts` checks it in CI.
- **The AI user** is `claude -p` (no tools, its own system prompt, no settings, no MCP, no session files), called once per step. It gets:
  - what a visitor sees at the top of the README on GitHub (the tagline, the two paragraphs and the demo animation's description; nothing from "Why clued" down) and a persona: `developer` (uses Claude Code daily) or `nontech` (a product manager, new to terminals, prefers clicking);
  - the task, its own earlier steps (its note, the action and what it did), and the screen from `tmux capture-pane`, with numbered rows, a column ruler, the labels that look clickable with their cells (by glyphs: `↩ reply`, `⛓ chain`, `← back`…), and where the pointer is.

  It answers with one JSON object: a short note, whether it is unsure, and one action: a key, typed text, a click or hover at a label or a cell, a wheel turn, a wait, `done` with an answer, or `give_up`. Up to `--max-steps` (20).
- **Success** is each task's check (`tasks.ts`) on evidence, not the AI's word: what reached the fake Claude (the message's text and the app's hidden note, so a quote is seen), the app's kept board (`~/.clued/sessions/s1.json` in the temp HOME), control requests (`set_model`, `interrupt`), the stubbed browser's log, and the screens. When the loop ends, the harness ends the long turn and waits for held and queued messages to go before it checks. A run that gives up or runs out of steps fails.
- **Metrics** (`core.ts`, tested in `tests/unit/usability.test.ts`): steps; wrong turns (an action after which the screen didn't change, an action the harness couldn't do, a view opened that the task doesn't need, and Esc pressed in the chat or out of such a view; Esc out of a view the task needs is the way back and doesn't count); hesitant steps (the AI's `confused` flag, or words like "not sure", "can't find", "nothing happened" in its note); the AI user's time; cost.
- **Budget.** Every call is logged with its `total_cost_usd` in `<data>/ledger.jsonl`, shared by all invocations on the same `--data`. A call is made only if the spend so far plus 1.5 × the dearest call yet stays under `--budget`.
- **Raw data** goes to `--data` (default `~/clued-eval-data/usability-2026-11-29/`), never into the repo: each run's screens, steps (notes and actions), what reached Claude, the kept state, and `results.jsonl`.

## Caveats

- **The interactive CLI isn't scripted.** B is the same headless `claude -p` stream-json process, standing in for normal Claude Code. The TUI may queue mid-turn messages a little differently.
- **A clean configuration, the same for both arms.** For safety and reproducibility, the runs use:
  - `--setting-sources project,local` in an empty temp dir: no user settings, plugins, hooks or `bypassPermissions`;
  - `--strict-mcp-config` with no servers;
  - `WebFetch` and `WebSearch` disallowed;
  - `CLAUDE*` environment variables dropped, with `CLAUDE_CODE_ENTRYPOINT=sdk-ts` set;
  - `--no-session-persistence`.

  Your real sessions carry a larger system prompt in both arms.
- **Permissions.**
  - **What it takes.** With only `--permission-prompts host`, Claude Code 2.1.331 refused Edit (`permission_denied`) without asking the host. The harness adds `--permission-prompt-tool stdio` and sends an SDK-style `initialize`.
  - **Policy, the same for both arms:** allow file tools inside the project, and Bash unless the command looks like network use. This is a regex, not a sandbox.
- **What A gets that the eval leaves out:** reactions the app has heard, the request and agent views, follow-up turns after background agents, the "write that reply again" retry, and the app's reaction to a tag's `"about"` links. The board logic used here is the frozen `model.ts`.
- **What the rubric can tell.**
  - **Regex hits.** A regex hit means a fact is mentioned, not that the answer is right; checks and the judge cover correctness.
  - **The attribution rubric** is a proxy: a paragraph naming the subject is taken as "the reader can tell". Messages sent while idle are trivially attributed, since their turn answers only them.
  - **The judge** is blind to marks and tags but not to style; A's replies tend to be terser and say "Done:". It is the same model family as the subject.
- **Shuffled order, concurrency 3.** Runs share the machine and the API with each other. Arm order is shuffled per repeat, so this shouldn't bias one arm.
- **Old pilot results.** The 2026-11-25 pilot (`results/pilot`) ran before `freeze.sh` existed, with an older APP_GUIDE (2,870 chars, against 3,423 after your 03:2x REPLY_GUIDE edits). Its numbers aren't comparable with later runs. `--rescore` works on it.
