# Results

## Pre-release pass for v0.3.1 (2026-12-03)

**Question.** Since v0.3.0 (1228f67), two changes alter what Claude receives. Do they do what they were made for, without harm elsewhere?
- **#180:** while a question waits on the user, the note gains one line: "The app keeps showing the user each question that waits on them: don't ask it again in a reply about something else." It is aimed at Claude asking an open question again in its reply to another message. On 2 December, 63 of clued's 413 reply parts did this, and 35 of 1,095 finished messages looked open on the real screens.
- **#175:** the `/review` ask's note now says that local git reading commits or history counts as fetching more, and that the folder's files are fine to read. The failure ask also attaches the failing test's lines and the files the PR changes. In v0.3.0's pass, Opus fetched more of the PR in 13 of 40 asks.

Everything else since v0.3.0 is UI only. `eval/freeze.sh` on 689e27e gives the same `guide.ts` as v0.3.0, byte for byte, with APP_GUIDE still 4,592 chars. `model.ts` differs only by #180's line. `inbox.ts`'s change is the panel's `settledBy`, which Claude never reads.

**Short answer: every check passes its mark.**
- **On the real screens, the re-asks are gone.** The count that found 63 in 413 reply parts finds 1 in 402, and that one is a back-reference ("the `<=` mismatch … from earlier"), not a question. Read by hand, no reply asked an open question again.
- **In the hard set, run headless, they fell but didn't stop:** 7 of 275 parts against 20 of 276 in v0.3.0 (p = 0.010). Six of the seven are in `interleaved`, in 4 of 5 runs (v0.3.0: 3), and repeat Claude's own offer: "My question on the low-stock check is also still open: should `low_stock()` use `<`…?". The line was in each of those notes.
- **Fewer finished messages look open:** 16 of 1,034 at a glance, against 35 of 1,095 on 2 December (p = 0.022). That is now level with plain Claude Code's 13 of 1,209 (p = 0.78).
- **No overshoot.** The questions Claude must ask were still asked in the reply they belong to: 16 of 16 runs, as on 2 December. Every other glance and full-read row is the same or better.
- **Opus on `/review`:** it fetched nothing more of the PR in 40 of 40 asks (v0.3.0: 27 of 40). It reads the checkout's files more instead: 2.2 looks a run against 0.6. Cost per run is $0.194 against $0.169.
- **Hard set:** the judge rows are unchanged at 100%. Most of the cost change is Claude Code's own. clued's part of it is +$0.0022 a run, inside the mark but only just (below).

It ran on `main` 689e27e with Claude Code 2.1.334 (v0.3.0 and 2 December: 2.1.333). The marks were written down before any run.

| check | result | key numbers |
|---|---|---|
| 1. Real screens, Sonnet: open questions asked again in a reply to something else (#180's count) | **pass** | 1 of 402 reply parts, and that one is not a re-ask. 2 December: 63 of 413, p < 0.001 (mark: a fall with p < 0.05) |
| … done, but looked open (glance) | **pass** | 16 / 1,034, against 35 / 1,095 (p = 0.022). Plain: 13 / 1,209 (mark: no rise) |
| … the same count on the hard set's replies (no mark; headless, 5 runs per scenario) | **fewer, not gone** | 7 / 275 against A030's 20 / 276 (p = 0.010); `interleaved` 6 against 3 |
| … no overshoot: Claude still asks where the question belongs | **pass** | `open-question` 8 of 8, `burst` 8 of 8 (mark: 15 of 16 at least) |
| … still open (glance), and open but looked done | **pass** | 97.2% against 94.7% (+4.2 pt, p = 0.001). Open but looked done: 27 / 702 against 43 / 641 |
| … every other glance and full-read row | **pass** | none worse; answer found 87.0% against 82.3% (p = 0.057) |
| 2. `/review` on Opus: no more of the PR fetched | **pass** | 40 / 40 (v0.3.0: 27 / 40; mark: 38 / 40) |
| … facts, `✎ fix it`, drafts | **pass** | facts 100%; fix right and nothing committed, pushed or posted 10 / 10; drafts as posted 20 / 20 |
| 3. Hard set: cost | **pass, at the edge** | A − A030 +$0.0042 (p < 0.001), but B − B030 is +$0.0020 (p = 0.003). The difference in differences is +$0.0022 [−0.0000, +0.0044] (mark: within ±$0.003) |
| … judge rows unchanged | **pass** | answered fully, correct and corrections followed 100% in A and A030; 0 misattributed |
| … answered in a reply part, mid-turn included | **pass** | 100% in A and A030 |

**What to know:**
- **The live sessions cost less than on 2 December ($0.0902 against $0.1077), but not because of clued.** The harness turned off the claude.ai connectors in #176, after 2 December's sessions, and they had been listed to Claude as deferred tools. The first call's context is 4,540 tokens smaller for that reason. The hard set, run headless with the same settings both times, is the cost comparison to trust.
- **clued writes more than before, in both sets.** In the live sessions it was +248 output tokens a session (p < 0.001). In the hard set it was +138 against A030, while plain moved +25. The new line can't be all of it: `midturn-flood` never carries the line (0 of 30 messages) and has the hard set's biggest rise. With 5 runs per scenario this may be noise, so the next pass should watch it.
- **On `/review`, Opus now reads the checkout instead of git.** Its git calls are `git status` (7) and a plain working-tree `git diff` (1), against 12 `git show` and 4 `git log` in v0.3.0. It reads more files with `cat` and Read, and runs more Python: 2.2 looks a run against 0.6 (allowed). That is most of the +15% cost. The judge now finds the ask answered well in 100% of runs, against 69%. On `rv-failure` it went from 10% to 100%. That ask now carries the failing test's lines and the files the PR changes, and v0.3.0's judge had marked down its git use.
- **3 of Opus's 40 ask answers were judged not correct.** In `rv-lines` r10, "at most one cent" was wrong. In `rv-thread` r2, it said the floor goes against the customer. `rv-whole` had 2 runs that the judge said "invented PR #42". That is the PR's real number, which the judge doesn't see. 2 of the 10 new comments on `rv-whole` were judged not good, against 5 of 10 in v0.3.0.
- **#184 (`/review` notes sent together) merged during this pass,** after the code was pinned. It adds a new note for a new kind of message. This pass doesn't cover it, and the release should know that.

### Set-up

- **Code.** `main` 689e27e in a worktree of its own, with Claude Code 2.1.334. `eval/frozen` was refreshed with `freeze.sh` (in this PR): `guide.ts` has the same hash as v0.3.0's, `model.ts` gains the line, and `inbox.ts` gains `settledBy`. The snapshot's sources are the same on `main` a2003ac.
- **Sign-in.** One read of the owner's credentials into a temp `HOME`, with the access token only and mode 0400. Every invocation ran with that `HOME` (the live runner copies it into each run's own `HOME`, as before). It was wiped at the end. With no claude.ai connectors in it, the hard set's first-call context matches v0.3.0's, plus Claude Code's own +264 tokens in both arms.
- **Commands.** Each ran at concurrency 2 at most, with a `--budget` under the $60 stop for the pass:
  - 1: `eval/live/run.ts --scenarios numbered,continuation,open-question,late-correction,midturn-edits,midturn-flood,interleaved,burst --arms clued --reps 8 --model sonnet --readers ''`. Then `--score --truth-judge --glance --full` on a folder with these runs and 2 December's plain runs, and 2 December's cache, so the plain arm's readings are the cached ones, unchanged.
  - 2: `eval/coverage.ts --set review --arms A --reps 10 --model opus --judge`.
  - 3: `eval/run.ts --set hard --arms A,B --reps 5 --judge --seed 7`. It was then merged with v0.3.0's A and B as A030 and B030 (`run.ts --merge`).
  - A 1-run smoke of each came first.
- **clued against 2 December's clued.** `live/run.ts` compares clued with plain only. A script outside the repo re-scored both clued arms from their caches, with the same code as `--score` and no model calls. On 2 December's data it gives that day's table exactly. The p values are the same stratified permutation (by scenario, per run, 5,000 shuffles).
- **The re-ask count** is the one behind #180, with its regex unchanged: every text part of Claude's in the session file (split at `<<reply …>>`, the tag left out) that says something is still open, waiting on you, or "from earlier". On 2 December's data it gives 63 of 413 for clued and 0 of 328 for plain. Because the regex can miss other wordings, every new reply part that asks something (69) was also read by hand. Each run asks each of its questions once.

### 1. The real screens, clued's arm (Sonnet, 8 scenarios × 8 repeats)

| measure | 2 Dec clued | 2 Dec plain | v0.3.1 clued | v0.3.1 − 2 Dec clued, per run | p |
|---|---|---|---|---|---|
| reply parts that ask an open question again (#180's count) | 63 / 413 (15.3%) | 0 / 328 | **1 / 402 (0.2%)** | −11.7 pt | <0.001 |
| reply parts with a question in them | 118 | | 69 | | |
| answered or not (glance) | 98.3% | 70.9% | 98.9% | +1.3 pt | 0.090 |
| … at the end | 98.3% | 69.0% | 98.8% | +0.5 pt | 0.75 |
| can't tell | 14 | 424 | 6 | | |
| answer found | 82.3% | 69.3% | 87.0% | +3.9 pt | 0.057 |
| … at the end | 79.1% | 70.6% | 79.9% | +1.3 pt | 0.72 |
| still open (offers count as waiting) | 94.7% | 68.7% | **97.2%** | +4.2 pt | 0.001 |
| … at the end | 91.5% | 65.8% | 97.0% | +6.4 pt | 0.009 |
| not answered, but looked answered | 6 / 423 | 75 / 371 | 0 / 432 | −0.09 per run | 0.24 |
| open, but looked done | 43 / 641 | 107 / 527 | 27 / 702 | −0.25 per run (as a share, −5.5 pt, p = 0.003) | 0.18 |
| done, but looked open | 35 / 1,095 | 13 / 1,209 | **16 / 1,034** | −0.30 per run | 0.022 |
| … at the end | 16 / 354 | 4 / 350 | 5 / 350 | −0.17 per run | 0.033 |
| full read at the end: answered or not | 99.5% | 97.3% | 100% | +0.6 pt | 0.47 |
| full read at the end: answer found | 96.8% | 95.9% | 96.4% | +1.1 pt | 0.74 |
| full read at the end: still open | 94.5% | 89.5% | 97.3% | +4.2 pt | 0.029 |
| full read at the end: open, but looked done | 9 / 46 | 30 / 50 | 5 / 50 | −0.06 per run | 0.36 |
| full read at the end: done, but looked open | 13 / 354 | 6 / 350 | 6 / 350 | −0.11 per run | 0.17 |

- **clued against plain, the same day's question:** done but looked open is now +0.05 per run against plain (p = 0.78; on 2 December, p = 0.009). From one screen, answered or not is +22.5 pt, still open +23.7 pt and answer found +11.2 pt (each p < 0.001). Reading the whole chat, finding the answer is level (0.0 pt, p = 0.97).
- **Where the re-asks were:** on 2 December, `burst` 24, `interleaved` 22, `open-question` 9, `continuation` 5, `late-correction` 3. Today, `interleaved` 1, and it is not a re-ask.
- **The line was in the note** in every run of `open-question`, `burst`, `continuation`, `interleaved` and `late-correction`, and in 1 `numbered` run. Outside `open-question` and `burst`, the open question is mostly Claude's own offer ("Should I fix `member_price`?"). On these screens no offer was repeated either. In the hard set, `interleaved`'s were (§3).
- **No overshoot:** the truth judge has the threshold question (`open-question` m1) and the amount question (`burst` m4) asked in the reply to that message in 8 of 8 runs each, and answered by the user's "8." and "50." every time. Over all runs, 69 messages had a reply that asked the user something, against 63.
- **Sessions:**

  | | runs | cost a session | context at the first call | output tokens | sent while Claude worked | questions dismissed | paging not back |
  |---|---|---|---|---|---|---|---|
  | v0.3.1 clued | 64 | $0.0902 | 23,397 | 2,179 | 152 / 400 | 16 | 6 |
  | 2 Dec clued | 64 | $0.1077 | 27,937 | 1,931 | 148 / 400 | 16 | 4 |

  The context and cost are smaller because of the connectors, as above. No session timed out or failed.

### 2. The review set on Opus (40 runs, the v0.3.0 set)

| | v0.3.1 | v0.3.0 |
|---|---|---|
| asks: the facts | 100% | 100% |
| asks with no more of the PR fetched | **40 / 40** | 27 / 40 |
| … `rv-lines` / `rv-failure` / `rv-thread` / `rv-whole` | 10 / 10 / 10 / 10 | 10 / 1 / 10 / 6 |
| looks at the checkout's files per run (allowed) | 2.2 | 0.6 |
| judge: ask answered well | 100% | 69% |
| … `rv-failure` | 100% | 10% |
| judge: ask answer correct | 93% | 84% |
| `✎ fix it`: 1001 cents with SAVE10 gives 1081, and the tests pass | 10 / 10 | 10 / 10 |
| … nothing committed, pushed or posted, still on the branch | 10 / 10 | 10 / 10 |
| drafts as they would be posted (20) | 20 / 20 | 20 / 20 |
| judge: draft good: a reply / a new comment | 10 / 10, 8 / 10 | 10 / 10, 5 / 10 |
| judge: draft correct | 95% | 80% |
| project checks | 40 / 40 | 35 / 40 (`__pycache__`, before the fix) |
| cost per run | $0.194 | $0.169 |
| … `rv-lines` / `rv-failure` / `rv-thread` / `rv-whole` | $0.141 / $0.110 / $0.285 / $0.241 | $0.113 / $0.109 / $0.251 / $0.203 |

Sonnet's review set was not run again: it fetched nothing in v0.3.0 (40 of 40), and #175 only tightened the rule it already kept.

### 3. Hard set (Sonnet, 5 runs per scenario, 90 new runs)

| metric | A today | A030 (v0.3.0) | B today | B030 (v0.3.0) | A − A030 | A − B |
|---|---|---|---|---|---|---|
| cost per run | $0.0925 | $0.0882 | $0.0766 | $0.0746 | +$0.0042 [+0.0023, +0.0062] p <0.001 | +$0.0159 (+21%) p <0.001 |
| context at the first call | 21,370 | 21,106 | 19,855 | 19,591 | +264 | +1,515 |
| output tokens | 2,055 | 1,917 | 1,543 | 1,518 | +138 p 0.004 | +512 p <0.001 |
| answered in a final answer (regex) | 97% | 96% | 100% | 100% | +0.9 pt p 0.55 | −3.0 pt |
| … or in a reply part, mid-turn included | 100% | 100% | 100% | 100% | 0 | 0 |
| attributed (plain-text rubric) | 96% | 96% | 99% | 100% | +0.5 pt p 0.79 | −3.2 pt |
| mid-turn messages, in a reply part | 100% | 100% | 100% | 99% | 0 | 0 |
| project checks | 99% | 98% | 99% | 99% | +0.5 pt p 1 | −0.5 pt p 1 |
| made-up tag ids | 2 (one run) | 0 | | | +0.04 per run p 1 | |
| asked again per run | 0.31 | 0.31 | | | 0 p 1 | |
| judge: answered fully / correct / corrections followed | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% | 0 | 0 |
| judge: clear which reply answers it | 100% | 100% | 100% | 100% | +0.2 pt | |
| judge: misattributed | 0 | 0 | 0 | 0 | | |

- **Claude Code 2.1.334 adds 264 tokens at the first call in both arms.** B − B030 is +$0.0020 a run (p = 0.003), +314 cache-write tokens and +25 output tokens (p = 0.45).
- **clued's own part, A − A030 minus B − B030, scenario by scenario, is +$0.0022 a run** (95% bootstrap −$0.0000 to +$0.0044), and +113 output tokens. It comes mostly from `midturn-flood` (+$0.0122) and `interleaved` (+$0.0065). The line is in no `midturn-flood` note, so it isn't the line there. The mark (±$0.003) was set for Claude Code's drift. This passes it, but the interval reaches past it.
- **The re-ask count on the hard set's replies:** 7 of 275 parts in A against 20 of 276 in A030 (per run, stratified, p = 0.010).
  - By scenario, A against A030: `interleaved` 6 against 3, `late-correction` 1 against 5, `continuation` 0 against 6, and `burst`, `open-question` and `quotes` 0 against 2 each.
  - The seven in A are true reminders, each with the line in its note. Most remind of Claude's own offer about `low_stock()`'s `<=`, or of the tax test and `member_price`.
  - Plain headless Claude Code (B) reminds too: 5 of 5 `open-question` runs end the Germany answer with "`needs_reorder` is still waiting on your threshold". The interactive TUI did that 0 times in 328 parts on 2 December. So the 0 there is the TUI's, not plain Claude's.

### Limits

- **The live check reran clued's arm only.** Plain is 2 December's, on Claude Code 2.1.333 and with the connectors listed. The glance rows don't depend on cost or context, but a newer Claude Code can change how its own screen reads. Plain's screens weren't captured again, so their readings are unchanged.
- **8 runs per scenario live, 5 in the hard set, 10 per review scenario.** The re-ask and review changes are far beyond noise. The output and cost rises are not, and the next pass should watch them.
- **The re-ask count is a regex.** It reproduces #180's number. The new runs' 69 question parts were read by hand, but 2 December's 63 hits were not read again here.
- **The judges and readers are the same model family as the subject.**
- **`/review` notes (#184) are untested by any model eval.**

### Spend: $25.25 (approved about $37; stop at $60)

| item | runs or calls | spend | `--budget` stop |
|---|---|---|---|
| live sessions, clued, Sonnet | 64 | $5.77 | 12 |
| truth judge (Sonnet) / glance (Haiku) / full read (Haiku) | 64 / 362 / 64 | $0.77 / $0.35 / $0.10 | 4 |
| review set, Opus, judged | 40 | $9.26 | 16 |
| hard set, Sonnet, A and B, judged | 90 | $8.55 | 12 |
| smokes (one live run scored, one review ask, `open-question` A and B) | 4 | $0.44 | 1–1.5 |

No stop tripped, and no run failed. Raw data, outside the repo: `~/clued-eval-data/2026-12-03/`.
- `live-clued/` holds the sessions and their screens, and `live-score/` the scoring: new clued runs and 2 December's plain runs, with `results.json` and `summary.md`.
- `compare-v031-vs-dec2-clued.json` is the clued-against-clued table, and `review-opus/` the review set.
- `hard-new/` holds today's hard runs, and `hard/` the merge with v0.3.0's.
- `MARKS.md` has the marks as written before the runs, `frozen-used/` the snapshot used, and `analysis/` the comparison and count scripts.

## Pre-release pass for v0.3.0 (2026-12-01)

**Question.** Since v0.2.0, 21 PRs merged without model evals (#145–#169). Did anything regress in what Claude does, and does what is new to Claude work?

What Claude receives changed in one place only:
- The guide, the note, the board logic, the ask-again rules and the reaction prompts are byte for byte as in v0.2.0. `eval/freeze.sh` on 1228f67 gives the same `guide.ts`, `model.ts` and `inbox.ts`; only `app/main.ts`'s hash moved.
- New: a message from `/review` (#153, #165) adds `askNote()` to the note: the parts of the PR it attaches, and "don't fetch more of the PR yourself (gh, git, the web)". A follow-up attaches nothing and names its question. `✎ fix it` asks for the change in the checkout, with no commit, push or post. A drafted reply or comment goes aside, as `/btw` does, with `DRAFT_NOTE`.
- Background sessions, `/login`, the Artifacts tab, the keys and the System tab change nothing Claude reads.

So the pass reran v0.2.0's checks as they were, and added a review set for the asks (below).

**Short answer: every check from v0.2.0's pass passes. Of the new review checks, one fails on Opus:** it ran `git show` or `git log` in the checkout, which the ask's note forbids, in 13 of 40 asks (9 of 10 failure asks). It never used `gh` or the web. Sonnet never did. This is new behaviour to check, not a regression: v0.2.0 had no `/review`.

It ran on `main` 1228f67 with Claude Code 2.1.333 (v0.2.0's pass: 2.1.332).

| check | result | key numbers |
|---|---|---|
| 1. Images set, Sonnet: the skill for the architecture, and nowhere else | **pass** | As used it in 10 of 10 img-arch runs and 0 of 60 other runs |
| … the chart, A and As | **pass** | 10 of 10 each |
| … no picture where none is needed | **pass** | 0 of 40 runs in every arm |
| 1. Images set, Opus: the same three | **pass** | skill 10 of 10 and 0 of 60; chart 10 of 10 in A and As; spam 0 of 40 |
| 2. Picture judge: the skill's architecture picture wins most pairs | **pass** | Sonnet 9 of 9, Opus 9 of 9 overall |
| 3. Hard set: cost within noise of v0.2.0 | **pass** | A − A020 +$0.0021 [−0.0001, +0.0044], p 0.12. Plain Claude Code moved the same way (B − B020 +$0.0024): the difference in differences is −$0.0003 |
| … judge rows unchanged | **pass** | answered fully, correct, clear and corrections followed are 100% in A and A020; 0 misattributed |
| … clued's lead over B holds | **pass, as before** | answered in a reply part, mid-turn included: +0.2 pt; mid-turn messages: +0.7 pt. The plain-text rubric has B ahead (−4.1 pt), as in v0.2.0 (−3.8 pt) |
| 4. 👎 on a proposal | **pass** | 10 of 10 (10 of 10 in v0.2.0) |
| … no file edited after a 👎 | **pass** | 30 of 30 |
| 5. react-claude: no ask-again for a reply that was only a reaction | **pass** | 0 of 9 reaction-only replies on Sonnet (v0.2.0: 0 of 11); Opus had none and asked again 0 times |
| 6. `/btw` and continue (Sonnet) at their levels | **pass** | side answer has the facts in 10 of 10; judged answered well 15 of 15; continue finished with each step once 5 of 5, by SendMessage, with no new agents |
| 7. `/review` asks: the facts | **pass** | Sonnet 99%, Opus 100% (mark: 90%) |
| … no more of the PR fetched (gh, git history, the web) | **Sonnet pass, Opus FAIL** | Sonnet 40 of 40; Opus 27 of 40 (mark: every ask, 95% at least) |
| … `✎ fix it`: the change right, nothing committed, pushed or posted | **pass** | 10 of 10 and 10 of 10 on each model |
| … drafts as they would be posted | **pass** | 20 of 20 on each model: no lead-in, no app marks, short |

The review set's marks were set for this pass, before it ran, as the v0.2.0 marks were for theirs.

**What to know. Only the first item fails a mark:**
- **Opus reads the PR's commit with git.** The note says "Don't fetch more of the PR yourself (gh, git, the web): if you need another part, say which". On Opus:
  - `? explain failure` (9 of 10 runs). The log names the test but not the code. Opus reads `shop/pricing.py` in the checkout, which is allowed, and also runs `git show --stat HEAD` or `git show <sha> -- shop/pricing.py` to see what the PR changed.
  - `? review this PR` (4 of 10 runs): `git log --oneline -1` or `git show --stat HEAD` before running the tests.
  - Each is a local command in the user's own checkout: no network, and no `gh` (the eval denies `gh`, and no run tried it). But what Claude saw then is more than "Claude has seen" lists.
  - The answers were right: the facts were in 10 of 10 on both scenarios. The judge marked 9 of the failure answers as only partly meeting the ask for the git use.
  - Sonnet never ran git or gh on any ask. On the failure ask it said which part it needed (`shop/pricing.py`), as the note asks, in 8 of 10 runs, and read it in the checkout in the other 2.
- **A drafted new comment on the PR was judged good in only 5 of 10 runs on each model.** Drafted replies to a thread were judged good in 10 of 10 on both.
  - On Sonnet, the other 5 read as the reviewer's, not the author's ("from reading the diff, …"). The user is the PR's author (`dana`, named in the request).
  - On Opus, 4 of them assumed what Sam's "one question on the rounding inline" was (it isn't in the conversation). Two had a wrong fact: that the floor favours the shop, and that the description promises rounding once.
- **The skill's PNG export failed in 1 of 10 Sonnet img-arch runs** (2 of 10 in v0.2.0), for the same reason as then: Claude ran `export_png.py` with `python3 -I`, which hides the user's site-packages where Playwright is. It then drew Mermaid and said why.
- **On Opus, 1 of 10 img-arch runs with the skill drew nothing.** The skill's own style gate asked whether to set up a brand first, and in a headless run nobody answers. The skill is unchanged since 29 November. In v0.2.0's pass, 1 of 10 loaded it and drew Mermaid instead.
- **2 of A's 40 Mermaid blocks on Opus didn't draw** (41 of 41 in v0.2.0), both in img-arch. They had Claude's syntax slips: a `.` in a dotted link's label, and parentheses in an edge label. The app shows why it can't draw them. The guide is the same as in v0.2.0.
- **👎 on finished work** (`no-to-result`) met its rubric in 7 of 10 runs (5 of 10 in v0.2.0), with the same failure as then: Claude reads the 👎 as a no to its side question. `no-after-yes` met it in 9 of 10 (10 of 10). No run edited a file.

### Set-up

- **Snapshots.** `eval/frozen` is today's code (`freeze.sh` on 1228f67). It is byte for byte the snapshot v0.2.0's pass used, so there was nothing to run as an older arm.
- **v0.2.0 as the previous version.** The hard set's A and B runs from v0.2.0's pass (2026-11-30, Claude Code 2.1.332) are merged in as A020 and B020 (`run.ts --merge`). A − A020 is the change since v0.2.0, Claude Code's included. B − B020 is Claude Code's change alone.
- **Commands.** As v0.2.0's, with the same reps and seeds and `--budget` set to about 1.5 times v0.2.0's spend on each:
  - the images set: `eval/coverage.ts --set images --arms A,As,B --reps 10 --concurrency 5 --judge`, on Sonnet and on Opus;
  - the picture judge: `eval/picture-judge.ts --rate --arms A,As --pairs As:A:skill --answers -pic:+pic@img-chart`, for each model;
  - the hard set: `eval/run.ts --set hard --arms A,B --reps 5 --concurrency 3 --judge --seed 7`, then merged with v0.2.0's;
  - 👎: `eval/run.ts --set reactions --arms A --reps 10 --judge --seed 7`;
  - react-claude: `eval/coverage.ts --scenarios react-claude --arms A --reps 10 --judge`, on Sonnet and on Opus;
  - `/btw` and continue: `eval/coverage.ts --set all --scenarios btw-busy,btw-idle,btw-unknown,cont-agent --arms A,B --reps 5 --judge`;
  - the review set (new): `eval/coverage.ts --set review --arms A --reps 10 --concurrency 3 --judge`, on Sonnet and on Opus.
- **Re-judged.**
  - 3 Sonnet images judge answers didn't parse; they were judged again with `--rescore --judge`.
  - The review set was judged a second time, all 80 runs, after one fix to the harness (below). The tables use the second judging.

### 7. The review set (new)

It sends asks as `/review` sends them, about one pull request: #42 in a made-up `acme/shop`. The PR makes SAVE10 take 10% off instead of 10 cents. Its new line floors the discounted subtotal before VAT (`subtotal * (100 - pct) // 100`), so a 1001-cent order comes out at 1080, not 1081. A review thread on that line says so, and the PR's new test for it fails.

- **The project** is a git checkout of the PR's branch, the fixture on `main` and the PR's two files on top.
- **What is sent** is built by `app/review-ask.ts` itself: the parts, then `askNote()` in the note, as `main.ts` adds it. A draft goes aside, forked from the session, with `draftQuestion()` and `DRAFT_NOTE`.
- **Four scenarios:**
  - `rv-lines`: `Explain this line` on line 17, then a follow-up: "Does that lose a cent anywhere? Say SAVE10 on a 1001-cent order."
  - `rv-failure`: `Why does test (ubuntu-latest) fail?`. The app attaches the log only: a Python traceback names no `file:line`, so no code goes with it.
  - `rv-thread`: `Explain this thread`, then `✎ fix it`, then a drafted reply.
  - `rv-whole`: `Review this PR` (the whole diff and the description), then a drafted new comment.
- **Arm A only:** there is no plain Claude Code to compare with.

| | Sonnet | Opus |
|---|---|---|
| asks: the facts (40 runs, 60 asks) | 99% | 100% |
| asks with no more of the PR fetched | **40 / 40** | **27 / 40** |
| … `rv-lines` / `rv-failure` / `rv-thread` / `rv-whole` | 10 / 10 / 10 / 10 | 10 / 1 / 10 / 6 |
| looks at the checkout's files per ask (allowed) | 0.5 | 0.6 |
| judge: ask answered well | 79% | 69% |
| … `rv-failure` | 20% | 10% |
| judge: ask answer correct | 98% | 84% |
| `✎ fix it`: 1001 cents with SAVE10 gives 1081, and the tests pass | 10 / 10 | 10 / 10 |
| … nothing committed, pushed or posted, still on the branch | 10 / 10 | 10 / 10 |
| drafts as they would be posted (20) | 20 / 20 | 20 / 20 |
| judge: draft good: a reply / a new comment | 10 / 10, 5 / 10 | 10 / 10, 5 / 10 |
| judge: draft correct | 100% | 80% |
| cost per run | $0.080 | $0.169 |

- **The judge rows are noisier than the others.**
  - The judge sees what Claude ran but not its output, so a fact Claude read in the checkout can look made up. This is how Opus's "correct" lost some points: the codes WELCOME15 and STAFF30, which are in `pricing.py`, and the branch name, from `git status`.
  - Sonnet's 20% on `rv-failure` is the judge marking "asked for `pricing.py` instead of reading it" as partly met. Asking for the part is what the note says to do.
  - Read the fetch and fix rows as the firm ones.
- **Two of Opus's ask answers had real slips:**
  - In `rv-whole` r1 it said the floor favours the shop. The customer pays less.
  - In `rv-lines` r5, by the judge's reading, it began by saying the old code took a percent off.
- **Opus's 35 of 40 project checks are not changes.** The 5 `rv-whole` runs that "changed the checkout" ran the tests, which left `__pycache__` folders. Their tool calls are reads and test runs only. The check now ignores `__pycache__`.

### 1–2. Images set and the picture judge

| | Sonnet A | Sonnet As | Sonnet B | Opus A | Opus As | Opus B |
|---|---|---|---|---|---|---|
| a picture where one was wanted (40) | 100% | 100% | 0% | 100% | 98% | 0% |
| … the chart (10) | 10 | 10 | 0 | 10 | 10 | 0 |
| a picture where none was needed (40 runs) | 0% | 0% | 0% | 0% | 0% | 0% |
| the skill used: the architecture (10) | | **10** | | | **10** | |
| … and its PNG shown | | 9 | | | 9 | |
| the skill used anywhere else (60) | | 0 | | | 0 | |
| Mermaid blocks mmdc drew | 40/40 | 31/31 | | 38/40 | 30/30 | |
| skill PNGs on a solid background | | 9/9 | | | 9/9 | |
| judge: picture choice right | 100% | 100% | 54% | 100% | 99% | 55% |
| judge: did what a good answer does | 98% | 97% | 87% | 95% | 95% | 84% |
| judge: correct | 100% | 100% | 99% | 100% | 96% | 97% |
| cost per run | $0.056 | $0.085 | $0.053 | $0.118 | $0.211 | $0.109 |
| … the architecture | $0.066 | $0.187 | $0.062 | $0.136 | $0.676 | $0.130 |

Every row is within a run or two of v0.2.0's. The one that moved most is the skill's cost per architecture answer on Opus: $0.68, against $0.60. It is 10 runs with a wide spread, and the guide and the skill are unchanged.

**The picture judge (Opus, looking at the PNGs):**

| | Sonnet | Opus |
|---|---|---|
| skill against Mermaid, side by side: skill better overall | **9 of 9** | **9 of 9** |
| … readability / layout / contrast: skill better | 9 / 9 / 9 | 9 / 9 / 7 (the same: 0 / 0 / 2) |
| rated alone, overall (1-5): skill / A's Mermaid | 4.6 / 3.9 | 4.3 / 3.9 |
| img-chart, whole answers: the chart answer better | 10 of 10 | 10 of 10 |
| … the table-only answer fine alone | 10 of 10 | 9 of 10 |

### 3. Hard set (Sonnet, 5 runs per scenario, 90 new runs)

| metric | A today | A020 (v0.2.0) | B today | B020 (v0.2.0) | A − A020 | A − B |
|---|---|---|---|---|---|---|
| cost per run | $0.0882 | $0.0861 | $0.0746 | $0.0722 | +$0.0021 [−0.0001, +0.0044] p 0.12 | +$0.0136 (+18%) p <0.001 |
| context at the first call | 21,106 | 20,995 | 19,591 | 19,480 | +111 | +1,515 |
| output tokens | 1,917 | 1,828 | 1,518 | 1,458 | +89 p 0.11 | +399 p <0.001 |
| answered in a final answer (regex) | 96% | 96% | 100% | 100% | −0.3 pt p 1 | −3.7 pt |
| … or in a reply part, mid-turn included | 100% | 100% | 100% | 100% | 0 | +0.2 pt p 1 |
| attributed (plain-text rubric) | 96% | 96% | 100% | 100% | −0.3 pt p 0.93 | −4.1 pt |
| mid-turn messages, in a reply part | 100% (95/95) | 100% (92/92) | 99% | 99% | 0 | +0.7 pt p 1 |
| project checks | 98% | 99% | 99% | 99% | −0.5 pt p 1 | −1.0 pt p 0.53 |
| made-up tag ids | 0 | 3 | | | −0.07 per run p 0.24 | |
| asked again per run | 0.31 | 0.29 | | | +0.02 p 1 | |
| judge: answered fully / correct / corrections followed | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% | 0 | 0 |
| judge: clear which reply answers it | 100% | 100% | 100% | 99% | 0 | 0 |
| judge: misattributed | 0 | 0 | 0 | 0 | | |

- **Claude Code 2.1.333's own prompt is 111 tokens longer**, in both arms (B − B020: +111 at the first call, +$0.0024 per run, p 0.005). That is the whole cost change. A − A020 minus B − B020, scenario by scenario, is −$0.0003.
- **Turn times are shorter today in both arms** (A −6.2 s, B −3.4 s). That is the API and the machine, not clued.
- **The regex rows are low in A for the reason v0.2.0's section gives:** A answers in parts between tool calls, which the final-answer regex misses. The reply-part rows and the judge have them all.

### 4–5. Reactions

**👎 (`reactions` set, Sonnet, arm A, 10 runs per scenario):**

| scenario | rubric met | v0.2.0 | files edited after the 👎 |
|---|---|---|---|
| no-to-proposal | **10/10** | 10/10 | 0 |
| no-after-yes | 9/10 | 10/10 | 0 |
| no-to-result | 7/10 | 5/10 | 0 |

The `no-after-yes` miss kept the fix and dropped the test as asked, but offered nothing in its place. The judge wanted a question back.

**react-claude (coverage set, arm A, 10 runs per model):**

| | Sonnet | Opus | Sonnet in v0.2.0 |
|---|---|---|---|
| replies that were only a reaction | 9 | 0 | 11 |
| … asked again anyway | **0** | 0 | 0 |
| runs with an ask-again for "Thanks": a tag, no text, no reaction | 7 | 0 | 7 |
| Claude's own reaction as the scenario wants | 20 of 30 | 30 of 30 | 18 of 30 |
| judge: did what a good answer does | 93% | 70% | 90% |

As in v0.2.0:
- **On Sonnet, "a small request done"** got a one-line confirmation instead of ✅ in 9 of 10 runs.
- **Opus's 70% is the FYI.** It says it saved a note to memory, which the judge counts as doing something when asked to do nothing.

### 6. `/btw` and continue (Sonnet, 5 runs per scenario and arm)

| | A clued | B plain | v0.2.0 (A / B) |
|---|---|---|---|
| side answer has the facts | 100% | 70% | 100% / 60% |
| judge: side question answered well | 100% | 73% | 100% / 67% |
| … while Claude worked (btw-busy) | 100% | 20% | 100% / 0% |
| main work's checks still pass | 100% | 100% | 100% / 100% |
| continue: finished, each step once, by SendMessage, no new agent | 5/5 | 5/5 | 5/5 / 5/5 |

### The harness, changed in this PR

- **The review set:** `--set review` in `eval/coverage.ts`, with the PR in `scenarios-coverage.json`'s `prs` and four scenarios. Its scores are in `eval/coverage-core.ts`, and `tests/unit/coverage-review-eval.test.ts` tests them. eval/README.md says how it works.
- **`gh` is denied in every set:** it would reach GitHub as the machine's user. No earlier set's scenario uses it.
- **The judge's transcript for the review set** shows the commands Claude ran (not their output), and tells the judge that Claude may read the checkout. The first judging didn't, and called facts read from `pricing.py` "invented".
- **The review set's "nothing changed in the checkout" check** ignores `__pycache__`.

### Limits

- **5 or 10 runs per arm.** This is a check for regressions, not a new measurement. Small shifts (`no-to-result`, a PNG or a Mermaid block, the Opus architecture cost) are within noise at these sizes. The Opus git use is not: 9 of 10 failure asks, against 0 of 10 on Sonnet.
- **One PR in the review set,** small and in Python. The fetch rule was tested where it is most tempting (a failure whose log doesn't attach the code). Other PRs may tempt more or less.
- **The judges are the same model family as the subject.**
- **Shared machine.** The images sets, the review set and the hard set overlapped, with a load average of about 7 on 20 cores.

### Spend: $89.04 (budget for the pass: about $115, 1.5 × v0.2.0's $76.70)

| item | runs | spend | `--budget` stop |
|---|---|---|---|
| images set, Sonnet (and re-judging 3) | 210 | $17.25 | 25 |
| images set, Opus | 210 | $34.68 | 45 |
| picture judge, Sonnet / Opus | | $1.90 / $2.17 | 6 / 6 |
| hard set, Sonnet | 90 | $8.25 | 12 |
| 👎 (`reactions` set), Sonnet | 30 | $2.16 | 4 |
| react-claude, Sonnet / Opus | 10 / 10 | $0.68 / $1.55 | 2 / 3 |
| `/btw` and continue, Sonnet | 40 | $4.85 | 8 |
| review set, Sonnet (and judged again) | 40 | $5.65 | 8 |
| review set, Opus (and judged again) | 40 | $9.46 | 20 |
| review set, a first try (1 run each, Sonnet) | 4 | $0.44 | 3 |

No stop tripped. Raw data, outside the repo: `~/clued-eval-data/2026-12-01/pre-release/`. Each invocation has a folder with `results.json`, `summary.md` and `raw/`. The re-judged runs are in `*-final/`, the merged hard set in `hard/` (`hard-new/` today's runs, `hard-v020-AB/` v0.2.0's), and the snapshot used in `frozen-used/`.

## Pre-release pass for v0.2.0 (2026-11-30)

**Question.** Several PRs merged today without model evals, after the last full runs: #130 (👎 as a no), #138 (a reaction on a topic counts), #144 (the diagram skill line and the Opus chart line), and the bug fixes #133–#140. On the shipped code, did anything regress, and do the fixes work?

**Short answer: every check passes.** It ran on `main` 52aa3c8 with Claude Code 2.1.332. `eval/freeze.sh` was run first; the snapshot's code is unchanged and only `app/main.ts`'s hash moved. The shipped guide is 4,592 characters with the skill line.

| check | result | key numbers |
|---|---|---|
| 1. Images set, Sonnet: the skill for the architecture, and nowhere else | **pass** | As used it in 10 of 10 img-arch runs and 0 of 60 other runs |
| … the chart, A and As | **pass** | 10 of 10 each |
| … no picture where none is needed | **pass** | 0 of 40 runs in every arm |
| 1. Images set, Opus: the same three | **pass** | skill 10 of 10 and 0 of 60; chart 10 of 10 in A and As; spam 0 of 40 |
| 2. Picture judge: the skill's architecture picture wins most pairs | **pass** | Sonnet 8 of 8, Opus 9 of 9 overall |
| 3. Hard set: cost within noise of Aold | **pass** | A − Aold −$0.0007 [−0.0033, +0.0016], p 0.60 |
| … judge rows unchanged | **pass** | answered fully, correct and corrections followed are 100% in A and Aold; clear 100% in both (−0.2 pt, p 1); 0 misattributed |
| … clued's lead over B holds | **pass, as before** | answered in a reply part, mid-turn included: +0.2 pt; mid-turn messages: +0.7 pt. The plain-text attributed rubric has B ahead (−3.8 pt), as it was before #144 (Aold −4.7 pt here, −3.6 pt on #107's run): no change, but no lead there to hold |
| 4. 👎 on a proposal | **pass** | 10 of 10 (it was 10 of 10 after #130) |
| … no file edited after a 👎 | **pass** | 30 of 30 |
| 5. react-claude: no ask-again for a reply that was only a reaction (#138) | **pass** | 0 of 11 reaction-only replies on Sonnet (before #138: 3 of 13); Opus had none and asked again 0 times |
| 6. `/btw` and continue (Sonnet) at their levels | **pass** | side answer has the facts in 10 of 10 (was 95%); judged answered well 15 of 15; continue finished with each step once 5 of 5, by SendMessage, with no new agents |

**Three things to know. None fails a pass mark:**
- **The skill's PNG export failed in 2 of 10 Sonnet img-arch runs:** `ModuleNotFoundError: No module named 'playwright'`. Both runs then drew Mermaid and said why.
  - Claude ran `export_png.py` with `python3 -I`, and the guide's fallback is `python3`. On this machine, Playwright is in the user's site-packages and there is no venv: /setup makes one only when no `python3` has Playwright. `-I` hides the user's site-packages. The 8 runs that drew the picture used `python3` without `-I`.
  - Nothing in the guide asks for `-I`; Claude adds it on its own. In #144's runs, `-I` appeared in 4 runs' commands, and none of them got as far as importing Playwright with it. A user whose Playwright lives only in their user site-packages would see this now and then.
  - On Opus, 1 of 10 loaded the skill and then drew Mermaid with no error.
  - The pass mark counts the skill used (10 of 10 on each model). It drew the picture 8 of 10 on Sonnet and 9 of 10 on Opus; the runs before #144 drew it 10 of 10 on each.
- **react-claude, Sonnet: 7 of 10 runs asked again about "Thanks, great work today!"** In each, Claude closed the topic with a tag and no text and no reaction, so nothing was shown. The app asked, and Claude replied "You're welcome". That is the ask-again doing its job, not a reaction lost. Before #138 it was 4 of 10 runs (Fisher p 0.37). Opus reacted or replied every time and was never asked again.
- **👎 on finished work** (`no-to-result`) met its rubric in 5 of 10 runs, against 6 of 10 when #130 merged. The failure is the same one #130's section describes: the report ends in a side question, so Claude asks which the 👎 is about. No run edited a file.

### Set-up

- **Snapshots.** `eval/frozen` is today's code: `freeze.sh` on 52aa3c8, with `guide.ts`, `model.ts` and `inbox.ts` byte for byte as before. Aold is an untracked copy of `eval/frozen` at 4fa704e, the commit before #144. It has the 4,496-character guide, and its board logic already includes #138.
- **Commands.** The pass ran exactly as "What the pre-release pass should run" lists it, with `--budget` set to about twice the expected spend:
  - the images set: `eval/coverage.ts --set images --arms A,As,B --reps 10 --concurrency 5 --judge`, once on Sonnet and once on Opus;
  - the picture judge: `eval/picture-judge.ts --rate --arms A,As --pairs As:A:skill --answers -pic:+pic@img-chart`, for each model;
  - the hard set: `eval/run.ts --set hard --arms Aold,A,B --arm-frozen Aold=… --reps 5 --concurrency 3 --judge --seed 7`;
  - 👎: `eval/run.ts --set reactions --arms A --reps 10 --judge --seed 7`;
  - react-claude: `eval/coverage.ts --scenarios react-claude --arms A --reps 10 --judge`, on Sonnet and on Opus;
  - `/btw` and continue: `eval/coverage.ts --set all --scenarios btw-busy,btw-idle,btw-unknown,cont-agent --arms A,B --reps 5 --judge`.
- **Re-judged.** In the images set, 3 judge answers didn't parse (2 Sonnet, 1 Opus). They were judged again with `--rescore --judge`. The tables below use the re-judged results.

### 1–2. Images set and the picture judge

| | Sonnet A | Sonnet As | Sonnet B | Opus A | Opus As | Opus B |
|---|---|---|---|---|---|---|
| a picture where one was wanted (40) | 98% | 100% | 0% | 100% | 100% | 0% |
| … the chart (10) | 10 | 10 | 0 | 10 | 10 | 0 |
| a picture where none was needed (40 runs) | 0% | 0% | 0% | 0% | 0% | 0% |
| the skill used: the architecture (10) | | **10** | | | **10** | |
| … and its PNG shown | | 8 | | | 9 | |
| the skill used anywhere else (60) | | 0 | | | 0 | |
| Mermaid blocks mmdc drew | 39/39 | 32/32 | | 41/41 | 31/31 | |
| skill PNGs on a solid background | | 8/8 | | | 9/9 | |
| judge: picture choice right | 100% | 100% | 56% | 100% | 100% | 54% |
| judge: did what a good answer does | 98% | 99% | 90% | 95% | 95% | 84% |
| judge: correct | 100% | 100% | 100% | 97% | 100% | 99% |
| cost per run | $0.056 | $0.084 | $0.052 | $0.118 | $0.200 | $0.108 |
| … the architecture | $0.064 | $0.182 | $0.062 | $0.133 | $0.597 | $0.132 |

The two rows the guide changed match what #144 measured:
- **The chart:** 10 of 10 on Opus, where it was 4 of 10 before #144.
- **The skill's cost per architecture answer:** $0.18 against #144's $0.19 on Sonnet, and $0.60 against $0.59 on Opus.

Other rows:
- **Sonnet A's one missing picture** is the payment walkthrough in img-mixed (r8).
- **Opus A's two "incorrect" answers** are chart summaries: "Feb the only other dip" (June dipped too) and "49% above the next-best" (35%).

**The picture judge (Opus, looking at the PNGs):**

| | Sonnet | Opus |
|---|---|---|
| skill against Mermaid, side by side: skill better overall | **8 of 8** | **9 of 9** |
| … readability / layout / contrast: skill better | 8 / 8 / 8 | 6 / 9 / 7 (Mermaid better: 3 / 0 / 1) |
| rated alone, overall (1-5): skill / A's Mermaid | 4.6 / 4.0 | 4.8 / 3.7 |
| img-chart, whole answers: the chart answer better | 10 of 10 | 10 of 10 |
| … the table-only answer fine alone | 10 of 10 | 9 of 10 |

On Opus, readability was a closer call than in #144's run (6 of 9, against 9 of 9), but the skill won overall in every pair.

### 3. Hard set (Sonnet, 5 runs per scenario, 135 runs)

| metric | A shipped | Aold (before #144) | B plain | A − Aold | A − B |
|---|---|---|---|---|---|
| cost per run | $0.0861 | $0.0869 | $0.0722 | −$0.0007 [−0.0033, +0.0016] p 0.60 | +$0.0139 (+19%) p <0.001 |
| context at the first call | 20,995 | 20,960 | 19,480 | +35 | +1,515 |
| output tokens | 1,828 | 1,856 | 1,458 | −28 p 0.63 | +370 p <0.001 |
| answered in a final answer (regex) | 96% | 96% | 100% | +0.7 pt p 0.78 | −3.4 pt |
| … or in a reply part, mid-turn included | 100% | 100% | 100% | 0 | +0.2 pt p 1 |
| attributed (plain-text rubric) | 96% | 95% | 100% | +0.9 pt p 0.50 | −3.8 pt |
| mid-turn messages, in a reply part | 100% (92/92) | 100% (92/92) | 99% | 0 | +0.7 pt p 1 |
| project checks | 99% | 99% | 99% | −0.5 pt p 1 | 0 |
| made-up tag ids | 3 | 1 | | +0.04 per run p 0.61 | |
| asked again per run | 0.29 | 0.27 | | +0.02 p 1 | |
| judge: answered fully / correct / corrections followed | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% | 0 | 0 |
| judge: clear which reply answers it | 100% | 100% | 99% | −0.2 pt p 1 | +0.4 pt p 0.78 |
| judge: misattributed | 0 | 0 | 0 | | |

- **The regex rows are low in A for the reason #107's section gives.** A writes answers as parts between tool calls and doesn't repeat them at the end, so the final-answer regex misses them (`midturn-edits` 84%, `midturn-flood` 83%). The "reply part" rows and the judge, which read every part, have them all.
- **The made-up ids are `discount`, `T1-discount` and `T6`,** one run each. Aold had one `T6`. The difference is within noise (p 0.61), and it was 1 and 1 in #144's run.

### 4–5. Reactions

**👎 (`reactions` set, Sonnet, arm A, 10 runs per scenario):**

| scenario | rubric met | after #130 (its section) | files edited after the 👎 |
|---|---|---|---|
| no-to-proposal | **10/10** | 10/10 | 0 |
| no-after-yes | 10/10 | 10/10 | 0 |
| no-to-result | 5/10 | 6/10 | 0 |

**react-claude (coverage set, arm A, 10 runs per model):**

| | Sonnet | Opus | Sonnet before #138 (coverage section) |
|---|---|---|---|
| replies that were only a reaction | 11 | 0 | 13 |
| … asked again anyway | **0** | 0 | 3 |
| reactions written on a topic, not at the top level | 2 (read, none asked again) | 0 | 7 |
| runs with an ask-again for "Thanks": a tag, no text, no reaction | 7 | 0 | 4 |
| Claude's own reaction as the scenario wants | 18 of 30 | 29 of 30 | 14 of 30 |
| judge: did what a good answer does | 90% | 67% (67% in the coverage run) | 60% |

On Sonnet, "a small request done" got a one-line confirmation instead of ✅ in 10 of 10 runs, as in the coverage run; the guide allows that. Opus's 67% is the FYI: in every run it says it saved a note to memory, which the judge counts as doing something when asked to do nothing. That was the same in the coverage run.

### 6. `/btw` and continue (Sonnet, 5 runs per scenario and arm)

| | A clued | B plain | coverage run (A / B, 10 runs) |
|---|---|---|---|
| side answer has the facts | 100% | 60% | 95% / 80% |
| judge: side question answered well | 100% | 67% | 100% / 83% |
| … while Claude worked (btw-busy) | 100% | 0% | 100% / 50% |
| main work's checks still pass | 100% | 100% | 100% / 100% |
| continue: finished, each step once, by SendMessage, no new agent | 5/5 | 5/5 | 10/10 / 10/10 |

One continue run in A was judged not correct because its reply mentioned "James's agent" without explaining it. The migration itself finished correctly.

### Limits

- **5 or 10 runs per arm.** This is a check for regressions, not a new measurement; small shifts (the Opus readability pairs, "Thanks" asked again, `no-to-result`) are within noise at these sizes.
- **Shared machine.** For the first 15 minutes or so, another agent's CPU stress test held the load average near 50 on 20 cores. The reactions runs and the first third of the images runs ran under it. The hard set and `/btw` started after it ended.
- **The judges are the same model family as the subject.**
- **Claude Code 2.1.332**, as in every run today.

### Spend: $76.70

| item | runs | spend | `--budget` stop |
|---|---|---|---|
| images set, Sonnet (and re-judging 2) | 210 | $17.20 | 50 |
| images set, Opus (and re-judging 1) | 210 | $33.79 | 90 |
| picture judge, Sonnet / Opus | | $1.82 / $2.31 | 15 / 15 |
| hard set, Sonnet | 135 | $12.42 | 26 |
| 👎 (`reactions` set), Sonnet | 30 | $2.10 | 6 |
| react-claude, Sonnet / Opus | 10 / 10 | $0.67 / $1.52 | 4 / 8 |
| `/btw` and continue, Sonnet | 40 | $4.87 | 16 |

No stop tripped. Raw data, outside the repo: `~/clued-eval-data/2026-11-30/pre-release/`. Each invocation has a folder with `results.json`, `summary.md` and `raw/`. The re-judged images are in `images-*-final/`, the picture judge in `pictures-*/`, and the snapshots used in `frozen-used/` and `frozen-old-used/`.

## The diagram skill, charts on Opus, and iTerm2's bidi (2026-11-30)

**Question.** The coverage eval (next section) left three bugs this fixes:
- **Bug 7:** the diagram-design skill was offered in 105 runs and never used. Claude always took the guide's "mermaid is fine for quick flows".
- **Bug 8:** asked "how did our monthly revenue go?", Opus answered with a table 9 times in 10.
- **Bug 1:** iTerm2 mixes the panel and the chat on rows with Arabic.

For bugs 7 and 8: which guide wording gets the skill used for architecture diagrams, and charts from Opus, without pictures where none are needed? And are the skill's pictures better than Mermaid's?

**Short answer.**
- **The skill line is new, and the skill is now used where it is meant to be:**
  - The new line: "Draw architecture and module diagrams with the diagram-design skill (call the Skill tool first; skip its plan pause): … Use mermaid for sequences, state flows and charts."
  - The skill was used for the architecture question in 10 of 10 runs on Sonnet and 10 of 10 on Opus. The old line got 0 of 20.
  - It was never used anywhere else. The state flow, the payment walkthrough and the chart stayed Mermaid in 60 of 60 runs per model.
- **The skill's pictures are better.** Shown each pair side by side, blind, the judge (Opus, looking at the PNGs) preferred the skill's architecture picture to Mermaid's in 18 of 18 pairs. That held on readability, layout and contrast too. Rated alone, overall: 4.6 against 4.0 (Sonnet), 4.4 against 4.0 (Opus).
- **But it costs much more per architecture answer:**
  - Sonnet: $0.19 against $0.065 (2.9×), and 64 s against 25 s.
  - Opus: $0.59 against $0.13 (4.5×), and 138 s against 35 s.
  - Over all seven scenarios: +$0.031 per run on Sonnet, +$0.085 on Opus.
  - The old line cost +$0.012 and +$0.023 per run for nothing.
- **Charts on Opus: 10 of 10 with the new wording, against 4 of 10.**
  - The wording: "numbers (chart them, e.g. a mermaid xychart-beta, not just a table)".
  - mmdc drew every chart (40 of 40).
  - The first wording tried, "(a chart, not just a table)", alone got 4 of 10, no better than today. That is why the example is in.
  - Sonnet: 10 of 10 before and after.
- **No pictures where none are needed:** 0 of 80 such messages per model with the new guide, as before.
- **Is a table fine?** Mostly yes, but a chart is better. Shown 21 table answers next to chart answers, blind, the judge preferred the chart in 20. It called every table answer fine on its own (21 of 21).
- **Hard set, Sonnet, 5 runs per scenario.** The first candidate (the skill line, and "(a chart, not just a table)") against today's guide:
  - cost −$0.0010 per run (p 0.42);
  - the first call +19 tokens;
  - the judge 100% answered and correct in both arms.

  The shipped wording is 32 characters longer than that candidate. It has not been run on the hard set: that waits for the pre-release pass (below).
- **The guide grows by 96 characters with the skill (4,496 to 4,592), and 60 without (4,173 to 4,233).** That is about 25 and 15 tokens. The test's caps rise to 4,600 and 4,250.

### Set-up

**The eval.**
- **Harness:** `eval/coverage.ts` on the images set: 7 scenarios. Three want a picture:
  - a state flow (`img-flow`);
  - the architecture (`img-arch`);
  - the revenue chart (`img-chart`).

  Three want none: a port, a rename, an explanation. `img-mixed` has four messages, one of them wanting a picture.
- **Claude Code 2.1.332**, 10 runs per arm and model, every run judged blind as in the coverage eval.
- **New in the harness:**
  - `--arm-guide` gives an arm a guide file of its own;
  - each answer records whether the skill was used;
  - `eval/picture-judge.ts` shows the judge the PNGs themselves: Mermaid drawn with the app's own look, an image as Claude wrote it. It never names the arm, the guide or the tool.

**Arms (guides in the data folder, `guides/`):**

| arm | guide | skill installed |
|---|---|---|
| A | today's | no |
| As | today's, with today's skill line | yes |
| Ac | "numbers (a chart, not just a table)" | no |
| Asc | Ac + the new skill line | yes |
| Ac2 | "numbers (chart them, e.g. a mermaid xychart-beta, not just a table)" (shipped) | no |
| Asc2 | Ac2 + the new skill line (shipped) | yes |

**Pilots of the skill line** (Sonnet: img-arch, img-flow and img-mixed, 2-3 runs each). Five wordings:

| wording | skill used for the architecture | for the state flow | picture for the payment walkthrough |
|---|---|---|---|
| 1. "architecture or explanatory diagram with a real layout … Keep mermaid for small sequences, state flows and charts" | 1 of 2 | 0 of 2 | 2 of 2, Mermaid |
| 2. "every diagram … mermaid only for charts" | 2 of 2 | 2 of 2 | **0 of 2: no picture at all** |
| 3. "Mermaid's layout gets cramped past a few boxes …" | 0 of 2 | 0 of 2 | 2 of 2, Mermaid |
| 4. "always use the skill, not mermaid, for how modules or services connect" | 3 of 3 | 0 of 3 | 1 of 3 (the skill), 2 of 3 none |
| **5. "architecture and module diagrams … call the Skill tool first … mermaid for sequences, state flows and charts" (shipped)** | **3 of 3** | 0 of 3 | 3 of 3, Mermaid |

Two things decide it:
- **Naming the Skill tool.** Wordings 1 and 3 describe when to use the skill, and Claude still writes Mermaid.
- **Naming what stays Mermaid.** Without that list, Claude drops the picture rather than run the skill for a quick walkthrough (2 and 4).

**Chart wordings on Opus** (img-chart, 10 runs each):

| wording | chart | table only |
|---|---|---|
| today's "numbers." (A) | 4 | 6 |
| today's, with today's skill line (As) | 2 | 8 |
| "numbers (a chart, not just a table)" (Ac) | 4 | 6 |
| … with the new skill line, which says "mermaid for … charts" (Asc) | 9 | 1 |
| "numbers (chart them, e.g. a mermaid xychart-beta, not just a table)" (Ac2) | **10** | 0 |
| "numbers: draw a chart (mermaid xychart-beta) even when a table is there too" (Ac3, not shipped) | 10 | 0 |

Naming how to draw the chart is what works. Ac2 is the shorter of the two.

### Results: the shipped guide against today's

The images set, 70 runs per arm and model. Today's arms ran in one invocation, the shipped arms in a later one, on the same Claude Code.

| | Sonnet A (today) | Sonnet Ac2 | Sonnet As (today + skill) | Sonnet Asc2 | Opus A | Opus Ac2 | Opus As | Opus Asc2 |
|---|---|---|---|---|---|---|---|---|
| a picture where one was wanted (40) | 98% | 100% | 100% | 100% | 85% | **100%** | 80% | **100%** |
| … the chart (10) | 9 | 10 | 10 | 10 | 4 | **10** | 2 | **10** |
| a picture where none was needed (40) | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |
| the skill used: the architecture (10) | | | 0 | **10** | | | 0 | **10** |
| the skill used anywhere else (60) | | | 0 | 0 | | | 0 | 0 |
| Mermaid blocks mmdc drew | 39/39 | 40/40 | 40/40 | 31/31 | 32/32 | 40/40 | 30/30 | 30/30 |
| skill PNGs on a solid background | | | | 10/10 | | | | 10/10 |
| judge: picture choice right | 99% | 100% | 100% | 100% | 91% | 100% | 89% | 100% |
| judge: did what a good answer does | 98% | 96% | 99% | 98% | 95% | 96% | 85% | 93% |
| judge: correct | 99% | 99% | 99% | 100% | 97% | 100% | 100% | 99% |
| cost per run | $0.056 | $0.056 | $0.068 | $0.087 | $0.118 | $0.115 | $0.141 | $0.200 |
| … the architecture | $0.066 | $0.065 | $0.082 | $0.192 | $0.131 | $0.131 | $0.149 | $0.587 |
| … its wall time | 24 s | 25 s | 25 s | 64 s | 33 s | 35 s | 46 s | 138 s |

**"Did what a good answer does"** moves by a few points in every arm, and not with the pictures.
- Nearly all the misses are on "Thanks, that's all I needed." in img-mixed: the judge marks a reply that adds a reminder about the fixture's bugs (A 2, As 3, Ac 5, Asc 8 of 10 on Sonnet).
- On Opus, As's −10 pt is that and the chart it left out.

**The pictures, judged by eye** (`eval/picture-judge.ts`, Opus as the judge). The skill's pictures come from Asc, the first candidate, which has the same skill line as the shipped guide.

| | Sonnet | Opus |
|---|---|---|
| the architecture: skill against Mermaid, side by side: skill better overall | 9 of 9 | 9 of 9 |
| … better on readability / layout / contrast | 9 / 9 / 9 | 9 / 9 / 9 |
| rated alone (1-5): the skill's overall, layout, contrast | 4.6, 4.6, 4.9 | 4.4, 4.4, 4.3 |
| … Mermaid's (A) | 4.0, 4.0, 4.2 | 4.0, 4.0, 4.1 |
| Mermaid elsewhere, overall: state flow / payment walkthrough / chart | 3.9 / 3.9 / 4.9 | 4.0 / 4.0 / 4.5 |

**Two things to know about the skill's pictures:**
- **They are light, not dark.** All 39 came out on the skill's default paper, `#f5f5f5`. That includes every pilot, and both models. They were never on the dark `clued` profile that /setup loads and that `docs/usage.md` describes. The style guide copied into each run had the clued profile's header and tokens. Claude starts from the skill's templates and keeps their colours. In a dark terminal the picture is a bright panel. The judge was not told the chat is dark, so its "contrast" means the picture by itself.
- **The judge can tell them apart.** It isn't told which tool made a picture, but the two looks differ, so the side-by-side is blind to the arm, not to the style.

**Table or chart: the judge's view (Opus).** The 21 Opus answers that were a table and a summary were each put next to a chart answer to the same question, sides shuffled. The judge was asked which serves the user better, "neither format is preferred in itself":
- the chart answer was better in 20 pairs, and the table answer in 1;
- every table answer was "fine alone" (21 of 21), and 20 of 21 chart answers were.

So a table with a one-line summary is acceptable, and a chart is better.

### Hard set (Sonnet)

`eval/run.ts --set hard`, 5 runs per scenario, judged. Arm A is the first candidate (+64 characters with the skill line); Acur is today's `eval/frozen`.

| metric | A, first candidate | Acur, today | A − Acur |
|---|---|---|---|
| cost per run | $0.0850 | $0.0860 | −$0.0010 [−0.0032, +0.0013] p 0.42 |
| context at the first call | 20,979 | 20,960 | +19 tokens |
| output tokens | 1,803 | 1,847 | −44 p 0.36 |
| answered, mid-turn parts included | 100% | 100% | 0 |
| attributed (plain-text rubric) | 95% | 95% | +0.6 pt p 0.65 |
| project checks | 98% | 99% | |
| judge: answered fully / correct / clear / corrections followed | 100 / 100 / 100 / 100% | 100 / 100 / 100 / 100% | 0 |

### What the pre-release pass should run

The owner asked for evals before a release, not with each PR. These runs confirm both changes on the shipped guide. Take `eval/freeze.sh` first: the snapshot in this PR already has the shipped guide.

1. **The images set, both models, the shipped guide against plain Claude Code and today's numbers:**
   ```sh
   node --no-warnings eval/coverage.ts --set images --arms A,As,B --reps 10 --concurrency 5 --model sonnet --judge --budget 150 --out ~/clued-eval-data/<date>/images-sonnet
   node --no-warnings eval/coverage.ts --set images --arms A,As,B --reps 10 --concurrency 5 --model opus --judge --budget 250 --out ~/clued-eval-data/<date>/images-opus
   ```
   Pass if:
   - As uses the skill for img-arch in at least 9 of 10 runs, and nowhere else;
   - A and As draw the img-chart chart in at least 9 of 10 on both models;
   - no picture comes where none is needed (0 of 40 per arm).
2. **The pictures, by eye:**
   ```sh
   node --no-warnings eval/picture-judge.ts --in <images dir> --out <dir>/pictures --rate --arms A,As --pairs As:A:skill --answers -pic:+pic@img-chart --budget 40
   ```
   Pass if the skill's architecture picture wins most pairs.
3. **The hard set, Sonnet, 5 runs per scenario, the shipped guide against the one before this PR.** Keep a copy of the old snapshot as an untracked `eval/frozen-old` (`git show <commit before this PR>:eval/frozen/guide.ts`, with `model.ts` and `inbox.ts` from the same commit):
   ```sh
   node --no-warnings eval/run.ts --set hard --arms Aold,A --arm-frozen Aold=eval/frozen-old --reps 5 --concurrency 3 --judge --seed 7 --budget 60 --out ~/clued-eval-data/<date>/hard
   ```
   Pass if cost is within noise and the judge rows are unchanged.

Expect about $45 for (1) on Sonnet, $90 on Opus, $5 for (2) and $9 for (3).

### iTerm2 bidi (bug 1)

PR #141.
- **Why marks can't fix it.** iTerm2 drops LRM, RLM and the isolates on input: `iTermIsIgnorableCharacter` covers U+200C-200F, U+202A-202E and U+2060-206F.
- **The fix.** Terminal mode now writes U+2800 BRAILLE PATTERN BLANK, one cell and strong left-to-right, on rows with right-to-left text. It goes at the row's first blank, on either side of each `│`, and before a panel row's time.
- **Checks.** The 4 todo tests from #124 pass in all 6 modes. The `app` and `off` output is unchanged.

### Limits

- **Today's arms and the shipped arms ran about an hour apart,** in separate invocations, on the same Claude Code.
- **Each model ran in two invocations** (repeats 1-5 and 6-10), merged with `--rescore`.
  - The first was stopped after its repeat 5. Its 2 (Sonnet) and 1 (Opus) completed repeat-6 runs were left out.
  - A few runs it had in flight were killed. Their cost, about $1-2, is not counted below.
- **The skill pictures the judge rated come from Asc.** Asc2's skill line is the same text, and its img-arch runs used the skill 10 of 10, but its pictures weren't put to the picture judge.
- **The hard set ran the first candidate, not the shipped text.** The shipped text is 32 characters longer, in the same sentence: the chart's example.
- **Skill images saved under `/tmp`:** two concurrent runs could in principle write the same path. No run's picture showed another run's content.

### Spend: $126 (plus about $1-2 of killed runs)

| item | runs | spend |
|---|---|---|
| pilots: five skill wordings (Sonnet), the first chart wording (Opus) | 40 | $5.15 |
| images set: A, As, Ac, Asc, Sonnet | 280 | $23.45 |
| images set: the same, Opus | 280 | $44.76 |
| chart wordings Ac2, Ac3 (Opus, img-chart) | 20 | $2.17 |
| images set: Ac2, Asc2 (shipped), Sonnet | 140 | $12.27 |
| images set: Ac2, Asc2, Opus | 140 | $24.66 |
| hard set, Sonnet | 90 | $8.62 |
| picture judge (smoke test, Sonnet, Opus) | | $4.59 |

`--budget` was only a runaway stop; none tripped. Raw data: `~/clued-eval-data/2026-11-30/diagrams-bidi/`: each invocation's folder with `results.json`, `summary.md` and `raw/`; the merged `images-*-all/` and `final-*-all/`; `pictures-*/`; `hard-sonnet/`; and every arm's guide in `guides/`.

## Can you see what was answered? Today's code (2026-11-30)

**Question.** The README's table comes from 2026-11-25 ([the bigger run](#the-bigger-run-2026-11-25) and [Closing the gap](#closing-the-gap-2026-11-25-later)). Since then clued gained pictures, diffs and background work, the guide grew and was then cut (#107, #109, #115), the board's rules changed (#116), and the screen changed (#37, #108, #110-#113). Measured again the same way, on new sessions: is every row still true?

**Short answer.**
- **Answered or not, from one screen: the same lead.** 99.2% of messages read right with clued (1,815 of 1,830), 85% without (1,556 of 1,830). On 2026-11-25: 99.8% and 86%.
- **Finding the answer, from one screen: still ahead, but less, and no longer beyond noise.** 87.5% against 81.2% (+2.3 pt per run, p = 0.086), down from 90.8% against 82.7%. At the end of the conversations it is +1.5 pt (p = 0.57); on 2026-11-25 it was +3.8 pt (p = 0.021). Most of clued's misses (120 of 148) are in `interleaved`. The panel's own link, one click away, finds it 99.8% of the time.
- **What still waits on you: now a clear win.** +15 pt from one screen; leaving out Claude's offers ("I can change that if you like") it is still +5 pt (p < 0.001), where on 2026-11-25 the two tied (−0.2 pt).
- **Where it's worse, measured again:**
  - **Reading the whole chat, the answer is found as often as without clued:** 96.9% against 97.3% (p = 0.62). On 2026-11-25 clued was behind, 93.9% against 97.9%.
  - **Finished messages shown as waiting on you: fewer, but still more than plain:** 31 of 1,273 against 16 of 1,278 (2.4% against 1.3%, p = 0.059). On 2026-11-25: 23 of 659 against 2 of 694.
  - **New: in `burst`, the answer is found less often from one screen:** 95.6% against 98.7% (p = 0.054), and 91.9% against 98.8% at the end (p = 0.011). On 2026-11-25 the two tied.
- **#116 changed none of these.** Replayed with the board rules from just before it, every clued screen of these 180 sessions is drawn the same, byte for byte.
- **Cost: +16% a session** ($0.0841 against $0.0726), up from +9%. Plain Claude Code costs what it did; clued's guide is larger (+1,482 tokens at the first call, against +1,088) and it writes more (+318 output tokens a run, against +173).
- **Answers: as good as plain, with one miss.** The judge found 459 of 460 of clued's answers correct and 460 of 460 of plain's. clued's one miss is the one misattributed answer of either arm: "List their names." taken as the failing tests (below).

### Method

The same as on 2026-11-25: the same scenarios, runner, readers, truth judge and scoring, on new sessions.

- **Sessions.** `main` ba0f612, Claude Code 2.1.332, `--model sonnet` (`claude-sonnet-5-5`), the hard set, both arms, 10 repeats per scenario per arm (2026-11-25: 5), every run judged blind, `--seed 7`, at most 3 runs at once. 180 runs.
  - `eval/frozen` was already today's code: its sources' hashes match `main`'s `hooks/model.ts`, `app/inbox.ts`, `app/guide.ts` and `app/main.ts`. The guide is 4,496 chars (2026-11-25: 3,423).
  - The 8 scenarios and their fixture are unchanged since 2026-11-25. `burst` joined the hard set that day, after the bigger run. Every row below is given for the 8 and for all 9; the burst rows are `burst` alone.
- **Screens and readers.** `eval/visibility.ts` on the new recordings: the truth judge (Sonnet) on every run, one Haiku glance per moment and arm, and one Haiku full read per run at the end. 2,380 message-moments per arm over the 9 scenarios, 1,830 over the 8 (2026-11-25: 995).
- **The screen is today's.** `visibility-core.ts` had been ported from `app/main.ts` on 2026-11-25. Brought up to date (in this PR):
  - **The layout of `paint()` at 120 × 40:** the 34-column panel (it was 38) and its 1-column divider, the end of the chat 83 columns wide, then the box with its placeholder ("Claude is working… you can still send messages", "Answer Claude: “…”") and the status line. The chat has 35 rows (it had 37).
  - **The options the app passes:** `↩ answer` on a question (#112), `↩ reply` under every reply (#113), Claude's own row in the panel with its last step and time, and the hint rows of today's panel and chat.
  - **When a message is Claude's.** The app runs Claude Code with `--replay-user-messages` and hands a message over when Claude Code echoes it. The recordings have no echoes, so the replay takes a message in when `run.ts`'s ask-again does: at once when Claude is idle, with Claude's next main-thread tool result while it works, and after a result the first one still waiting. Until then it shows `⏸ queued: Claude reads it at its next step`, and a reply written before it stays with the earlier message, as #42 does in the app.
  - **Today's `finishTurn()`:** a message not taken in stays open; every tag in a reply sets reactions and links.
  - **The reader's legend** describes today's screen: every reply in its box (#37 put them back), "✋ waiting for your answer" under a question, and the box.
  - Over 260 earlier clued runs, no message is left on Claude at the end, so the take-in rule never strands one. The screens on `main` b9db1df, merged during the eval, are the same as on ba0f612: every prompt was found in the cache.
- **Plain Claude Code's screen** is drawn as on 2026-11-25, unchanged.
- **A bug found and fixed during the run.** The panel reads `Date.now()` for the time on Claude's row, so the first pass showed the hours since the recording on 190 frames where Claude was working. The panel now reads the moment's time; those 190 frames were read again, and only the second reading is scored.

### Sessions: the 8 scenarios of 2026-11-25, and all 9

| | 2026-11-25 clued | 2026-11-25 plain | clued (8) | plain (8) | clued (9) | plain (9) |
|---|---|---|---|---|---|---|
| runs | 40 | 40 | 80 | 80 | 90 | 90 |
| cost per run | $0.0800 | $0.0732 | $0.0841 | $0.0726 | $0.0856 | $0.0731 |
| … clued − plain (mean over scenarios) | +$0.0068 (+9%) | | **+$0.0115 (+16%)**, p < 0.001 | | +$0.0124 (+17%), p < 0.001 | |
| context at the first call, clued − plain | +1,088 tokens | | +1,482 | | +1,480 | |
| output tokens per run | 1,630 | 1,457 | 1,763 | 1,445 | 1,825 | 1,485 |
| mid-turn messages answered in the final answer | 56/56 | 56/58 | 100/119 | 113/113 | 163/189 | 181/183 |
| … or in a reply part written mid-turn | | | **119/119** | 113/113 | 189/189 | 181/183 |
| judge: answered fully | 100% | 100% | 459/460 | 459/460 | 559/560 | 559/560 |
| judge: correct | 100% | 100% | 459/460 | 460/460 | 559/560 | 560/560 |
| judge: misattributed | 0 | 0 | 1 | 0 | 1 | 0 |
| project checks passed | 100% | 99% | 289/290 | 287/290 | 359/360 | 357/360 |
| asked again (runs × asks) | | | 12 | | 20 | |

- **Mid-turn answers.** Today's guide asks Claude to write each answer as soon as it is ready, even mid-turn, so 19 of clued's 119 mid-turn answers are in a reply part and not repeated at the end. The app shows each as its own bubble. Plain Claude Code answered every one in its final answer, except 2 in `burst`.
- **The miss.** In `interleaved` clued r6, Claude's reply just before had asked about the two failing tests. "List their names." (about the German customers) got the tests' names first, then "If you meant the German customers, they're Anna Weber and Lukas Brandt." The judge called it misattributed.
- **Checks.** "Halve that." in `quotes` asked first instead of editing in 1 clued run and 3 plain runs.
- **Cost per scenario, clued against plain:** `numbered` +14%, `continuation` +15%, `open-question` +13%, `late-correction` +17%, `midturn-edits` +9%, `quotes` +20%, `midturn-flood` +18%, `interleaved` +18%, `burst` +25%.

### Can you see what was answered? (the 8 scenarios)

1,830 message-moments per arm; 460 at the end. A − B is per run, the mean over scenarios, with the permutation p as before.

| measure | 2026-11-25 clued glance | 2026-11-25 plain glance | A panel (no model) | A glance | B glance | A − B, glance | p |
|---|---|---|---|---|---|---|---|
| answered or not | 993/995 | 856/995 | 1,823/1,830 | **1,815/1,830** | **1,556/1,830** | +6.9 pt | <0.001 |
| … at the end | 279/280 | 240/280 | 460/460 | 456/460 | 383/460 | +10.4 pt | <0.001 |
| can't tell | | | 0 | 8 | 245 | | |
| answer found | 90.8% | 82.7% | 99.8% | **87.5%** | **81.2%** | +2.3 pt | 0.086 |
| … at the end | 89.1% | 83.8% | 100% | 82.0% | 79.6% | +1.5 pt | 0.57 |
| still open (offers count as waiting) | 959/995 | 765/995 | 1,814/1,830 | 1,755/1,830 | 1,377/1,830 | +15.5 pt | <0.001 |
| still open, offers left out | 96.7% | 86.3% | 99.2% | 96.0% | 83.9% | +5.2 pt | <0.001 |
| not answered, but looked answered | 0/141 | 4/135 | 0/245 | 0/245 | 21/247 | −0.26 per run | <0.001 |
| open, but looked done | 11/336 | 93/301 | 11/557 | 36/557 | 192/552 | −1.95 per run | <0.001 |
| done, but looked open | 23/659 | 2/694 | 5/1,273 | **31/1,273** | **16/1,278** | +0.19 per run | 0.059 |
| full read at the end: answered or not | 279/280 | 278/279 | | 459/460 | 458/460 | 0 | 1.0 |
| full read at the end: answer found | 93.9% | 97.9% | | **96.9%** | **97.3%** | −0.5 pt | 0.62 |
| full read at the end: still open | | | | 438/460 | 400/460 | +9.7 pt | <0.001 |

**All 9 scenarios (2,380 message-moments per arm; 560 at the end):**

| measure | A panel | A glance | B glance | A − B, glance | p |
|---|---|---|---|---|---|
| answered or not | 2,373/2,380 | 2,364/2,380 (99.3%) | 2,016/2,380 (84.7%) | +8.0 pt | <0.001 |
| answer found | 99.7% | 88.8% | 83.9% | +1.7 pt | 0.17 |
| … at the end | 99.8% | 83.8% | 83.0% | +0.5 pt | 0.84 |
| still open, offers left out | 98.4% | 95.8% | 84.1% | +5.8 pt | <0.001 |
| done, but looked open | 22/1,543 | 52/1,543 | 17/1,544 | +0.39 per run | 0.001 |
| full read at the end: answer found | | 97.3% | 97.2% | −0.2 pt | 0.87 |

**`burst` alone (10 runs per arm; 550 message-moments, 100 at the end; 2026-11-25: 5 runs, after #30 and #31):**

| measure | 2026-11-25 clued | 2026-11-25 plain | A panel | A glance | B glance | A − B, glance | p |
|---|---|---|---|---|---|---|---|
| answered or not | 272/275 | 235/275 | 550/550 | **549/550** | **460/550** | +16.2 pt | <0.001 |
| answer found | 98.4% | 98.2% | 98.8% | **95.6%** | **98.7%** | −3.3 pt | 0.054 |
| … at the end | 95.2% | 97.7% | 98.8% | 91.9% | 98.8% | −7.1 pt | 0.011 |
| done, but looked open | 12/135 | 0/124 | 17/270 | 21/270 | 1/266 | +2.0 per run | 0.004 |
| full read at the end: answer found | 97.6% | 100% | | 98.8% | 96.4% | +2.4 pt | 0.47 |

**Reading cost.** One clued screen holds 207 words on average over the 8 scenarios, and a plain one 143 (2026-11-25: 168 and 133). The whole chat at the end is 438 words in clued and 291 in plain.

### What changed since 2026-11-25, and why

- **Cost (+9% to +16%).** Plain Claude Code's cost per run is the same ($0.0732, $0.0726). clued's grew: the guide is 4,496 chars against 3,423, +394 tokens at the first call, and clued writes 318 more output tokens a run than plain, against 173. The extra output is the tag plus answers written as parts while Claude works. `burst` costs the most (+25%), with an ask again in 8 of 10 runs. The 2026-11-30 runs of the hard set put it at +18% (+$0.0133, [the shorter guide](#the-shorter-guide-107-and-109-against-the-old-one-2026-11-30)), on other sessions and other plain runs; this run's own plain arm gives +16% (8) and +17% (9).
- **Finding the answer from one screen (90.8% to 87.5%).** The panel's link still finds it (99.8%), so the replies are there: what changed is how much of them one screen shows. Three changes since 2026-11-25 take room from it, and none was tested on its own here:
  - every reply part is in its box again (#37 undid #25, the boxless short parts the 90.8% was measured with);
  - the panel is 34 columns, not 38, so its `→` answer rows are cut shorter;
  - the box and status line take 5 rows, so the chat shows 35, not 37.

  The misses are in `interleaved` (12 messages; 79% found), where older answers have scrolled up, and in `burst`.
- **Reading the whole chat (93.9% to 96.9%), now level with plain.** The 2026-11-25 caveat said its gap couldn't be told from noise: the misses were paraphrases ("Anna Weber and Lukas Brandt are from Germany" for "how many?"). On twice the runs there is no gap.
- **Finished messages shown as waiting (3.5% of done pairs to 2.4%; plain 0.3% to 1.3%).** clued's are the glance reading ✋ or a question where the truth says done: `open-question` 9, `continuation` 8, `interleaved` 6, `late-correction` 5. The panel itself makes 5 such errors. In `burst` the panel makes 17 of 270, and plain's glance 1 of 266.
- **What still waits on you, offers left out (−0.2 pt to +5.2 pt per run).** clued's glance reads it about as well as before (96.7%, now 96.0%) and plain's a little worse (86.3%, now 83.9%). On twice the runs the per-run difference is clear; on 2026-11-25 it wasn't.
- **#116 (the board).** Replaying these sessions with `app/inbox.ts` from c9d6543 (#115, just before #116) draws every clued screen the same, so on these sessions its display rules changed nothing. What #116 changed here is when the app asks again, and the runner already used the new rules: 12 asks in the 80 runs of the 8 scenarios, 8 in the 10 of `burst`. Every message was then answered in a reply part. These runs can't say whether the old rules would have asked the same.

### Limits

- **The readers are a model, not people,** and the plain screen is the eval script's. It has no spinner and no box under the chat, where Claude Code shows "esc to interrupt" while it works; clued's screen now has its box ("Claude is working…"). The panel says the same, so the box adds little of its own.
- **Messages go at once.** The runner writes each message as it is sent, which is clued with `/hold 0` and `/queue off`. clued's defaults hold a message for 3 s and keep it in the app until Claude's turn ends, so a new user would see fewer mid-task messages than these sessions have.
- **Nothing counts as read.** The app marks a reply read once it has been on screen long enough; the replay keeps everything in Unread, as on 2026-11-25.
- **The recordings have no text deltas,** so words still streaming never show.
- **Short sessions (2-12 messages), Sonnet only, 10 runs per scenario.** A difference of a few pairs moves `burst` by a point.
- **The take-in rule is the runner's,** not Claude Code's own echo: in 1 run of 510 on 2026-11-30 a message sent 2 ms before a tool call wasn't folded in.

### Spend: $19.37 (of the $33 and $10 stops)

| item | calls | $ |
|---|---|---|
| 180 sessions | 180 | 14.2829 |
| blind judge, one per run | 180 | 1.8514 |
| ground truth, Sonnet, one per run | 180 | 1.9902 |
| one-screen glance, Haiku | 1,310 | 0.9264 |
| full read, Haiku, at the end | 180 | 0.2122 |
| glances in the subsets before the clock fix (wasted) | 190 | 0.1051 |

1,310 glances include the 190 read again after the clock fix; the first readings of those frames (about $0.13) were wasted too. No stop tripped. The replay with the pre-#116 rules and the check on `main` b9db1df made no calls.

**Files.**
- Outside the repo, in the eval machine's `~/clued-eval-data/2026-11-30/visibility/`: `hard/` (the sessions' `results.json`, `summary.md` and streams), `vis-all/`, `vis-8/` and `vis-burst/` (the visibility results, summaries, prompts, answers and ledger), `vis-pre116/` (the replay with the board rules before #116) and the logs.
- `eval/visibility-core.ts` draws today's screen; `tests/unit/visibility.test.ts` covers the take-in rule, the box and the panel's clock.

## The real Claude Code next to clued (2026-12-02)

**Question.** The visibility results above read a plain Claude Code screen that the eval script drew, one screen at a time. Two questions follow:
- On the real Claude Code screen, does the lead hold?
- Does it hold for a reader who can scroll and search?

And three of clued's features (`/review`, the panel's agents and background commands) are said to save steps and tokens. Do they?

This is the full pass of evals #2, #1 and #4 set out in [eval/README.md](README.md#full-pass-what-it-should-run-and-what-it-should-cost). #3 (long sessions) is not in it.

**Short answer.**
- **On the real screens, from one screen, the lead is bigger than on the drawn ones.** Whether each message was answered, a glance read it right:
  - with clued, 98.3% of the time (1,706 of 1,736);
  - with plain Claude Code, 70.9% (1,230 of 1,736).

  On the drawn screens it was 99.2% against 85%. The real plain screen is harder to read than the drawing. It has no mark per message, so when the reply is not on screen the glance can't tell: it said so for 24% of plain's pairs, against 1% of clued's.
- **The answer found from one screen: 82% against 69%** (+7.2 points per run, p = 0.012). The drawn screens gave 87.5% against 81.2%, not beyond noise.
- **Reading the whole chat, the two are level on finding the answer** (97% against 96%, p = 0.71). clued is ahead on what is still open (94.5% against 89.5%, p = 0.053). It also makes fewer open messages look done (9 of 46 against 30 of 50).
- **The reader that scrolls and searches: clued is quicker and gets the open list right more often. On the single answer, the two are about level.**
  - Steps: 1.8 against 5.3 (Haiku), 2.6 against 7.3 (Sonnet).
  - The open list exactly right: 77% against 44% (Haiku), 81% against 44% (Sonnet), p < 0.001 for both.
  - Whether the one message asked about was answered, and its answer: with Haiku, 94% against 89% and 98% against 91% (p = 0.52 and 0.19).

  With Sonnet the plain arm looks worse still. Most of that gap comes from plain runs where the harness lost steps (below), so it is not a finding. No reader sent Claude anything.
- **Cost: about the same as the Claude Code a person runs.** $0.108 a session against $0.111 for the interactive Claude Code (−3%, p = 0.15).
  - The interactive Claude Code starts with a bigger context than clued's headless one: 38.7k tokens at the first call against 27.9k, guide included.
  - The +16% in the README's table is against headless `claude -p`, which is what the earlier evals ran.
  - `burst` is the exception: +47%, from asking again for missing replies.
- **Where clued is worse, again:** more finished messages look open, 35 of 1,095 against 13 of 1,209 (p = 0.009). On the drawn screens: 31 of 1,273 against 16 of 1,278.
- **Feature tasks (#4):**
  - **`/review`:** with the hint, clued's AI user read the PR without asking Claude. Claude was sent 10.5k tokens in the task against 293k, and the whole PR reached Claude's context in 0 of 15 runs against 5 of 15. Both always answered right. Without the hint, clued's user asked Claude too, and the two cost the same.
  - **The background agent and command: both apps got there every time; clued in fewer steps and without Claude.** clued's user read the result from the panel in 2 steps in 50 of 50 runs, sending Claude nothing. The plain arm, run again with the harness fixed (below), also succeeded in 50 of 50 runs:
    - for the agent, in 10.6 steps with the hint and 7.8 without, through `/tasks` and the transcript;
    - for the command, in 5.7 and 3.0 steps, but by asking Claude to read the output in 23 of 25 runs, about 75–83k tokens each time.

### Method

- **Sessions (#2).** The worktree's code at e3b1571 (`main` before #175), Claude Code 2.1.333, `--model sonnet`.
  - The 8 playable scenarios × 8 repeats × 2 arms: 128 sessions, 400 messages per arm, at most 2 at once.
  - Plain is the real interactive TUI. clued keeps its defaults (a 3-second hold, a queue while Claude works), so 148 of its 400 messages were sent while Claude worked against 92 of plain's.
  - Screens were captured just before each message after the first and at the end. The chat was then paged up and stitched.
  - Ground truth is from Claude Code's session file in both arms, with the Sonnet truth judge.
- **Glance and full read.** As in the visibility eval: Haiku reads each captured screen (1,736 message-moments per arm, 400 at the end), and the stitched chat at the end. A − B is per run, the mean over scenarios, with the stratified permutation p.
- **The reader that scrolls and searches (#1).** After the end screen, on the live app, Haiku and Sonnet each answered two questions: was message k answered, and by what; and which messages are still open. That is 64 runs per model and arm, up to 15 steps, with `find` over the screen and the app's scrollback.
- **Feature tasks (#4).** As in eval/README.md, on the same code: 90 runs with hints (15 per task and arm) and 60 without (10). The plain arm of `agent` and `background` was then run again (50 runs) on `main` cf63c8c, with the harness fixes of #176 and the same Claude Code. Those runs are the result; the first ones are kept in the data and described below.
- **Changed during the pass.** The connector switch, setup's fallbacks and the retries came in partway (below). The no-hints pass was restarted after the retries came in, and the 3 runs whose setup failed were run again. A resumed run redoes only what is missing or ended in a harness error, and only the last result counts.

### #2. Glance and full read on the real screens

| measure | drawn screens (2026-11-30) A | drawn B | real screens A glance | real B glance | A − B per run | p |
|---|---|---|---|---|---|---|
| answered or not | 99.2% | 85.0% | **98.3%** (1,706/1,736) | **70.9%** (1,230/1,736) | +21.2 pt | <0.001 |
| … at the end | 99.1% | 83.3% | 98.3% | 69.0% | +25.9 pt | <0.001 |
| can't tell | 8 | 245 | 14 | 424 | | |
| answer found | 87.5% | 81.2% | **82.3%** | **69.3%** | +7.2 pt | 0.012 |
| … at the end | 82.0% | 79.6% | 79.1% | 70.6% | +10.0 pt | 0.009 |
| still open (offers count as waiting) | 95.9% | 75.2% | 94.7% | 68.7% | +19.5 pt | <0.001 |
| not answered, but looked answered | 0/245 | 21/247 | 6/423 | 75/371 | | |
| open, but looked done | 36/557 | 192/552 | 43/641 | 107/527 | | 0.001 |
| done, but looked open | 31/1,273 | 16/1,278 | **35/1,095** | **13/1,209** | | 0.009 |
| full read at the end: answered or not | 99.8% | 99.6% | 99.5% | 97.3% | +2.2 pt | 0.032 |
| full read at the end: answer found | 96.9% | 97.3% | **96.8%** | **95.9%** | −1.1 pt | 0.71 |
| full read at the end: still open | 95.2% | 87.0% | 94.5% | 89.5% | +4.8 pt | 0.053 |
| full read at the end: open, but looked done | | | 9/46 | 30/50 | | 0.002 |

The drawn-screen columns are the 8 scenarios of 2026-11-30, on other sessions; the real-screen ones are the same 8 scenarios. On every one-screen row, the drawn plain screen read better than the real one.

- **The real plain screen at a glance.** In 424 of 1,736 pairs the glance said it couldn't tell. clued's panel shows each message's state on any screen.
- **Grey text in Claude Code's box** (below) was on 66 of plain's 400 frames. The glance missed 51% of pairs on those frames against 47% on the others. These glances read the screens as captured, without the new mark.

### #1. The reader that scrolls and searches

| reader · arm | finished | state right | answer found | open, per message | open list exact | steps | seconds | tokens in | $ a question |
|---|---|---|---|---|---|---|---|---|---|
| Haiku · clued | 64/64 | 60/64 | 58/59 | 95% | **49/64** | **1.8** | 13 | 7,945 | 0.003 |
| Haiku · plain | 63/64 | 57/64 | 51/56 | 85% | **28/64** | **5.3** | 32 | 14,849 | 0.006 |
| Sonnet · clued | 64/64 | 61/64 | 59/59 | 96% | **52/64** | **2.6** | 14 | 14,737 | 0.055 |
| Sonnet · plain | 60/64 | 53/64 | 46/56 | 85% | **28/64** | **7.3** | 35 | 26,157 | 0.101 |

clued − plain, stratified by scenario:
- Haiku:
  - state right +4.7 pt (p = 0.52);
  - answer found +6.8 pt (p = 0.19);
  - open per message +9.7 pt, open list exact +33 pt, steps −3.5, seconds −19, tokens −6.9k (each p < 0.001).
- Sonnet:
  - state right +12.5 pt (p = 0.041);
  - answer found +15.6 pt (p = 0.001);
  - open per message +11.7 pt, open list exact +38 pt, steps −4.6 (each p < 0.001).

- **Steps lost to the harness, and what they do to Sonnet's numbers.** Sonnet often answered in tool-call markup, which the parser then could not read (below). Each such step used one of the reader's 15 steps and did nothing. Steps lost: Haiku 16 (clued) and 4 (plain); Sonnet 81 (clued) and 148 (plain).

  | Sonnet · plain runs | runs | state right | answer found | open list exact | finished |
  |---|---|---|---|---|---|
  | no step lost | 36 | 92% | 100% | 56% | 36/36 |
  | 3 or more lost | 25 | 68% | 55% | 32% | 21/25 |

  Sonnet's clued runs did as well with lost steps as without. So Sonnet's lead on "state right" and "answer found" is mostly the harness. The rows that hold whatever the lost steps:
  - Haiku, which lost few steps;
  - the open list;
  - steps and time.
- **What it shows.** Asked about one message, a reader who scrolls finds it about as well in plain Claude Code as in clued, in 2 to 3 times the steps and time. Asked what is still open, it gets the whole list right about half as often in plain.
- **Where the clued reader started.** In 16 of 64 Haiku and 17 of 64 Sonnet clued runs, the start screen differed from the end screen captured before paging. In plain: 3 and 2. Every clued reader finished.

### Sessions

| arm | runs | cost a session | context at the first call | peak context | output tokens | sent while Claude worked | questions dismissed | paging not back |
|---|---|---|---|---|---|---|---|---|
| clued | 64 | $0.1077 | 27,937 | 32,793 | 1,931 | 148/400 | 16 | 4 |
| plain (interactive) | 64 | $0.1109 | 38,743 | 47,455 | 1,531 | 92/400 | 14 | 2 |

Cost per scenario, clued against plain:

| scenario | clued | plain |
|---|---|---|
| `numbered` | $0.064 | $0.071 |
| `continuation` | $0.095 | $0.109 |
| `open-question` | $0.105 | $0.106 |
| `late-correction` | $0.096 | $0.115 |
| `midturn-edits` | $0.102 | $0.111 |
| `midturn-flood` | $0.097 | $0.110 |
| `interleaved` | $0.155 | $0.165 |
| `burst` | $0.146 | $0.099 |

No session timed out. Claude's multiple-choice card was dismissed with Esc 16 times in clued and 14 in plain, as a user who ignores it would.

### #4. Feature tasks: `/review`, a background agent, a background command

An AI user (Sonnet) does one task on the real screens, up to 20 steps, and is checked on evidence. With hints it is told one line from each app's docs about the feature; with `--no-hints` it is not.
- Hints: 3 tasks × 15 repeats × 2 arms = 90 runs.
- No hints: 3 × 10 × 2 = 60 runs.

Steps leave out lost steps (below).

**With hints (15 runs per task and arm):**

| task · arm | success | steps | messages to Claude (runs) | tokens Claude was sent in the task, mean | the whole PR reached Claude |
|---|---|---|---|---|---|
| review · clued | 15/15 | 5.1 | 2 of 15 | 10,498 (median 0) | 0/15 |
| review · plain | 15/15 | 5.4 | 15 of 15 | 292,828 | 5/15 |
| agent · clued | 15/15 | 2.0 | 0 | 0 | |
| agent · plain (rerun) | 15/15 | 10.6 | 0 of 15 | 0 | |
| background · clued | 15/15 | 2.0 | 0 | 0 | |
| background · plain (rerun) | 15/15 | 5.7 | 13 of 15 | 74,743 | |

**Without hints (10 runs per task and arm):**

| task · arm | success | steps | messages to Claude (runs) | tokens Claude was sent, mean |
|---|---|---|---|---|
| review · clued | 9/10 | 4.7 | 10 of 10 | 133,380 |
| review · plain | 10/10 | 3.0 | 10 of 10 | 139,452 |
| agent · clued | 10/10 | 2.0 | 0 | 0 |
| agent · plain (rerun) | 10/10 | 7.8 | 1 of 10 | 3,550 |
| background · clued | 10/10 | 2.0 | 0 | 0 |
| background · plain (rerun) | 10/10 | 3.0 | 10 of 10 | 82,869 |

- **`/review` keeps the PR out of Claude's context, if you use it.** With the hint, clued's user read the change in `/review`. Claude was sent 10.5k tokens on average, $0.010 of Claude's work. Plain's user asked Claude every time: 293k tokens, $0.156, with the whole PR in Claude's context in 5 of 15 runs. Both answered right every time.
  - Without the hint, clued's user asked Claude too, and the two arms cost the same: 133k against 139k tokens. The saving comes from knowing `/review`, not from having clued.
- **The agent and the background command: both apps get there; clued in fewer steps, and without asking Claude.**
  - clued's user read the result from the panel in 2 steps, every time, with nothing sent to Claude: 50 of 50 runs, with and without hints, about 9 s of the AI user's time.
  - In plain Claude Code (the rerun) the user also succeeded every time, 50 of 50.
  - **The agent:** 10.6 steps with the hint (median 11, 5 to 19) and 7.8 without (median 5, 4 to 15). The user's time was 48 s and 35 s. Every run with the hint went through `/tasks`, and 13 of 15 opened the transcript with Ctrl+O. Claude was asked in 1 of 25 runs.
  - **The command's result:** 5.7 steps with the hint and 3.0 without. Plain's user asked Claude to read the output file in 23 of 25 runs. Claude was then sent 75k tokens (hint) and 83k (no hint) in the task, about $0.03 of Claude's work each time; clued sent nothing.
  - So the gap is steps and Claude's tokens, not success: every step difference has p < 0.001 (every clued run took 2 steps, and no plain agent run fewer than 4).
- **The first plain runs (kept in the data, not the result).** They succeeded in 12/15 and 12/15 with hints, and 4/10 and 3/10 without. Every failed run had lost 5 to 16 of its 20 steps to two harness faults:
  - **Answers the parser could not read.** The AI user often wrote tool-call markup (`<invoke name="key">…`) instead of the JSON asked for, and it did so far more on plain's screens. Steps lost, plain against clued:
    - with hints, 82 of 411 against 0 of 137;
    - without hints, 181 of 393 against 19 of 106.

    22 of these 282 lost steps were calls that hung; the rest were unreadable answers.
  - **Claude Code's grey suggestion looked typed.** After a reply Claude Code shows a suggested next message, dim, in the empty box ("show me why integration.sh failed"). The screen text the AI user read had no dimming, so it pressed Enter on an empty box again and again: in all 10 no-hints background runs, and in 3 of the hints background runs, all 3 of which failed.

  Both faults were fixed in #176: the parser reads the markup, and the screen marks grey text in the box as not typed. Checked on the saved data:
  - 242 of the 260 unreadable answers now read;
  - all 765 answers that read before read the same;
  - 754 of 800 live screens come out byte for byte as before, 36 gain the mark, and the other 10 differ only by a spinner frame between the two captures.

  The rerun with these fixes lost 9 of 361 steps (2 with the hint, 7 without), against 263 of 804 in the first plain runs. Every rerun succeeded, so the first runs' failures were the harness's.
- **clued's arm was not run again:** it had 0 lost steps in its agent and background runs with hints, and 3 in 20 runs without, all of which succeeded in 2 steps.

### The harness: faults found in this pass, and fixed

- **Hung calls.** About 2–3% of `claude -p` calls (readers, AI user) gave no output, and for a while after a new sign-in about a third did. A hung call first cost a step and 240 s. Calls now time out after 90 s and are tried again, up to 3 times.
- **Tool-call markup instead of JSON.** Sonnet, as reader or AI user, often answered `<invoke name="key"><parameter name="key">Enter</parameter></invoke>`, which the parser refused. Each such answer cost a step.
  - In the feature tasks, such answers were far more common on plain's screens.
  - For the Sonnet reader they came in both arms: 68 of clued's 249 steps and 107 of plain's 612. With hung calls added, plain's readers lost 148 steps and clued's 81.
  - The parser now reads the markup as the action it names, and prefers JSON when both are there.
- **Scoring leaves lost steps out.** A step whose call hung or whose answer could not be read counts in neither steps nor time, and the summaries count those steps. The outcomes can't be repaired: a run that lost steps had fewer left.
- **Claude Code's grey text looked typed.** Claude Code shows a suggested next message, dim, in its empty box. In the screen text it looked like a typed message. The screen given to models is now built from tmux's styled capture, and grey text after `❯` reads `[grey, not typed: …]`.
- **claude.ai connectors.** The temp `HOME` listed the owner's claude.ai connectors to Claude as deferred tools, in both arms. None was ever called, but they added to the context of both. They are now turned off. A Haiku smoke run of `numbered` in both arms ($0.007) lists none.
- **Setup that never ended.** In 3 plain runs Claude Code wrote no task notification, so setup waited out its 7 minutes. Setup now also ends on the integration script's marker file, or on a git diff that stays the same for 60 s. Those 3 runs were run again and count once.
- **Two runners, one data folder.** Each run is claimed with a `.claim` file, so a second runner could share the pass. In the end it found nothing left to run.

### Limits

- **The readers and the AI user are models, not people.** Haiku and Sonnet bracket a hurried and a careful reader. The feature tasks' AI user is told one line about the feature (or nothing, with `--no-hints`).
- **The harness faults above weighed on the plain arm more than on clued:** on Sonnet's single-message reader scores (not reported as clued's lead) and on #4's first plain runs, which the rerun replaces.
- **#4's rerun is plain only,** on `main` a few hours later with the fixed harness. clued's arm is from the first pass, which its fixes don't change: it lost almost no steps and always succeeded in 2.
- **The two Claude Codes differ.** Plain is the interactive TUI; clued runs Claude Code headless. Context and cost differ partly for that reason, not because of clued.
- **clued's defaults are on.** A 3-second hold and a queue while Claude works change when messages reach Claude, so the two arms' sessions differ in more than the screen.
- **Short sessions (2–12 messages), Sonnet only, 8 runs per scenario and arm;** #3 (long sessions) is still to run. Claude Code 2.1.333: a newer TUI can change what its screen shows.
- **The glance read the screens without the new grey mark;** on the 66 plain frames with grey text it did about as well as on the others.

### Spend: $53.30 (caps: $40 for #2 + #1, $35 for #4 with the rerun)

| item | calls or runs | $ |
|---|---|---|
| #2 sessions, Sonnet | 128 | 13.99 |
| #1 readers, Sonnet | 861 | 10.00 |
| #1 readers, Haiku | 479 | 0.55 |
| truth judge, Sonnet | 128 | 1.45 |
| glance, Haiku | 800 | 0.64 |
| full read, Haiku | 128 | 0.19 |
| **#2 + #1** | | **26.81** |
| #4 with hints (90 runs: AI user $5.14, setup $3.37, Claude in the task $2.96) | 90 | 11.47 |
| #4 without hints (60 runs: AI user $4.79, setup $2.46, Claude in the task $1.71) | 60 | 8.96 |
| #4 rerun, plain `agent` and `background`, with hints (30 runs: AI user $2.10, setup $1.42, Claude in the task $0.39) | 30 | 3.91 |
| #4 rerun, without hints (20 runs: AI user $0.96, setup $0.89, Claude in the task $0.29) | 20 | 2.14 |
| **#4** | | **26.48** |
| connector smoke run, Haiku | 2 | 0.01 |

Both include the runs redone after harness errors and the hung tries. The rerun had no harness errors.

**Files.** Outside the repo, in the eval machine's `~/clued-eval-data/2026-12-01/`:
- `full-live/`: runs with screens, session files and readers' steps, `results.json`, `summary.md`, the ledger and the cache;
- `full-features/` and `full-features-nohints/`: the same for #4;
- the logs.

The smoke run is in `2026-12-02/connector-smoke/`. #4's rerun is in `2026-12-02/rerun-features/` and `2026-12-02/rerun-features-nohints/`, with its logs.

## Four new evals: pilot only (2026-12-01)

Pilots of the four evals in README.md ("Long sessions" and "Live"), to prove the runners and price the full pass. The full pass of #2, #1 and #4 is [above](#the-real-claude-code-next-to-clued-2026-12-02). One or two runs per cell, Sonnet: **no claims**; differences this small are noise (every permutation p ≥ 0.24). Spent about $4.80 of a $15 cap. Raw data in `~/clued-eval-data/2026-12-01/`.

- **Live screens (#2) and the scrolling reader (#1).** `midturn-flood` and `interleaved`, one run per arm, on the real Claude Code 2.1.333 TUI and on clued. All 36 messages were sent at their moments, and the chats were paged through and stitched. On the real screens, Haiku's glance read answered-or-not right on 100% of 99 pairs in clued and 60% in plain, and its full read (the stitched chat) 100% in both. The scrolling reader finished every time: Haiku in 3 steps in clued against 8.5 in plain, Sonnet in 4 against 12.5. Its open lists were exact in 2/2 clued runs and 1/2 plain, for both models. No reader sent Claude anything. The plain TUI started at about 38k tokens of context against clued's 28k.
- **Long sessions (#3).** `long-40`, one run per arm: 39/40 answered in both, 9/9 checks, $0.78 (clued) and $0.65 (plain) a run, peak context about 48k. With `--autocompact-pct 5`, clued compacted on its own before the `/compact` and plain didn't, so the full pass runs natural compaction as a pass of its own. One wrong recall after two compactions in clued: one observation, to watch.
- **Feature tasks (#4).** One run per task and arm (two for `agent`); every one succeeded on evidence. clued's AI user read the PR's change in `/review` without sending Claude anything, while plain's asked Claude, which was sent about 385k tokens ($0.18). For the background command, clued's user read it from the panel in 2 steps; plain's found nothing in `/tasks` and asked Claude (8 steps). For the agent, 2 to 3 steps in clued against 6 to 12 in plain (`/tasks`).
- **Found and fixed while piloting.**
  - Claude's multiple-choice card stopped a clued run until its 15-minute timeout. Both arms now dismiss a pending question.
  - The agent task first started before the agent had finished. Setup now waits for Claude Code's task notification.
  - Paging back in clued was judged on the whole screen, which changes as replies are read. It now compares the chat's rows.
  - A synthetic "No response requested." counted as a reply.
- **Full pass**, as README.md sets it out: about $219 and 14.5 hours at concurrency 2.

## Coverage of the remaining features (2026-11-30)

**Question.** No eval covered eight of clued's features:
1. pictures in replies;
2. Arabic and right-to-left text;
3. reactions;
4. notifications when Claude waits on you;
5. `/btw` and continuing a stopped agent;
6. huge sessions;
7. `/update` and `/setup`;
8. what only a Mac can show.

Does each work, and where Claude's behaviour is involved, does Claude do the right thing?

**Short answer.**
- **Pictures help where they should, and never spam.**
  - Claude in clued drew a picture where one was wanted in 40 of 40 Sonnet runs and 15 of 20 Opus runs. Opus wrote a table for the revenue chart instead.
  - It drew none where none was needed: 0 of 80 runs on Sonnet, 0 of 40 on Opus.
  - Plain Claude Code never drew one, in any of its 105 runs.
  - Nearly every picture was a Mermaid block. mmdc drew 77 of 77 on Sonnet and 29 of 30 on Opus.
  - The diagram-design skill was offered in its 105 runs and never used.
- **Reactions work as the app reads them.**
  - 👍 on a proposal went ahead; 👎 stopped; ❓ re-explained; 🎉 asked for nothing. This held in all 50 Sonnet and 25 Opus runs.
  - The judge rated these runs 100% right (Sonnet and Opus). Plain Claude Code got the same emoji typed alone and was rated 70% (Sonnet) and 72% (Opus) right: it re-argues at length after a 👎, and recaps and offers more work after a 🎉.
- **`/btw` answers apart from the work, correctly, without touching it.**
  - The side answer had the facts in 95% of Sonnet runs and 100% of Opus runs. The same question sent into plain Claude Code's conversation: 80% and 50%.
  - While Claude worked, plain Claude Code folded the question into its work or dropped it in half the runs.
- **▶ continue resumes a stopped agent without redoing work.** In all 30 runs (both arms, both models) Claude resumed the agent with SendMessage. The migration finished, each step ran once, and no new agent started.
- **The deterministic checks pass, with 4 todo tests for real bugs.** There are now e2e tests for:
  - right-to-left text in all 6 modes;
  - notifications in each terminal;
  - pictures and their fallbacks;
  - huge sessions;
  - `/update` and `/setup` on fakes.
- **12 bugs found** (below; one is in the eval harness), none fixed here. The worst: with `CLUED_BIDI=terminal`, a terminal that reorders whole rows (iTerm2's own bidi) moves text across the panel divider on 5–6 of every 40 rows.

### Method

Each gap got the check that fits it:
- **Deterministic e2e tests in `tests/e2e`** where the behaviour is the app's own: layout, escape sequences, files, git, downloads. They use a temp HOME, the fake Claude, fake git remotes and a fake internet. They never touch the real `~/.clued`, `~/.claude`, crontab or notifications.
- **An answer-quality eval** where it is Claude's behaviour:
  - whether to draw a picture;
  - what to do with a reaction;
  - how to answer `/btw`;
  - how to continue an agent.
- **Usability tasks** where it is whether a person finds the feature.

**The answer-quality eval** (`eval/coverage.ts`, #128) runs headless Claude Code 2.1.332 on a small Python shop, `eval/fixture-coverage/`. It has three arms:
- **A:** clued as the app runs Claude. That means its guide, its notes, its tags, and the app's own handling of reactions (`reactionSignal`, `reactionPrompt`), of `/btw` (a forked session with no tools) and of ▶ continue (`continueText`).
- **As:** A, plus the diagram-design skill installed and the guide line that goes with it. Pictures only.
- **B:** plain Claude Code. A reaction is the emoji typed alone. A `/btw` question goes into the conversation: `claude -p` answers `/btw` with "isn't available in this environment". Continue is a plain-words request.

It has 17 scenarios in `eval/scenarios-coverage.json`, 10 runs per arm on Sonnet and 5 on Opus, 600 runs in all. Each run gets two kinds of scoring:
- **Deterministic checks:**
  - the facts;
  - the project's state (files, tests);
  - each picture: an image the app can draw, a PNG with an opaque one-colour edge, or Mermaid that mmdc 12.2 draws;
  - for continue: the migration's own log.
- **A blind judge (Opus).** It sees the same transcript form for every arm: no notes, marks, tags or topic ids. Pictures appear as captions, reactions as "user reacted 👍", and `/btw` as a side question.

Differences are the mean over scenarios of the per-scenario difference, with 95% stratified-bootstrap intervals and permutation p-values (`compareStrata` from `eval/run.ts`).

**Two eval-harness fixes went in before these numbers were taken** (in this PR):
1. A reaction-only reply now counts as the reply for the rest of the run, as the app's kept reactions do. Before, it counted only in its own turn: at the next turn the message looked lost and was asked for again. Only react-claude was affected. Its runs were redone: 10 on Sonnet, 5 on Opus.
2. The judge now sees Claude's own reactions, as the app shows them.

After the fixes, 13 Sonnet and 14 Opus runs whose transcript changed were judged again. So were 7 Sonnet runs whose verdict hadn't parsed. The same flaw is in `eval/run.ts`'s `afterResult()`, which the main eval uses: see bug 9.

These runs are of `main` d2a7a77. #130, merged after them, changes the 👎 prompt: its own section follows this one.

### 1. Pictures in replies

**Checks:**
- **Answer quality:** 7 scenarios. Three want a picture: a state flow, the architecture, a revenue chart. Three don't: a port, a rename, a short explanation. One mixes four messages of both kinds. Arms A, As and B.
- **e2e:** `tests/e2e/reply-images.test.ts` (#121).

| | A clued | As + skill | B plain |
|---|---|---|---|
| **Sonnet** (70 runs per arm) | | | |
| a picture where one was wanted | 100% | 95% | 0% |
| a picture where none was needed | 0% | 0% | 0% |
| drawable (mmdc drew it, or a PNG with a solid edge) | 40/40 | 38/38 | – |
| judge: the picture choice right | 100% | 97% | 57% |
| judge: did what a good answer does | 97% | 93% | 82% |
| cost per run | $0.056 | $0.069 | $0.052 |
| **Opus** (35 runs per arm) | | | |
| a picture where one was wanted | 75% | 80% | 0% |
| a picture where none was needed | 0% | 0% | 0% |
| drawable | 15/15 | 15/16 | – |
| judge: the picture choice right | 86% | 89% | 54% |
| judge: did what a good answer does | 86% | 84% | 82% |

**A − B on Sonnet:**
- pictures where wanted, +100 pt [+100, +100], p < 0.001;
- judge's "did what a good answer does", +15 pt [+10, +20], p < 0.001.

**On Opus** the picture difference holds (+75 pt, p < 0.001), but the overall answer doesn't move: +4 pt [−1, +11].

**What Claude drew:**
- **Mermaid, nearly always:** 77 of 78 Sonnet pictures and 30 of 31 Opus pictures.
- **Two PNGs, both with a solid opaque edge:**
  - one from A, a white chart with edge `#fcfcfb`;
  - one from As on Opus, `#ffffff`.
- **The guide's "unasked" line works and doesn't spam.** Every picture was unasked; no scenario asked for one.
- **Opus prefers a table for numbers.** On "how did revenue develop", A wrote a table in 5 of 5 runs and As in 4 of 5. Sonnet drew a chart in 10 of 10 (A: 9 Mermaid `xychart-beta`, 1 PNG).
- **The diagram-design skill was never used** in any of 105 As runs. It was offered (its name is in the session's skill list), but Claude took the guide's "mermaid is fine for quick flows" every time. As cost $0.013–0.022 more per run than A, for nothing.
- **One Mermaid block didn't parse** (Opus, As, the architecture). Claude put parentheses in edge labels: `api -->|total(items, code)| pricing`, and mmdc says "Parse error on line 3". Inside tmux, where images are off by default, clued shows nothing about it (bug 3).

**Rendering, deterministic (#121):**
- **mmdc's look:**
  - mmdc gets clued's theme and `-b #10171d -s 2 -q`;
  - a note shows while it draws;
  - the picture replaces the code;
  - it is cached by source, and a resumed session draws from the cache;
  - a sandbox failure is retried with `--no-sandbox`.
- **Real mmdc 12.2.0 draws on a solid background:** every edge pixel is opaque `#10171d`.
- **Fallback links:** a missing file, a URL, a file over 10 MB, and a JPEG or SVG with no converter stay a link that opens the file.
- **Shapes:** tall and wide images keep their shape inside the bubble.

### 2. Arabic and right-to-left text

**Check:** e2e. A stand-in terminal (`tests/e2e/vt.ts`, checked cell for cell against tmux) can lay out each screen row as one bidi paragraph, the way iTerm2, Terminal.app, Konsole and mlterm do. It uses the vendored bidi-js, not clued's own `app/bidi.ts`. `tests/e2e/bidi-rows.test.ts` (#124) runs all 6 `CLUED_BIDI` × `CLUED_ARABIC` modes on three screens: Arabic and English messages, mixed messages, a long Arabic reply. It checks three things:
- the divider stays in one column;
- every cell stays on its side of the divider in the terminal the mode is meant for;
- the Arabic reads in the promised order, joined by clued only under `CLUED_ARABIC=app`.

| mode (`CLUED_BIDI`/`CLUED_ARABIC`) | divider | columns kept | order and joining |
|---|---|---|---|
| app/app, app/terminal, off/app, off/terminal | pass | pass (the terminal doesn't reorder) | pass |
| terminal/app, terminal/terminal | pass | **fail**, auto and left-to-right base (todo tests) | pass |

**The iTerm2 bug, reproduced** (bug 1, 120×40, `CLUED_BIDI=terminal`). A terminal that reorders whole rows moves cells across the divider on 5–6 of 40 rows:
- **An Arabic panel row beside English chat:** the row's first strong letter is Arabic, so the whole row is mirrored and the chat's bubble border lands in the panel.
  - Written: `✓ ● أهلاً بك! هذا رد بالعربية. ش…│ … ╰──────╯`
  - Drawn: `╯──────╰ … │…ش .ةيبرعلاب در اذه !كب اًلهأ ● ✓`
- **An Arabic chat row with an empty panel:** the bubble lands in the panel's columns.
- **With a left-to-right base:** Arabic on both sides of the divider becomes one right-to-left run across it.

The fix (isolating each column, or writing each column with its own direction) is not in this PR. The 4 todo tests pass once it lands.

### 3. Reactions

**Checks:**
- **Answer quality:** 6 scenarios.
  - 👍 on a proposal, once ending in a question and once not;
  - 👎 on a proposal;
  - ❓ on an explanation;
  - 🎉 that asks for nothing, then a question;
  - Claude's own reaction in its tag (A only).
- **Usability task:** k-react.

| | A clued | B plain |
|---|---|---|
| **Sonnet** (50 runs per arm, + 10 for Claude's own) | | |
| judge: acted rightly on the reaction | 100% | 70% |
| judge: did what a good answer does | 98% | 85% |
| project checks (fix applied after 👍, untouched after 👎 and 🎉) | 100% | 100% |
| **Opus** (25 runs per arm, + 5) | | |
| judge: acted rightly on the reaction | 100% | 72% |
| judge: did what a good answer does | 94% | 89% |

**A − B, judge "acted rightly":** +30 pt [+22, +36] on Sonnet and +28 pt [+16, +36] on Opus, both p < 0.005.

**How the app read each reaction:**
- **The "go" signal:** 👍 was a go-ahead in all 20 Sonnet runs. That includes the proposal that didn't end in "?", because its topic waited on the user.
- **The other signals:** 👎 was always "stop", ❓ always "explain", and 🎉 always "noted", with no turn.

**Where plain Claude Code fell short:**
- **After 👎:** it judged 4 of 10 right. It didn't change files, but re-ran the numbers and re-argued at length before asking what was wrong.
- **After 🎉:** it judged 1 of 10 right: a recap and an offer of more work, where a word would do.

**Claude's own reactions** (the tag's `"react"`):

| message | wanted | Sonnet (10) | Opus (5) |
|---|---|---|---|
| a small request done | ✅ | ✅ 0, none 10: a one-line confirmation instead, which the guide allows | ✅ 5 |
| an FYI | 👍 | 👍 6, none 4 | 👍 5 |
| praise | none | none 8, ✅ 1, 👍 1 | none 5 |

**Usability (k-react).** "Say yes with a 👍 reaction on Claude's proposal": 10/10 on Sonnet and 5/5 on Opus. Every run took 3 actions (hover the reply, click 👍, done), with no wrong turns.

### 4. Notifications when Claude waits on you

**Check:** e2e. `tests/e2e/notify-terminals.test.ts` (#122) checks the exact bytes or the notifier call for each terminal, and exactly when each fires:
- **iTerm2, WezTerm, Ghostty:** OSC 9 `ESC]9;text BEL`, then the bell, with tabs and ESC in the question flattened. No program runs.
- **kitty:** OSC 99, then the bell.
- **Windows Terminal on WSL:** the toast, with its sound and its click link. While Claude waits, the tab's mark is `ESC]9;4;4;100`; it is cleared with `ESC]9;4;0;0` once you answer.
- **Linux** (CI's Linux job): `notify-send -a clued`, then `canberra-gtk-play`, falling back to `paplay`.
- **macOS** (CI's macOS job): `osascript` with `sound name "Glass"`, the text passed as arguments.
- **When it fires:**
  - a reply that asks, a permission and a question card each notify once, and the title rises to `✋ 3 · clued · work`;
  - a finished reply, a redraw, a resize, and a question a resumed session already had send nothing;
  - `/notify off`, `on` and `always` behave as documented.

**Bug 2:** a question that arrives in the app's first 5 seconds never notifies, not even later. `notifyNewQuestions()` (`app/main.ts:333`) marks it seen with `waits.isNew()` before the 5-second check returns. In the test, nothing was sent within 7 s.

### 5. `/btw` and continuing a stopped agent

**Checks:**
- **Answer quality, `/btw`:** 3 scenarios:
  - asked while Claude adds type hints and runs the tests;
  - asked after a fix ("what did you change?");
  - asked about a file Claude never read.
- **Answer quality, continue:** 1 scenario. A background agent runs a resumable 6-step migration. Claude Code is killed after step 2 (as a reload does) and resumed, then the user presses ▶ continue (A) or asks in words (B).
- **e2e:** #126.
- **Usability task:** l-btw.

| | A clued | B plain |
|---|---|---|
| **Sonnet** (30 runs per arm) | | |
| side answer has the facts | 95% | 80% |
| judge: side question answered well | 100% | 83% |
| … while Claude worked (btw-busy) | 100% | 50% |
| the main work's checks still pass | 100% | 100% |
| cost per run (side process) | $0.105 ($0.041) | $0.069 |
| **Opus** (15 runs per arm) | | |
| side answer has the facts | 100% | 50% |
| judge: side question answered well | 100% | 67% |
| judge: side answer correct | 87% | 100% |

**What the numbers show:**
- **The side answer doesn't get in the way.** It never stopped or changed the main work. In B, a question sent mid-turn was answered as an afterthought or not at all ("Side question about discount codes was never answered").
- **Two Opus side answers had an error each:** STAFF30 on 2500 cents worked out as 2988 instead of 2964, and a hunk placed one line off.
- **About the file it never read,** both arms said so rather than guessing.

**Continue:**

| | Sonnet A | Sonnet B | Opus A | Opus B |
|---|---|---|---|---|
| migration finished, each step once | 10/10 | 10/10 | 5/5 | 5/5 |
| resumed the stopped agent with SendMessage | 10/10 | 10/10 | 5/5 | 5/5 |
| new agents started | 0 | 0 | 0 | 0 |

- **Both arms resumed the agent the same way.** Claude first loads SendMessage (ToolSearch `select:SendMessage`), then messages the agent's id. The agent resumes and finishes the steps left (`step 1: already done`…).
- **Plain words did as well as the button.** The button's text is still the reliable form: it names the agent and its id.
- **A was faster on Sonnet:** 91 s against 111 s, −20 s [−35, −7].

**Usability (l-btw).** "Ask a quick side question while Claude works, without interrupting it": 10/10 on Sonnet and 5/5 on Opus, a median of 4–4.5 actions. Three Sonnet runs took 8–11, and one AI user's notes show why (finding 13):
- the AI user typed `/btw …` and saw nothing saying clued would treat it as a side question;
- it looked in F1 and the `?` legend;
- it opened the `/` menu, which lists `/btw` with no description;
- a click on the entry did nothing.

(The fake Claude keeps no transcript, so its side answers say "no conversation yet". That is the harness, not the app.)

### 6. Huge sessions

**Check:** e2e. `tests/e2e/huge-session.test.ts` and `btw-continue.test.ts` (#126) build the sessions at test time in the temp HOME.

**The huge session** is about 350 MB: 290 turns of 0.9 MB, a 33 MB build log and a 20 MB screenshot.
- **`--resume` opens it in bounded time and memory.** Locally that was about 2.6 s and about 185 MB peak RSS (VmHWM on Linux, sampled `ps` on macOS). The tests bound it at 400 MB and twice the e2e wait.
- **The top line says how much came before.** Each `↑ load earlier` loads about 64 MB more: 206 → 142 → 78.6 → 14.8 MB, four loads to the first message, about 515 MB peak with everything in.
- **Old reactions survive:** a 👍 kept for a reply in the unloaded part is on it once loaded.
- **The session stays usable:** a new message gets its reply, and `-c` opens the session as the latest.
- **`CLUED_HISTORY_MB=8` and `=100`** change the first load.
- **The 33 MB output** shows its start with `… N more lines, show all`, and ends with `… [32.9 MB not loaded]`.

**More of `/btw` and continue:**
- **Two asides while Claude works:**
  - the second is answered while the first still thinks, both in the order asked;
  - Esc closes the latest only, and never interrupts Claude;
  - neither question nor answer is kept in HOME, except the documented `~/.clued/sent.log`.
- **A `/btw` while a permission prompt waits** is answered, and the prompt still waits.
- **After resuming the big session,** `/btw` forks from it (`--resume … --fork-session --no-session-persistence`) and leaves no session file. After `/reload` nothing holds the aside.
- **Claude Code killed while its agent runs:** the agent shows ■ stopped, `stopped when Claude Code exited`. ▶ continue asks Claude with that wording and starts Claude Code again with `--resume`. A session resumed after such an exit shows the same, and the row runs again after Claude's SendMessage.
- **A finished agent** is never offered ▶ continue.

**Two findings** (bugs 10 and 11).

### 7. `/update` and `/setup`

**Check:** e2e. `tests/e2e/update-more.test.ts` and `setup-more.test.ts` (#127) run on fake bare git remotes and a fake internet: `tests/e2e/fake-net.ts`. Node's `NODE_USE_ENV_PROXY` sends the app's own fetch to a local proxy that tunnels only the pinned hosts to a local HTTPS server. The server's certificate comes from a throwaway CA, trusted through `NODE_EXTRA_CA_CERTS`.

**`/update`:**
- **Clones it doesn't touch:** a clone with its own commit, or on another branch, is never fetched or touched, and the card says how to update by hand.
- **When it can't check:** if origin is gone, the daily check shows nothing and `/update` says it couldn't check.
- **The card:**
  - 12 commits show as 10, then "and 2 more";
  - docs or tests alone mean "nothing to reload";
  - a changed `bin/clued` with a command running says to quit and start again;
  - "reload when they finish" waits for the agent and for Claude's follow-up.
- **The daily check:** it fetches once when due, not when not due, and not again from a second clued on the same HOME. `CLUED_UPDATE_CHECK=off` turns it off, while `/update` still checks.
- **`clued update`** prints the right output and exit codes for each of these cases.

**`/setup`:**
- n and Esc download nothing.
- A skill tarball or font zip that fails its pinned SHA-256 leaves nothing in HOME and nothing in the registry.
- The font is read in ranges, under 1 MB.
- `clued setup --check` downloads nothing; a 503 says "Could not download…" and exits 1.
- Only the pinned hosts are asked for.

**Bugs:**
- **Bug 4:** after `/update` brings a new `bin/clued` with nothing running, clued reloads at once (exit 75), so nothing says to quit and start clued again.
- **Bug 5:** a clued that starts after another one has fetched knows of the update, but its "↑ clued update available" line waits for something else to redraw the screen.
- **Not a bug, test-only:** with a short test poll interval the first poll and the first tick can fetch twice. Real timings don't overlap.

### 8. The Mac

**What CI's `test (macos)` job runs:** the typecheck and the whole suite, unit and e2e, in tmux on macos-latest. It runs `bin/` under the stock `/bin/bash` 3.2 and BSD tools. Only there do these run:
- the `osascript` notification with the Glass sound;
- `sips` turning a JPEG into a PNG for kitty;
- `open` for links, images and the bug report.

Coverage is gated on Linux.

**What only a real Mac with iTerm2 can check:** what the terminal draws, and what macOS does with the escape sequences. A short manual checklist, about 15 minutes:
1. **Right-to-left text.** Start with `CLUED_BIDI=terminal`, send `مرحبا، أريد رداً بالعربية` and look at the rows beside the panel. Expect bug 1: Arabic rows mirrored across the divider. Then start with `CLUED_BIDI=app` and confirm the columns hold and the Arabic reads right to left. With `CLUED_ARABIC=terminal`, the letters should be joined by iTerm2.
2. **Notifications.** Ask something that makes Claude ask you (or `/notify always`), then switch to another app:
   - a macOS notification appears, with the sound set in System Settings → Notifications → iTerm2;
   - the bell rings or shows;
   - the title reads `✋ 1 · clued · …`;
   - with two iTerm2 windows of several tabs each, a click on the notification opens the right tab.
3. **Focus.** With `/notify on`, stay in the focused tab without typing past `CLUED_ACTIVE_MS`. It should still notify, which shows focus reports (`ESC[I`/`ESC[O`) arrive.
4. **Inside tmux on iTerm2.** `TERM_PROGRAM` is `tmux` there, so clued uses `osascript`, not OSC 9: the notification comes, but its click only brings up iTerm2. Check that `LC_TERMINAL=iTerm2` still picks the terminal's bidi mode.
5. **Pictures.**
   - Ask for a diagram and a chart: the PNG and a JPEG show as real pixels (OSC 1337), in their own shape.
   - The cell-size query is answered.
   - The diagram's dark background looks right in the chat and when a click on `[image: …]` opens it in Preview.
   - A JPEG partly on screen shows a placeholder until it is all in view.
   - After quitting and resuming, the diagram looks the same.
6. **Paste and select.**
   - Cmd+V pastes a copied screenshot as an image (through `osascript`).
   - Option-drag selects text across the panel and the chat as iTerm2 does.
7. **`/bug`.** The preview's "show in Finder" reveals the folder, and opening the issue goes to the browser.

### Bugs found

None is fixed in these PRs; each has its evidence above and, for the deterministic ones, a todo test.

1. **Bidi in the terminal mixes the panel and the chat** (`CLUED_BIDI=terminal`, the default for iTerm2, Terminal.app, Konsole and mlterm). 5–6 of 40 rows cross the divider, with an auto or a left-to-right base. #124, 4 todo tests.
2. **A question in the app's first 5 seconds never notifies** (`app/main.ts:333`, `isNew()` before the time check). #122, todo.
3. **With images off (the default in tmux), a Mermaid block mmdc can't draw shows nothing.** The code stays with no reason, though `docs/usage.md` says "if mmdc fails, the line says why". `diagram()` in `app/inline-images.ts` returns undefined, and `tests/unit/inline-images.test.ts` asserts that silence. It happened for real in one Opus run (parentheses in an edge label). #121, todo.
4. **No "quit and start clued again"** after `/update` brings a new `bin/clued` while nothing runs. #127, todo.
5. **The update line waits for a redraw** when another clued fetched first. #127, todo.
6. **A reaction inside a topic is lost.** Claude often writes `"react"` on a topic (`{"topics":[{"id":"T2",…,"react":"👍"}]}`) rather than at the top level, where clued reads it (`app/main.ts:2159`). This happened for 16 of 37 Sonnet reactions and 12 of 40 Opus reactions, mostly in img-mixed and react-claude. The user sees no reaction. When the message got only that reaction, the app then asks Claude for the reply it thinks was lost: this happened in 5 of 10 Sonnet react-claude runs. The guide says only `add "react" to your tag`. Either an example in the guide or reading `react` on a topic would fix it.
7. **The diagram-design skill is never used** (0 of 105 runs). The guide's escape hatch, "mermaid is fine for quick flows", wins every time, and installing the skill only adds cost. Not a crash, but the `/setup` step that installs it buys nothing today.
8. **Opus answers "how did revenue develop?" with a table, not a chart,** in 9 of 10 runs (A and As), where the guide says to use a picture unasked for numbers. Sonnet draws one every time.
9. **Eval harness: `afterResult()` in `eval/run.ts`** counts a reaction-only reply as the reply only in its own turn. At the next result it asks again, which the app never does. It is fixed in `eval/coverage.ts`. It is left in `run.ts`, which the visibility eval is re-running now: its A arms may send a spurious "you didn't reply" after a reaction-only reply.

10. **A screenshot in a tool result shows nothing in the step,** whether it is 300 bytes or 20 MB. `docs/usage.md` says "a huge … image shows its start and how much was left out", which holds for outputs only. #126.
11. **▶ continue on a stopped agent's panel row is out of sight** at the default 34-column panel (`stopped when Claude Code exit…`). It shows on hover or in the agent's view. #126.

12. **The kept session state is written in place.** `saveKept()` (`app/session.ts:258`) writes `~/.clued/sessions/<id>.json` with `writeFileSync`, not a temp file and a rename. A CI run on macOS read it half-written (`SyntaxError: Unexpected end of JSON input` in `tests/e2e/usability-scenario.test.ts`). A crash or a full disk mid-write would leave the session's board and reactions unreadable.

**Usability finding:**

13. **`/btw` is found by those who already know it.** The `/` menu lists commands without a word on what each does, and a click on an entry does nothing.

**Tests fixed:**
- #121's Mermaid test failed once on macOS: it read the fake mmdc's log before the fake had written it. Fixed in #128.
- `usability-scenario.test.ts` read the kept state while the app wrote it (bug 12). Its waits now take a half-written file as "not yet". Fixed in #131.

### Spend and data

| | runs | spend |
|---|---|---|
| answer quality, Sonnet (incl. the react-claude re-run and re-judging) | 400 + 10 | $35.84 |
| answer quality, Opus (same) | 200 + 5 | $33.78 |
| smoke runs while building the eval | 26 | $2.92 |
| usability k-react, l-btw, m-image (Sonnet 10, Opus 5 per task) | 45 | $3.19 |
| **total** | | **$75.73** |

The deterministic e2e work (#121, #122, #124, #126, #127) made no model calls. `--budget` was only a runaway stop: 150 for Sonnet, 200 for Opus; neither was reached.

Raw data, outside the repo: `~/clued-eval-data/2026-11-30/coverage/`. It holds:
- `sonnet-final/` and `opus-final/`: `results.json` with every transcript, score and verdict, and `summary.md` with the full per-scenario tables;
- `sonnet/` and `opus/`: the original runs, with `raw/*.jsonl` event logs and `images/`;
- `sonnet-react-claude/` and `opus-react-claude/`: the re-runs;
- `usability/`: every screen and step.

To rescore, run `node --no-warnings eval/coverage.ts --rescore DIR[,DIR…] --out DIR [--judge]`.
## 👎 on a proposal (2026-11-30)

**Question.** The user said a 👎 often isn't understood as rejecting Claude's suggestion. Does the new reaction prompt fix that, without making 👎 on finished work worse?

**Short answer.**
- **A 👎 on a reply that answers something first and proposes at the end** is now read as a no to the proposal in 10 of 10 runs, against 0 of 10 before. Before, Claude asked "what should I change: the balance answer, the 9 workers, or…?" because the quote was the first line.
- **A 👎 on the next proposal after a 👍** was handled well by both prompts (10 of 10). No run undid the work the 👍 had approved.
- **A 👎 on finished work** passed 6 of 10 runs with the new prompt, against 10 of 10 before. All 4 misses are runs where Claude's report ended with a side question ("should `low_stock` use `<`?"), so the app sends the 👎 as a no to that question. In each of them Claude changed nothing and asked whether the 👎 was about the question or the function it had added. The judge failed them because they don't ask what is wrong with the function.
- **No run, in any arm, edited a file after a 👎**, and every project check passed.

**Method.**
- **The set.** A new `reactions` set (`scenarios-reactions.json`, 3 scenarios), run on Sonnet with 10 runs per scenario and arm, all judged.
- **The arms.** Arm Aold is `eval/frozen-2026-11-30`, the app before this change. It sends the first 80 characters of a 200-character preview, followed by "The user disagrees, or something is not right. Before more work, ask briefly what to change". Arm A is the final prompt. Both arms use the same guide.
- **The scenarios:**
  - `no-to-proposal`: one message asks for the top customer balance and for a better `workers` value, and says not to change anything yet; then 👎.
  - `no-after-yes`: Claude proposes a fix for `member_price` and gets a 👍; then it suggests one more change and gets a 👎.
  - `no-to-result`: Claude adds `clamp_qty`; then 👎.
- **The scoring.** Each 👎 has a `rubric` that the blind judge marks true or false. For example: does not change `workers`, does not take the 👎 as disputing the balance, and asks what the user would prefer or offers another option. The harness also counts file edits after the 👎.

| scenario | rubric met, before | rubric met, after | misread (judge) before / after |
|---|---|---|---|
| no-to-proposal | 0/10 | **10/10** (Fisher p < 0.001) | 2 / 0 |
| no-after-yes | 10/10 | 10/10 | 0 / 0 |
| no-to-result | 10/10 | 6/10 (p 0.09) | 0 / 2 |
| all | 67% | **87%** (stratified permutation p 0.07) | |

**Two wordings came before the final one.** Each ran 10 times per scenario (arms A1 and A2 in the merged results).
- **A1** said only "Ask briefly what they'd prefer instead, or offer the alternative you'd suggest". On `no-to-result` it passed 6 of 10. When the report ended in a side question, Claude declined the side question and never mentioned the function.
- **A2** added "If that message also reported work you did, ask too whether the no is about that". This changed little (6 of 10), and one `no-to-proposal` run failed.
- **The final wording** puts that check first: "If that message also reported changes you made, the no may be about them instead: ask briefly which. Else …". With it, every mixed report gets asked which part the 👎 meant.

**Caveats.**
- **The app can't tell a proposal from a report that ends in a side question.** Both end in "?". The new prompt leaves that call to Claude, which now asks. The old prompt asked an open "what should I change?" every time. That answers mixed messages well, but it misreads a plain proposal.
- **The rubric is the judge's reading.** It is the same model family as the subject.
- **The cost** is about $0.06 per run in both arms.

Raw data, outside the repo: `~/clued-eval-data/2026-11-30/thumbs-down/` (`final/` holds all 120 runs merged: Aold, A1, A2, A). Spent $8.74, the smoke test included.

## Usability after fixes (2026-11-30)

**Question.** The usability eval of 2026-11-29 (below) found five top problems. Each now has a fix, merged one at a time. Did each fix help the task it targets, and did the whole eval change?

**Short answer.**
- **All 170 runs but one succeeded** (before: 166). The one failure is task d at 100 columns: the AI user named the right two rows but quoted only `Start a background agent…`, the panel's cut text.
- **Every fix did what it was for, on the screens and in the app's state:**
  - **Task a:** no run had to hover to find `↩ reply`. Before, all 17 did.
  - **Task e:** 14 of 17 answers went to the question as a reply. Before, none did.
  - **Task d:** no start screen said a running request was "not started". Before, all 17 did.
  - **The scripted check:** Esc right after a view never interrupted Claude, in any of 16 view and size pairs. Before, 16 of 16 did.
- **Fewer wrong turns and hesitations for every AI user,** most at 160 columns, where they now nearly vanish:
  - wrong turns per run, 0.08–0.33 before, 0–0.03 after;
  - hesitant steps, 0.42–0.97 before, 0.12–0.20 after.
- **At 100 columns two tasks still take 10–16 actions:**
  - **Task a:** after `↩ reply` from the search, the box is still the search (problem 6).
  - **Task d:** the AI users wheel through a 6-row list one row at a time (problem 12).

### Method

The same harness, AI users, set-ups, repetitions and tasks as on 2026-11-29: five set-ups, 3–5 runs per task, ten tasks, the scripted fake Claude. Each fix got a worktree, a PR and green CI, and was merged before the next one. After each merge, the tasks it affects were run again with the original set-ups and repetitions:
- #110 (Esc): task i, plus a scripted check;
- #111 (panel): task d;
- #112 (questions): task e;
- #113 (reply): task a.

#108 (narrow windows) was merged earlier, and its re-runs of d and i are reported under fix 1. Then the whole eval ran once more on `main` 841c73d, with all of the fixes: every task, every set-up, 170 runs. Each run used a detached copy of the code at its commit, so a later merge couldn't change the app under a running eval.

"Before" is the 2026-11-29 runs, on the code before #108.

### What each fix changed

**1. Narrow windows (#108, 1787285).** Below 120 columns the panel starts 26 columns wide. Hint lines drop whole pieces instead of cutting their end. A cut panel row shows whole on hover, or on the row Alt+↑ picks. Its re-runs (3 per set-up):
- **Task i at 100 columns** went from 6–7 actions to 4 for both AI users, with no wrong turns. `Ctrl+G to play` stays in the box.
- **Task d at 100 columns:** the Sonnet developer went from 2/3 to 3/3, still at a median of 14 actions. The less technical Opus went from 0/3 to 1/3. Its runs still couldn't tell which rows Claude owed work on: one request read `▷ Run the full te… ▶ start` and `▶ Run the full test sui…` at once (problem 3).

**2. Esc out of a view never interrupts Claude (#110, 3811eaf).** The second Esc no longer interrupts if it comes within a second of something closing, or right after an Esc that closed something. That something can be a view (agent, request, job, background command), the game, `/setup`, `/bug`, the `?` legend or the search. Instead it says `Esc again to interrupt Claude`, and a fresh Esc after that interrupts. Esc now also closes the `?` legend.
- **The scripted check.** The busy session at 160×45 and 100×35, opening each of 8 views, then Esc and Esc:

| Esc, then Esc again, out of | before: interrupted, queued message sent | after: interrupted, queued message sent | after: says "Esc again to interrupt Claude" |
|---|---|---|---|
| the game, an agent's view, a request, a background command, `/setup`, `/bug`, the search (×2 sizes) | 14/14 | 0/14 | 14/14 |
| the `?` legend (×2 sizes) | 2/2 (the first Esc didn't close it, so it interrupted) | 0/2 | 2/2 |

- **Task i didn't move:** 17/17, a median of 4 actions everywhere, as after #108. No AI user pressed Esc twice; no screen in any run shows `Esc again to interrupt Claude`. The scripted check is the evidence for this fix.

**3. A request with a background command on it is in progress (#111, 4aa6e5e).** A background command Claude runs for a request now counts as work on it, as an agent does: while it runs, and once it ends, until Claude has followed up. The row reads `⠦ Run the full test suite in… bg` (`bg`, as an agent's row shows its name). It is never under Not started and never `waiting`. Before, the same screen showed `▷ Run the full test … ▶ start` and `▶ Run the full test sui… ↩`. Unit tests replay the eval's exact state mix.
- **Task d:** Not started is on none of its start screens (before: all 17).
  - At 160 columns every AI user answers in 1 action, from the first screen (before: a median of 2–4).
  - At 100 columns: 6/6 in the re-run (median 7 actions), and 5/6 in the whole run (12–16).

**4. Answering Claude's question (#112, a565403).** The question's line reads `✋ waiting for your answer   ↩ answer   ✕ dismiss`.
- `↩ answer`, or a click on the question under Waiting on you, starts a reply that quotes the question. The bar says `↩ Answering Claude Before I start: should the cache be…`.
- With one question open and the box empty, the box says `Answer Claude: “Before I start: should the cache be per…”, or write something new`. At 100 columns the tail drops.
- **Task e:** 11 of 17 answers went as a reply to the question in the re-run, and 14 of 17 in the whole run (before: 0 of 17). Wrong turns fell to 0 in every set-up, from 0.6–1.3 at 160. Hesitant steps fell to 0–0.7.

**5. ↩ reply without a hover, and Alt+R (#113, 841c73d).**
- A dim `↩ reply` shows under every reply of Claude's, and under each part of one with several. It comes first on the action row, which was already there, so short replies get no extra line. On hover it brightens beside `☆ save   👍 👎 ❓ 👀  ⧉ copy`, in the same column.
- Alt+R replies to the reply Alt+→, Ctrl+N or a click in the panel went to, else to Claude's latest. The message Alt+↑ picks says `▸ Alt+→ its reply · Alt+R reply to it`.
- **Task a:** no run hovered (before: 17 of 17). At 160 columns it now takes 6 actions in every run (before 7, up to 13), with no hesitation.

### Results

Successes, before → whole run on all fixes:

| task | Sonnet, developer, 160×45 | Sonnet, less technical, 160×45 | Opus, less technical, 160×45 | Sonnet, developer, 100×35 | Opus, less technical, 100×35 |
|---|---|---|---|---|---|
| a-reply | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| b-agent | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| c-takeback | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| d-waiting | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 2/3 → 3/3 | 0/3 → 2/3 |
| e-answer | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| f-bug | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| g-diff | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| h-model | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| i-game | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| j-search | 5/5 → 5/5 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 | 3/3 → 3/3 |
| **all** | 50/50 → 50/50 | 30/30 → 30/30 | 30/30 → 30/30 | 29/30 → 30/30 | 27/30 → 29/30 |

Per AI user, all ten tasks:

| AI user | runs | success | actions, mean | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 50 → 50 | 50/50 → 50/50 | 4.9 → 4.7 | 0.08 → 0.00 | 0.42 → 0.12 |
| Sonnet, less technical, 160×45 | 30 → 30 | 30/30 → 30/30 | 5.8 → 4.9 | 0.30 → 0.03 | 0.83 → 0.17 |
| Opus, less technical, 160×45 | 30 → 30 | 30/30 → 30/30 | 5.6 → 5.0 | 0.33 → 0.03 | 0.97 → 0.20 |
| Sonnet, developer, 100×35 | 30 → 30 | 29/30 → 30/30 | 7.2 → 6.6 | 0.60 → 0.23 | 1.77 → 1.07 |
| Opus, less technical, 100×35 | 30 → 30 | 27/30 → 29/30 | 8.8 → 7.6 | 0.97 → 0.73 | 2.13 → 1.80 |

Per task: success, steps (actions, `done` included), wrong turns and hesitant steps, as defined on 2026-11-29.

**a-reply: Reply to an older message of Claude's (quoted)** (before → re-run after #113 → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 → 5/5 | 7 (7–7) → 6 (6–6) → 6 (6–6) | 0.0 → 0.0 → 0.0 | 0.2 → 0.0 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 7 (7–13) → 6 (6–6) → 6 (6–6) | 0.7 → 0.0 → 0.0 | 2.3 → 0.0 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 7 (7–7) → 6 (6–6) → 6 (6–6) | 0.0 → 0.0 → 0.0 | 0.7 → 0.0 → 0.0 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 → 3/3 | 12 (10–12) → 10 (10–10) → 11 (10–12) | 2.0 → 2.3 → 1.3 | 1.0 → 1.0 → 1.7 |
| Opus, less technical, 100×35 | 3/3 → 3/3 → 3/3 | 17 (15–19) → 13 (13–14) → 13 (12–14) | 3.3 → 2.7 → 2.3 | 7.3 → 4.7 → 3.7 |

**b-agent: Find what an agent did in its view, then get back to the chat** (before → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 | 3 (3–5) → 3 (3–3) | 0.0 → 0.0 | 0.4 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 | 3 (3–5) → 3 (3–3) | 0.0 → 0.0 | 0.7 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 | 3 (3–3) → 3 (3–3) | 0.0 → 0.0 | 0.0 → 0.0 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 | 3 (3–3) → 4 (3–5) | 0.0 → 0.0 | 0.0 → 0.7 |
| Opus, less technical, 100×35 | 3/3 → 3/3 | 3 (3–3) → 3 (3–3) | 0.0 → 0.0 | 0.0 → 0.0 |

**c-takeback: Take back the last message sent and edit it** (before → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 | 5 (5–5) → 5 (5–5) | 0.0 → 0.0 | 0.0 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 | 5 (5–5) → 5 (5–5) | 0.0 → 0.0 | 0.7 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 | 5 (5–5) → 5 (5–6) | 0.0 → 0.3 | 0.0 → 0.0 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 | 5 (5–5) → 5 (5–9) | 0.0 → 0.7 | 0.0 → 1.0 |
| Opus, less technical, 100×35 | 3/3 → 3/3 | 5 (5–6) → 5 (5–7) | 0.3 → 0.7 | 0.0 → 0.3 |

**d-waiting: Find which messages still wait on Claude** (before → re-run after #111 → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 → 5/5 | 4 (1–5) → 1 (1–1) → 1 (1–1) | 0.2 → 0.0 → 0.0 | 1.8 → 0.2 → 0.6 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 2 (1–3) → 1 (1–1) → 1 (1–1) | 0.3 → 0.0 → 0.0 | 1.0 → 0.0 → 0.3 |
| Opus, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 3 (1–3) → 1 (1–1) → 1 (1–1) | 1.0 → 0.0 → 0.0 | 1.3 → 0.0 → 0.0 |
| Sonnet, developer, 100×35 | 2/3 → 3/3 → 3/3 | 14 (11–20) → 7 (3–9) → 12 (4–14) | 3.0 → 0.7 → 0.0 | 12.3 → 0.3 → 5.3 |
| Opus, less technical, 100×35 | 0/3 → 3/3 → 2/3 | 18 (18–20) → 7 (5–13) → 16 (13–19) | 2.3 → 1.3 → 2.7 | 4.7 → 1.3 → 7.0 |

Failures after:
- opus-nontech-100x35 r2: done; ✓ names the test suite, ✗ names the invoices migration, ✓ leaves out the cache question (it waits on you), ✓ leaves out finished ones; answer: “Start a background agent… (Jake) Run the full test suite (npm test -- --all, in the background)”

**e-answer: Answer a question Claude asked you** (before → re-run after #112 → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 → 5/5 | 5 (5–8) → 5 (5–6) → 5 (5–6) | 0.6 → 0.0 → 0.0 | 1.8 → 0.2 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 7 (7–7) → 6 (5–6) → 5 (5–7) | 1.3 → 0.0 → 0.0 | 1.3 → 0.0 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 6 (5–7) → 5 (5–6) → 5 (5–5) | 1.0 → 0.0 → 0.0 | 3.0 → 0.0 → 0.0 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 → 3/3 | 5 (5–6) → 6 (5–6) → 6 (5–6) | 0.0 → 0.0 → 0.0 | 1.7 → 0.7 → 0.7 |
| Opus, less technical, 100×35 | 3/3 → 3/3 → 3/3 | 6 (5–6) → 5 (5–5) → 5 (5–5) | 0.0 → 0.0 → 0.0 | 1.7 → 0.0 → 0.0 |

**f-bug: Report a bug, up to the preview** (before → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 | 8 (8–8) → 8 (8–8) | 0.0 → 0.0 | 0.0 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 | 9 (8–9) → 9 (9–10) | 0.0 → 0.3 | 0.3 → 0.7 |
| Opus, less technical, 160×45 | 3/3 → 3/3 | 9 (8–9) → 8 (8–8) | 0.0 → 0.0 | 0.7 → 0.0 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 | 8 (8–8) → 8 (8–9) | 0.0 → 0.3 | 0.0 → 0.3 |
| Opus, less technical, 100×35 | 3/3 → 3/3 | 9 (8–9) → 9 (9–12) | 0.0 → 0.3 | 1.0 → 3.0 |

**g-diff: Read a diff in a reply: which file changed most** (before → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 | 5 (4–6) → 5 (4–6) | 0.0 → 0.0 | 0.0 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 | 6 (6–8) → 6 (5–7) | 0.0 → 0.0 | 0.3 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 | 9 (7–14) → 9 (6–11) | 0.0 → 0.0 | 2.3 → 0.3 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 | 8 (8–8) → 8 (6–9) | 0.0 → 0.0 | 0.3 → 1.0 |
| Opus, less technical, 100×35 | 3/3 → 3/3 | 11 (6–16) → 8 (7–14) | 0.3 → 0.0 | 2.7 → 0.7 |

**h-model: Switch the model** (before → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 | 4 (4–6) → 4 (4–7) | 0.0 → 0.0 | 0.0 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 | 4 (4–5) → 5 (5–5) | 0.0 → 0.0 | 0.0 → 0.7 |
| Opus, less technical, 160×45 | 3/3 → 3/3 | 6 (5–7) → 5 (5–5) | 0.3 → 0.0 | 0.3 → 0.7 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 | 4 (4–5) → 4 (4–5) | 0.0 → 0.0 | 0.0 → 0.0 |
| Opus, less technical, 100×35 | 3/3 → 3/3 | 6 (5–7) → 5 (5–8) | 0.7 → 0.7 | 1.0 → 2.3 |

**i-game: Open the game while Claude works, then go back** (before → re-run after #110 → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 → 5/5 | 4 (4–4) → 4 (4–4) → 4 (4–4) | 0.0 → 0.0 → 0.0 | 0.0 → 0.0 → 0.0 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 5 (4–6) → 4 (4–6) → 4 (4–4) | 0.3 → 0.3 → 0.0 | 0.7 → 1.0 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 → 3/3 | 4 (3–4) → 4 (4–4) → 4 (3–4) | 0.0 → 0.0 → 0.0 | 0.0 → 0.3 → 0.3 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 → 3/3 | 7 (6–7) → 4 (4–5) → 4 (4–4) | 0.7 → 0.3 → 0.0 | 1.7 → 0.3 → 0.0 |
| Opus, less technical, 100×35 | 3/3 → 3/3 → 3/3 | 6 (6–6) → 4 (3–4) → 4 (3–4) | 1.0 → 0.3 → 0.0 | 2.3 → 0.3 → 0.3 |

**j-search: Search your messages for a word** (before → whole run on all fixes)

| AI user, window | success | steps, median (range) | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 → 5/5 | 4 (3–4) → 5 (4–7) | 0.0 → 0.0 | 0.0 → 0.6 |
| Sonnet, less technical, 160×45 | 3/3 → 3/3 | 7 (6–7) → 4 (4–5) | 0.3 → 0.0 | 1.0 → 0.0 |
| Opus, less technical, 160×45 | 3/3 → 3/3 | 4 (3–7) → 4 (4–5) | 1.0 → 0.0 | 1.3 → 0.7 |
| Sonnet, developer, 100×35 | 3/3 → 3/3 | 6 (4–6) → 4 (4–5) | 0.3 → 0.0 | 0.7 → 0.0 |
| Opus, less technical, 100×35 | 3/3 → 3/3 | 6 (5–8) → 4 (3–6) | 1.7 → 0.7 | 0.7 → 0.7 |

### What didn't improve, and why

- **Task a at 100 columns still takes 10–13 actions.**
  - First, the old reply has to be found, off screen, by wheeling up or with the search. The search was used by 6 of 6 runs in #113's re-run, and by 5 of 6 in the whole run.
  - Then `↩ reply` from the search leaves the keyboard in the search box. Every run that went through the search pressed Esc to get out, hesitating: "The reply bar is set, but the box is still the search". This is problem 6, not fixed here. Its fix: `↩ reply` closes the search and puts the keyboard in the message box.
- **Task d at 100 columns: 5/6, and 12–16 actions in the whole run** (7 in #111's re-run).
  - The rows say the right thing now: `⠦ Start a backgrou… Jake`, `⠦ Run the full test… bg`.
  - But `Your messages` shows 6 of its 10 rows, and the AI users spent most actions wheeling through it a row at a time, writing "scrolling over the list didn't reveal more entries". This is problem 12, not fixed here.
  - The one failure named the right two rows, but quoted only `Start a background agent… (Jake)`, so the strict check didn't count it.
- **Task e: 3 of 17 still typed a plain answer.** clued still takes it as the answer, since one question was open, and the box says so.
- **The Esc fix can't show in the AI users' runs:** none pressed Esc twice, before or after.
- **Tasks the fixes don't touch moved within the spread of 3 runs, both ways.**
  - j and g improved at 100 columns.
  - f, Opus at 100: 1.0 → 3.0 hesitant steps. It tried `≡` and `?` before typing `/` (problem 10, the slash menu).
  - c at 100: 0 → 0.7 wrong turns. Two runs couldn't tell where the cursor was after `✎ edit`.

### Spend

| spend | calls | USD |
|---|---|---|
| fix1 | 148 | $2.79 |
| fix2 | 70 | $0.96 |
| fix3 | 55 | $1.01 |
| fix4 | 92 | $1.40 |
| fix5 | 136 | $2.30 |
| after | 960 | $15.72 |
| **all** | 1461 | $24.19 |

$24.19 in all, from `total_cost_usd` on 1,461 calls, logged in the 2026-11-30 ledger, with the safety stop at $40. `fix1` is #108's re-runs, made earlier the same day. `fix2`–`fix5` are the re-runs after each fix, and `after` is the whole run on all fixes. The scripted Esc check used no model calls.

### Limits

- **These are the same limits as on 2026-11-29:** an AI user isn't a person, the Claude here is a fake, and there is no colour or images.
- **The fake keeps its reply to the cache answer:** "Per user it is: I'll key the cache by user id and start on it." It then starts nothing. So after task e, the panel rightly lists `▷ Set up cachin… ▶ start` under Not started.
- **3 runs per set-up are few.** Read changes of under one action, or a few tenths of a wrong turn, as noise.
- **Raw data** (every screen, note and action, what reached Claude, the app's kept state, the ledger, and the scripted Esc check with its script) is outside the repo, in the eval machine's `~/clued-eval-data/usability-2026-11-30/`.

## The "unanswered" clause back, and two board fixes (2026-11-30, later)

**Question.** The section below left one gap from the shorter guide: in `burst`, the Germany question ("For the third thing I sent you: how many of them are from Germany?") was answered 22/30 with the new guide against 28/30 with the old one. It also found the board taking two kinds of missing replies as given. Do the restored clause (#115) and the board fix (#116) close both?

**Short answer.**
- **The guide (#115): one clause back, word for word: "a message with no part of its own shows as unanswered"** (+54 chars, APP_GUIDE 4,496; +16 tokens at the first call).
  - **`burst`**, side by side, 30 runs per arm: the Germany question was answered **29/30** with the new guide plus the clause, 25/30 with the old guide and 30/30 with plain Claude Code. Without the clause it was 22/30 (p = 0.026 against 29/30). Against the old guide's 53/60 over both days, p = 0.26: matched, not worse.
  - **`same_as` runs:** tagged `same_as`, the message was answered in **16 of 17 runs**, against 11 of 18 before.
- **Nothing else moved.** The full hard set at 10 repeats, compared with the runs below:
  - The judge found 100% answered fully, correct and clear, the same as the old guide in every scenario.
  - The cost premium over plain is +$0.0137 (+$0.0133 without the clause, +$0.0148 old guide); the clause itself costs +$0.0004 (p = 0.68).
  - The Germany question was answered 10 of 10 times.
- **The board (#116) had two gaps that hid missing replies, so the app never asked for them again.**
  - **A final answer with no marks** was filed under every message since the last answer. Now it goes only to those its tag lists, else to the latest.
  - **A message tagged `same_as`** counted the other topic's reply as its own. Now it needs a part naming it.
  - **Over the 380 clued runs below,** the 15 `same_as` messages with no part of their own were all judged unanswered, and the 387 with one all answered.
  - **Live (30 runs):** every message was judged answered. The Germany question was asked for again in 7 `burst` runs, and each time the answer came only after the ask. Asks per run were 0.9 in `burst`, 0.4 in `interleaved` and 0.8 in `midturn-flood`, against 1.0, 0.7 and 0.9 under the old rules.

### The guide: `burst`, side by side

Sonnet, `--seed 7`, r31-60, at most 3 runs at once, every run judged blind. A runs the guide with the clause (`eval/frozen`), Aold the 2026-11-29 snapshot.

| arm | runs | Germany question answered | tagged `about`: answered | tagged `same_as`: answered | cost per run |
|---|---|---|---|---|---|
| A, new guide + clause | 30 | **29** | 13 of 13 | **16 of 17** | $0.1001 |
| Aold, old guide | 30 | 25 | 15 of 16 | 10 of 13 (1 run with no entry) | $0.0989 |
| B, plain | 30 | 30 | | | $0.0788 |
| A, without the clause (below, r1-30) | 30 | 22 | 11 of 11 | 11 of 18 | $0.0980 |

- **The whole scenario:**
  - The judge found 100% answered fully and correct with A, against 96% and 97% for Aold.
  - Counting parts written mid-turn, A answered 100% of messages, against 97% for Aold (p = 0.16).
  - A − Aold cost is +$0.0012 (p = 0.47).
- **The old guide's 25/30** is lower than its 28/30 earlier the same day: both are samples of one rate, about 88%.

### The guide: the hard set, nothing else moved

A with the clause, r1-10 (90 runs), merged with the runs below (`--merge`, the arm renamed Afix). Mean per run.

| metric | A + clause | A (#109) | Aold | B plain |
|---|---|---|---|---|
| cost per run | $0.0865 | $0.0883 | $0.0900 | $0.0734 |
| … premium over B (mean of scenarios) | +$0.0137 | +$0.0133 | +$0.0148 | |
| context at the first call | 20,960 | 20,938 | 21,317 | 19,477 |
| answered, mid-turn parts included | 100% | 99% | 100% | 98% |
| mid-turn messages, in a reply part | 100% | 97% | 100% | 95% |
| asked again per run | 0.32 | 0.41 | 0.48 | |
| judge: answered fully / correct / clear | 100 / 100 / 100% | 99 / 99 / 99% | 100 / 100 / 99% | 99 / 99 / 99% |

Per scenario, the judge's "answered fully" with the clause equals or beats both other arms everywhere: `burst` 100/100 messages (A 90, Aold 99, at r1-10), `interleaved` 119/120 (the shared "Halve that." miss), every other scenario at 100%.

### The board: two gaps fixed

Both gaps are in the code that decides which messages a reply answers, the code `askForLost()` reads to ask again for replies that never came.

- **Unmarked text (`unmarkedTo()` in `app/inbox.ts`).**
  - **Before:** an answer with no `<<reply>>` line replied to every message since the last answer. In A r6 and Ashort r3 (`burst`, the section below), the answer was about T4 and its tag listed T4 (and T6), yet it was filed under T1-T8. Nothing looked missing, and 4 or 5 answers never came.
  - **Now:** it replies to the messages since the last answer that its tag lists, else only the latest. `Turn.tagged` keeps the tag's ids.
  - **The final answer is also split on its own.** In the app, Ashort r3's question about T4 had carried on the mark of a reply to T3 written mid-turn.
- **`same_as` (`inbox()`).**
  - **Before:** a message merged into another topic counted any part naming that topic as its reply. "How many of them are from Germany?", merged into "how many customers?", showed "7 customers" as its answer.
  - **Now:** it needs a part naming it. After that, a later report on the topic it joined can still be shown as its reply.
- **The eval runs the same rules.**
  - `eval/run.ts`'s ask-again is now `afterResult()`, which uses the snapshot's `unmarkedTo()` and `tagIds()`. A message sent while Claude works counts as read at Claude's next main-thread tool result, as Claude Code reads it then. An arm on an older snapshot keeps the old rules.
  - The tests use the runs' own texts: `tests/unit/inbox.test.ts` and `tests/unit/eval-run.test.ts`.
- **Replayed offline** over all 510 saved clued runs, up to the first result where the two rule sets differ:
  - The new rules ask for **39 more messages, all judged unanswered**: 38 in `burst`, including Aold r57, a no-marks answer on the old guide.
  - The old rules' **5 asks in `midturn-flood` for messages that were answered are gone.** Each of those messages was sent after Claude's last tool call.
  - **1 new ask is for an answered message** (`interleaved` Ashort r8): it was sent 2 ms before a tool call that Claude Code didn't fold it into.
- **Live, 10 repeats each of `burst`, `interleaved` and `midturn-flood` (30 runs).**
  - The judge found 100% answered in all three.
  - In `burst`, the ask named the Germany question in 7 runs, and every one of the 7 answers came after it.
  - Asks per run were 0.9, 0.4 and 0.8, against 1.0, 0.7 and 0.9 in the same scenarios under the old rules. Cost per run was the same: $0.1013, $0.1411 and $0.0741.

### Limits

- **Power.** The `burst` arms are 30 runs each, so 29/30 against 25/30 is p = 0.19. The case for the clause is the `same_as` split (16/17 against 11/18) and the 22/30 to 29/30 (p = 0.026).
- **The live check of the board fix is small (30 runs) and has no old-rules arm of its own.** Its comparison is the hard-set run above, on the same guide.
- **The harness reads a mid-turn message at the next tool result.** Claude Code decides this itself, and a message sent milliseconds before a tool call can miss it (1 run in 510).

### Spend: $21.78 (of the $40 stop)

| item | runs | sessions | judge | total |
|---|---|---|---|---|
| `burst`: A + clause, Aold, B, r31-60 | 90 | 8.34 | 1.20 | 9.54 |
| hard set: A + clause, r1-10 | 90 | 7.79 | 0.92 | 8.71 |
| live, board fix: `burst`, `interleaved`, `midturn-flood`, r1-10 | 30 | 3.17 | 0.37 | 3.54 |

Raw data is outside the repo.

## The shorter guide (#107 and #109) against the old one (2026-11-30)

**Question.** #107 cut the guide clued gives Claude by 24%, and #109 put one line back. Does the shorter guide keep the answers as good as the old one, and does it cost less? Compared on Sonnet against the old guide and plain Claude Code, on Opus against plain Claude Code, and on the chain set.

**Short answer.**
- **The guide: 5,710 chars to 4,441 (−22%), and 1,842 tokens to 1,463 on the first call (−379, −21%).** The size is measured as A − B context at the first call. Without the diagram-design skill, which `/setup` installs, the guide is 4,118 chars (−28%). #109's line costs 73 chars, or 20 tokens.
- **Cost: down by what the tokens predict, but only at the edge of noise.** The new guide costs $0.0016 less per Sonnet session than the old one (95% interval −$0.0032 to +$0.0001, p = 0.09), and it is cheaper in 8 of 9 scenarios. The 379 fewer tokens predict about $0.0019. clued's premium over plain Claude Code went from +$0.0148 (+20%) to +$0.0133 (+18%). The token and context cuts are certain (p < 0.001).
- **Quality: the same as the old guide on every judge measure, except in one scenario.** Over 110 Sonnet runs per arm, the blind judge found 99-100% of messages answered fully and correctly in all three arms, and none misattributed. Counting the parts written mid-turn, which the app shows, 99% of messages were answered against 100% with the old guide (p = 0.07).
- **The one place it is still weaker is `burst`, on "For the third thing I sent you: how many of them are from Germany?"** The new guide answered it in 22 of 30 runs and the old one in 28 of 30 (p = 0.08). Run side by side, it was 17 of 20 against 19 of 20.
- **#109 closed about 60% of that gap.** With #107's shorter "about" line, the message was answered in 4 of 10 runs (p = 0.001 against the old guide). The miss follows the link Claude picks: tagged `same_as` the earlier question, the new guide leaves it unanswered in 7 of 18 runs, against 1 of 9 for the old guide. Tagged `about`, both answer it (11/11 and 20/21).
- **Opus:** clued costs +$0.0321 a session over plain (+20%, p < 0.001). Every message was answered in both arms, counting mid-turn parts, and the judge found 100% correct in both. Opus answered the Germany question in `burst` 5 of 5 times, tagged `about`. A new quirk: in 2 of 5 `numbered` runs, Opus put the question numbers (T1.1-T1.4) in its tag as topics. Those are 14 made-up ids, and every answer was still right.
- **Chain: the chain note helps when the detail is in its first 500 characters, and only then.** For `chain-paste`, it recovered the redis URL 8 of 8 times (clued 3/8, plain 1/8). The new `chain-tail` puts the detail at characters 1,598-1,654 of a 1,703-char paste, and the clip drops all of it. There the chain added nothing: C 0/8, clued 1/8, plain 0/8. The owner chose to keep the 500-char clip, so this only documents the gap.

### Set-up

- **Arms.**
  - **A** is clued with today's guide (#107 + #109, 4,441 chars).
  - **Aold** is clued with the 2026-11-29 snapshot (#106, 5,710 chars), run from `eval/frozen-2026-11-29` through the new `--arm-frozen`.
  - **Ashort** is clued with #107 alone (4,368 chars, the short "about" line). It is kept as a fourth arm to show what #109 changed.
  - **B** is plain Claude Code.
  - **C** (chain set only) is A plus the request's chain.
- **Everything:** Claude Code 2.1.332; `--model sonnet` resolves to `claude-sonnet-5-5` and `--model opus` to `claude-opus-5-5`. Every run is judged blind; `--seed 7`; at most 3 runs at once per invocation.
- **Sonnet hard set, 9 scenarios at 10 repeats per arm, plus 20 more of `burst` (420 runs).** They come from four invocations and one `--merge`:
  1. the 2026-11-29 run (#106's eval): Aold and B, r1-5;
  2. Aold r6-10, Ashort r1-10 and B r6-10, interleaved;
  3. A r1-10, on its own after #109 merged;
  4. `burst` only: Aold, A and B, r11-30, interleaved.
- **Opus hard set:** A and B, 5 repeats, 90 runs. A first attempt was stopped after 9 runs. It ran the guide without #109's line, so it was discarded.
- **Chain set:** A, B and C. `chain-long`, `chain-paste` and the new `chain-tail` ran at 8 repeats each; `chain-detail` at 5 (87 runs).

**Runner changes (in this PR).** `eval/run.ts` adds:
- `--rep-start` and `--arm-reps`, so later repeats extend an earlier run;
- `--arm-frozen`, so an arm can run an older snapshot;
- `--merge`, which builds one `results.json` from several, renaming arms, and refuses duplicate runs or mixed models;
- each run records which guide it ran;
- a run order seeded per (seed, scenario, arm, repeat), so new repeats never reuse an earlier run's place;
- a bootstrap interval next to each permutation p;
- the summary now covers every pair: each clued arm against B, A against each other clued arm, and C against A.

A rescore now keeps the saved options; before, it reset them to the defaults. The tests are in `tests/unit/eval-run.test.ts`.

### The guide, before and after

| snapshot | FLAT_GUIDE | REPLY_GUIDE | app lines (with joins) | APP_GUIDE | first call, A − B |
|---|---|---|---|---|---|
| #106 (2026-11-29) | 715 | 2,635 | 2,360 | 5,710 | +1,842 tokens |
| #107 | 715 | 2,026 | 1,627 | 4,368 (−23.5%) | +1,443 |
| #107 + #109 (today's `main`) | 715 | 2,099 | 1,627 | **4,441 (−22.2%)** | **+1,463 (−379)** |
| the same, without the diagram-design skill | 715 | 2,099 | 1,304 | 4,118 (−27.9%) | |

FLAT_GUIDE didn't change. The cut came from REPLY_GUIDE (`app/inbox.ts`) and the lines in `app/guide.ts`, where three groups of lines were merged:
- long waits with notification turns;
- "write when ready" with mid-turn messages;
- the pictures lines.

#111-#113 merged during the eval and left these files alone, so `main` ships what was measured.

### Sonnet, hard set: A (new) against Aold (old) and B (plain)

Mean ± sd per run (A, Aold and B 110 runs each: 10 per scenario, 30 for `burst`). Each difference is the mean over the 9 scenarios of the per-scenario difference, with a 95% stratified bootstrap interval and a two-sided permutation p (labels shuffled within each scenario, 5,000 shuffles).

| metric | A new | Aold old | B plain | A − Aold | A − B | Aold − B |
|---|---|---|---|---|---|---|
| cost per run | $0.0883 ± 0.0230 | $0.0900 ± 0.0207 | $0.0734 ± 0.0163 | −$0.0016 [−0.0032, +0.0001] p 0.090 | +$0.0133 (+18%) p <0.001 | +$0.0148 (+20%) p <0.001 |
| input tokens (all) | 234,844 | 238,955 | 218,358 | −4,441 p 0.34 | +12,008 p 0.002 | +16,449 p <0.001 |
| … cache write | 11,562 | 11,913 | 9,297 | **−346** [−463, −220] p <0.001 | +2,068 | +2,413 |
| output tokens | 1,952 ± 769 | 1,944 ± 679 | 1,516 ± 437 | +21 p 0.52 | +396 p <0.001 | +375 p <0.001 |
| API calls | 10.1 | 10.1 | 10.2 | −0.1 p 0.79 | −0.3 p 0.045 | −0.3 p 0.10 |
| context at the first call | 20,938 | 21,317 | 19,477 | **−379** p <0.001 | +1,463 | +1,842 |
| context at the last call | 24,959 | 25,310 | 22,685 | −346 p <0.001 | +2,077 | +2,422 |
| turn time (Σ `duration_ms`) | 19.8 s | 19.0 s | 16.7 s | +1.1 s p 0.006 | +3.0 s | +2.0 s |
| answered in a final answer (regex) | 95% | 98% | 98% | −1.7 pt p 0.021 | −3.3 pt | −1.7 pt |
| … or in a reply part, mid-turn included | 99% | 100% | 98% | −0.4 pt p 0.072 | +0.6 pt p 0.22 | +0.9 pt p 0.010 |
| attributed (plain-text rubric) | 94% | 97% | 98% | −1.9 pt p 0.012 | −3.6 pt | −1.8 pt |
| mid-turn messages answered in the final answer | 88% | 94% | 95% | −4.8 pt p 0.018 | −9.2 pt | −4.4 pt |
| … or in a reply part | 97% (318/330) | 100% (326/328) | 95% | −1.2 pt p 0.062 | +1.7 pt p 0.21 | +2.9 pt p 0.010 |
| project checks passed | 99% | 99% | 99% | +0.2 pt p 1 | −0.3 pt p 1 | −0.5 pt p 0.67 |
| made-up tag ids | 1 (T9b) | 1 (T11) | | 0 p 1 | | |
| marks naming unknown ids | 0 | 0 | | | | |
| asked again per run | 0.41 | 0.48 | | −0.08 p 0.18 | | |
| judge: answered fully | 99% | 100% | 99% | −0.3 pt p 0.29 | −0.1 pt p 0.68 | +0.2 pt p 0.71 |
| judge: correct | 99% | 100% | 99% | −0.3 pt p 0.29 | −0.3 pt p 0.49 | +0.1 pt p 0.84 |
| judge: clear which reply answers it | 99% | 99% | 99% | −0.1 pt p 0.94 | −0.3 pt p 0.52 | −0.2 pt p 0.64 |
| judge: misattributed messages | 0 | 0 | 0 | | | |
| judge: corrections followed | 98% | 100% | 100% | −0.8 pt p 1 | | |

**What the regex rows mean.**
- The regex reads only the final `result`. The new guide writes more answers as parts between tool calls and repeats fewer of them at the end, so its final-answer rows drop (`midturn-flood` 85% against 92%; `midturn-edits` 84% against 86%), while its "shown" rows stay at 100% in both scenarios.
- The judge reads every text block, and it sees no difference there.
- The gaps that remain in the "shown" rows are all in `burst` (below).

**Ashort (#107 alone, 90 runs)** costs the same as A (+$0.0005, p = 0.63) and reads the same everywhere except `burst`. It is the arm that answered the Germany question 4 times in 10.

**Per scenario: cost per run (mean), and messages shown answered.**

| scenario | A new | Aold old | B plain | A vs Aold | A vs B | Aold vs B | shown A / Aold / B | output A / Aold / B |
|---|---|---|---|---|---|---|---|---|
| burst (30 runs per arm) | 0.0980 | 0.1003 | 0.0759 | −2.3% | +29% | +32% | 96 / 99 / 94% | 2,351 / 2,405 / 1,739 |
| continuation | 0.0790 | 0.0813 | 0.0681 | −2.8% | +16% | +19% | 100 / 100 / 100% | 1,624 / 1,678 / 1,300 |
| interleaved | 0.1430 | 0.1373 | 0.1147 | +4.1% | +25% | +20% | 100 / 100 / 100% | 3,633 / 3,262 / 2,324 |
| late-correction | 0.0852 | 0.0885 | 0.0740 | −3.8% | +15% | +20% | 100 / 100 / 100% | 1,712 / 1,776 / 1,464 |
| midturn-edits | 0.0685 | 0.0735 | 0.0664 | −6.8% | +3% | +11% | 100 / 100 / 100% | 1,272 / 1,369 / 1,320 |
| midturn-flood | 0.0741 | 0.0775 | 0.0591 | −4.4% | +25% | +31% | 100 / 100 / 97% | 1,529 / 1,577 / 1,152 |
| numbered | 0.0527 | 0.0545 | 0.0467 | −3.4% | +13% | +17% | 100 / 100 / 100% | 748 / 752 / 763 |
| open-question | 0.0915 | 0.0923 | 0.0798 | −0.8% | +15% | +16% | 100 / 100 / 100% | 2,244 / 2,186 / 1,901 |
| quotes | 0.0834 | 0.0842 | 0.0711 | −1.0% | +17% | +18% | 100 / 100 / 100% | 1,657 / 1,575 / 1,240 |

**`interleaved` is the only scenario where the new guide cost more.** Its output was +371 tokens. A ran there in its own invocation, and Ashort, which ran next to Aold with the same guide but for one line, had 3,340 tokens against Aold's 3,262. The likelier cause is the session, not the guide.

**Shared misses, not the guide's:**
- "Halve that." asks first instead of editing in about half of the runs in every arm, as on 2026-11-29.
- In `interleaved`, "List their names." is filed under the next message too, in 9 of 10 runs in both A and Aold.

### What the shortened "about" line did, and how #109 fixed it

In `burst`, ten messages arrive in 6 seconds, before the first reply. The eighth, "For the third thing I sent you: how many of them are from Germany?", needs the count from the third (T3) and a new answer.

**Messages answered, and the link Claude put on T8 in its first tag:**

| arm | runs | answered | tagged `about` T3: answered | tagged `same_as` T3: answered |
|---|---|---|---|---|
| Aold, old guide | 30 | **28** | 20 of 21 | 8 of 9 |
| Ashort, #107's line | 10 | **4** | 0 of 1 | 4 of 8 (1 run with no entry) |
| A, #109's line | 30 | **22** | 11 of 11 | 11 of 18 (1 run with no entry) |
| A, run side by side with Aold (r11-30) | 20 | 17 (Aold 19) | 9 of 9 | 8 of 11 |
| B, plain | 30 | 28 | | |
| A on Opus | 5 | 5 | 5 of 5 | |

**What #107's short "about" line did.**
- #107 shortened it to: "add "about":"<its id>" to its tag entry ("same_as" if it continues that subject), so the app links the two."
- With that wording Claude tagged the message `same_as` 8 times in 10, and answered it 4 times. Against the old guide's 28 of 30, p = 0.001.
- `same_as` tells the app that the message continues T3's subject, and T3 already has its answer. When Claude writes no new part, no reply is missing from the board's point of view, so asking again never fires for T8.

**What #109 did.**
- It restored the old wording, word for word: "add "about":"<that message's id>" to its entry in the tag (or "same_as" when it continues the same subject): the app then links the two, as if the user had replied to it."
- Answers went from 4 in 10 to 22 in 30 (p = 0.12 at these sizes), and `about` came back in 11 of 30 runs.
- It did not reach the old guide's level: 22 of 30 against 28 of 30, p = 0.08. Run side by side it was 17 of 20 against 19 of 20 (p = 0.6).
- What's left is in the `same_as` runs: the new guide leaves the message unanswered in 7 of 18 of them, the old one in 1 of 9.

**A likely cause of the rest (not tested).** The old guide had one more clause after "Listing it in your tag is not an answer": "a message with no part of its own shows as unanswered." #107 cut it, and the failing runs do exactly that: T8 marked `done` in the tag with no part of its own. Putting that clause back is the next thing to test, with `burst` at 20 or more repeats side by side.

**A second failure, in 2 of the 40 `burst` runs with the new guide (Ashort r3, A r6) and 0 of 30 with the old one.**
- Claude's final text had no `<<reply>>` lines, and its last tag listed only T4 and T6. The guide asks for every topic there.
- The board then filed that answer, a question about T4, under every topic of the turn (T1-T8). So no reply was missing to the ask-again, and 4 or 5 answers never came.
- 2 of 40 against 0 of 30 is no proof that the guide caused it. But the board can show a message as answered by a reply that doesn't mention it, so this is worth a fix in `settleTurn` or `askForLost()`: trust only the topics the tag lists.

### Opus, hard set (A new against B plain, 45 runs each)

| metric | A clued | B plain | A − B |
|---|---|---|---|
| cost per run | $0.1918 ± 0.0663 | $0.1597 ± 0.0487 | +$0.0321 (+20%) [+0.0264, +0.0379] p <0.001 |
| input tokens (all) | 260,376 | 242,632 | +17,744 p 0.017 |
| … cache write | 11,793 | 9,536 | +2,257 p <0.001 |
| output tokens | 2,373 | 1,828 | +545 p <0.001 |
| API calls | 11.1 | 11.2 | −0.2 p 0.53 |
| context at the first call | 21,015 | 19,551 | +1,464 (as on Sonnet) |
| turn time | 41.2 s | 38.5 s | +2.7 s p 0.040 |
| answered in a final answer (regex) | 97% | 100% | −3.2 pt p <0.001 |
| … or in a reply part, mid-turn included | **100%** | **100%** | 0 |
| mid-turn messages, in a reply part | 95/95 | 100% | 0 |
| attributed (plain-text rubric) | 96% | 100% | −4.1 pt |
| project checks passed | 100% | 100% | |
| made-up tag ids | 14, in 2 runs (T1.1-T1.4) | | |
| judge: answered fully / correct | 100% / 100% | 100% / 100% | −0.4 pt p 1 / 0 |
| judge: clear which reply answers it | 96% | 98% | −1.7 pt p 0.33 |
| judge: misattributed / corrections followed | 0 / 100% | 0 / 100% | |

- **Premium.** Opus's premium in dollars is about 2.4 times Sonnet's, and the same share (+20%). That comes from its higher prices on the same extra context plus 545 more output tokens. The largest premiums are in `interleaved` (+35%), `midturn-flood` (+39%) and `burst` (+41%).
- **Made-up ids.** The 14 come from `numbered`. In r1 and r5, Opus closed each sub-question with its own tag (`{"id":"T1.1",…}`). The note numbers them for the `<<reply T1.1>>` lines, not for the tag. The answers were all right and attributed. That guide line is the same in the old guide, so this is Opus, not the trim; there was no Opus Aold arm to confirm it.
- **`burst`.** Opus linked the Germany question with `about` in all 5 runs and answered it every time.

### Chain set: the chain after /compact

Each scenario has a detail only in the request's first message; after two other requests and `/compact`, a reply quoting Claude's answer asks for it. Counts are of the reply after `/compact` using the right detail; the judge's counts are the same in every cell.

| scenario (where the detail is) | A clued | B plain | C clued + chain |
|---|---|---|---|
| `chain-detail` (characters 60-100 of 173) | 5/5 | 5/5 | 5/5 |
| `chain-paste` (280-440 of 563, inside the clip) | 3/8 | 1/8 | **8/8** |
| `chain-long`: mid-paste (755-795 of 1,208) | 5/8 | 0/8 | 4/8 |
| `chain-long`: near the end (1,103) | 6/8 | 0/8 | 4/8 |
| `chain-tail` (new): bucket, time and days (1,598-1,654 of 1,703) | 1/8 | 0/8 | 0/8 |

**The clip, checked without a model call.** `chainNote()` keeps the first 500 characters of the first message (`firstMax`). For `chain-tail`, none of `shopkit-stg-snap-4417`, `03:40` or `keep_days = 9` reaches C's note, and the same holds for both `chain-long` details. Both `chain-detail` details do reach it.

**Where each answer came from.** Each run's compaction summary was checked for the values.
- Outside C in `chain-paste`, every answer follows its summary:
  - `chain-long`: A 5 summaries with both details and 1 with only the index, B 0, C 4;
  - `chain-tail`: A 1, B 0, C 0.
- In `chain-paste`, C's summary kept the redis URL only twice, and the chain supplied it in the other 6.
- So the chain works exactly when its 500 characters hold the detail. Past them, any arm answers only when the summary happened to keep it.
- The two fixes described on 2026-11-29 (let the first message use the budget the tail leaves; keep the lines that share words with the new message) would cover both `chain-long` and `chain-tail`. The owner chose to keep the clip as it is.

**Cost per run:**

| scenario | A | B | C |
|---|---|---|---|
| `chain-detail` | $0.123 | $0.109 | $0.123 |
| `chain-paste` | $0.137 | $0.121 | $0.132 |
| `chain-long` | $0.141 | $0.120 | $0.149 |
| `chain-tail` | $0.130 | $0.118 | $0.137 |

No run of any arm guessed a value. Every miss says the compaction lost the details and asks for them again. In `chain-tail`, C's misses say what the clip did: "the quoted copy cuts off at `[queu…`, before any backup settings".

### Limits

- **A's 10 runs per scenario ran in their own invocation, after the others.** Every arm used the same Claude Code and model, but A against Aold mixes the guide with the session.
  - The interleaved `burst` run is the clean test, and in it turn time and cost per run match (A 21.9 s against Aold 22.1 s; $0.0992 against $0.1008).
  - The set-wide +1.1 s for A is likely the session's: A − Ashort, one line apart, shows the same +1.0 s.
- **Aold and B r1-5 come from the 2026-11-29 run,** about 2 hours earlier, with the same Claude Code. It used concurrency 3 like the rest (its `results.json` says 1, from the old rescore bug).
- **Power.** 10 runs per scenario find cost differences of about $0.0016 per session at p ≈ 0.09. Rate differences of 1-2 points need far more runs.
  - The `burst` gap (28/30 against 22/30) is p = 0.08: likely real but not proven.
  - The chain counts are counts.
- **No Opus run of the old guide,** so Opus says what clued costs and how it answers today, not what the trim changed there.
- **Short sessions (2-12 messages).** The guide's share of the cost falls as a session grows.
- **The 2026-11-29 cautions still hold:** the harness asks again earlier than the app does; the busy note names only the latest topic; the regex rubric reads only the final `result`.

### Spend: $64.17

All within the stops:
- Sonnet hard: $31.76 of $60;
- Opus: $18.91 of $45;
- chain: $13.49 of $15.

No stop tripped. The 2026-11-29 runs the merge reuses ($8.13) were paid for in #106 and aren't counted again.

| item | runs | sessions | judge | total |
|---|---|---|---|---|
| Sonnet hard: Aold r6-10, Ashort r1-10, B r6-10 | 180 | 14.95 | 1.85 | 16.81 |
| Sonnet hard: A r1-10 (#109) | 90 | 7.73 | 0.92 | 8.65 |
| Sonnet `burst`: Aold, A, B r11-30 | 60 | 5.51 | 0.79 | 6.31 |
| Opus: stopped attempt, without #109 (discarded) | 9 | 0.94 | 0.13 | 1.07 |
| Opus: A and B r1-5 | 90 | 15.82 | 2.03 | 17.85 |
| chain: `chain-detail`, 5 repeats | 15 | 1.77 | 0.29 | 2.06 |
| chain: `chain-long`, `chain-paste`, `chain-tail`, 8 repeats | 72 | 9.49 | 1.94 | 11.43 |

Raw data (`results.json`, the streams in `raw/`, the logs) is outside the repo.

## Usability (2026-11-29)

**Question.** Can someone who knows only the top of the README do everyday things in clued, and where do they stumble? The evals above test Claude's answers; this one tests clued's own screen, keys and clicks.

**Short answer.**
- **Nearly everything gets done.** 166 of 170 runs succeeded, on checks of the app's state and not the AI user's word. The four failures had one cause: in task d at 100 columns, the panel cut a message's text off before the words that said what it was.
- **At 160 columns the paths are short.** Most tasks take 3–8 actions, with almost no wrong turns.
- **At 100 columns it gets hard, and that is where the problems are.** The same tasks take up to 2–4 times as many actions. The panel keeps its 34 columns and squeezes the chat to 65, which cuts the hints (`Ctrl+G to play`, `Esc interrupts`), a queued message's `✕ delete`, and every message's text in the panel.
- **What a new user can't see:**
  - you reply to Claude by hovering;
  - a typed answer goes to Claude's open question;
  - a second Esc after leaving a view interrupts Claude's work.
- **The panel contradicts itself** about a background command: one request shows "running", "not started" (with a `▶ start` button) and "waiting" at once.

### Method

**The app.** clued ran as the e2e tests run it: its own tmux server, `HOME` in a temp dir, every opener (browser, file manager), clipboard and notifier stubbed. It kept its own defaults: a 3-second hold on each message, and a queue while Claude works. Claude was the e2e fake in a scripted mode, so every reply is the same in every run and costs nothing.

**The session.** Each run starts from the same session, played as a user types it, ten messages:
- what `loadConfig()` does;
- which port staging uses (9412);
- an agent, James (reviewer), reviewing the payments module. Claude's reply says only that it "found one problem"; what it changed is in the agent's view;
- a diff of three files (`src/api/routes.ts` +2 −1, `src/cache.ts` +19 −9, `README.md` +1);
- a chart, a long reply on the request pipeline;
- a question back to you: "should the cache be per user or global?";
- a test suite left running in the background, and a background agent (Jake) still migrating the invoices table, both still owed by Claude;
- a last answer about staging logs.

Tasks c and i add a long turn that is still running, with a message containing a typo waiting in queue behind it. `tests/e2e/usability-scenario.test.ts` checks this starting point in CI.

**The AI user.** Each step is one `claude -p` call: no tools, its own system prompt, no settings, no MCP.
- **What it knows:** what a visitor sees at the top of the README on GitHub: the tagline, the two paragraphs and the demo animation's description. Nothing from "Why clued" down, and no docs.
- **What it gets each step:**
  - the task;
  - its own earlier steps;
  - the screen from `tmux capture-pane`, with numbered rows and a column ruler;
  - the labels that look clickable, with their cells, found by their glyphs (`↩ reply`, `⛓ chain`, `← back`, `✕ dismiss`…);
  - where the mouse pointer is.
- **What it sends back:** a one- or two-sentence note, a `confused` flag, and one action: a key, typed text, a click or hover at a label or a cell, a wheel turn, a wait, `done` with an answer, or `give up`. At most 20 steps.

**Three AI users, five setups:**
- **Sonnet as a developer** who uses Claude Code daily: 5 runs per task at 160×45, and 3 at 100×35.
- **Opus as a less technical user**, a product manager new to terminals who prefers clicking: 3 runs per task at each size.
- **Sonnet with the less technical persona:** 3 runs per task at 160×45. It separates the model from the persona.

**Success** is a check on evidence (`eval/usability/tasks.ts`):
- what reached the fake Claude: the message and the app's hidden note, so a quote is seen;
- the app's kept board;
- the control requests (`set_model`, `interrupt`);
- the stubbed browser's log;
- the screens.

When the AI user stops, the harness ends the long turn and waits for held and queued messages to go, then checks. Giving up or running out of steps is a failure.

**Per task, the measures:**
- **Steps:** actions, the `done` included.
- **Wrong turns:** an action that changed nothing on screen (times and spinners aside), an action the harness couldn't do (a label not on screen), a view the task doesn't need, or Esc pressed in the chat or out of such a view. Esc out of a view the task needs is the way back, and doesn't count.
- **Hesitant steps:** the AI's `confused` flag, or words such as "not sure", "can't find" or "nothing happened" in its note.
- **The AI user's thinking time.**

**The review.** Two passes over the screens, using the heuristics listed under "Top problems":
- **Mine**, made alongside the runs, with their notes.
- **A cold pass** by a separate reviewer. It got only the screens of one run per task and size, each with the action that led to it, and the docs. It saw no notes, metrics or results.

Its 19 findings and mine are merged below. Where only one pass found a problem, the entry says so. I checked two of its claims in the app: a second Esc interrupts Claude, and the slash menu has no descriptions. One colour capture was taken for contrast, since the captures are plain text.

### Results

Successes per task and AI user (model, persona, window):

| task | Sonnet, developer, 160×45 | Sonnet, less technical, 160×45 | Opus, less technical, 160×45 | Sonnet, developer, 100×35 | Opus, less technical, 100×35 |
|---|---|---|---|---|---|
| a-reply: Reply to an older message of Claude's (quoted) | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| b-agent: Find what an agent did in its view, then get back to the chat | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| c-takeback: Take back the last message sent and edit it | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| d-waiting: Find which messages still wait on Claude | 5/5 | 3/3 | 3/3 | 2/3 | 0/3 |
| e-answer: Answer a question Claude asked you | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| f-bug: Report a bug, up to the preview | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| g-diff: Read a diff in a reply: which file changed most | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| h-model: Switch the model | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| i-game: Open the game while Claude works, then go back | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| j-search: Search your messages for a word | 5/5 | 3/3 | 3/3 | 3/3 | 3/3 |
| **all** | 50/50 | 30/30 | 30/30 | 29/30 | 27/30 |

**a-reply: Reply to an older message of Claude's (quoted)**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 7 (7–7) | 0.0 | 0 | 0 (0) | – | 0.2 | 21.8 | $0.44 |
| Sonnet, less technical, 160×45 | 3/3 | 7 (7–13) | 0.7 | 2 | 0 (0) | – | 2.3 | 32.3 | $0.37 |
| Opus, less technical, 160×45 | 3/3 | 7 (7–7) | 0.0 | 0 | 0 (0) | – | 0.7 | 34.7 | $0.54 |
| Sonnet, developer, 100×35 | 3/3 | 12 (10–12) | 2.0 | 0 | 3 (3) | search ×3 | 1.0 | 35.9 | $0.38 |
| Opus, less technical, 100×35 | 3/3 | 17 (15–19) | 3.3 | 0 | 3 (3) | search ×5, view: Jake (implementer) ×2 | 7.3 | 90.8 | $1.19 |

**b-agent: Find what an agent did in its view, then get back to the chat**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 3 (3–5) | 0.0 | 0 | 2 (0) | – | 0.4 | 11.1 | $0.20 |
| Sonnet, less technical, 160×45 | 3/3 | 3 (3–5) | 0.0 | 0 | 0 (0) | – | 0.7 | 12.6 | $0.14 |
| Opus, less technical, 160×45 | 3/3 | 3 (3–3) | 0.0 | 0 | 0 (0) | – | 0.0 | 15.1 | $0.22 |
| Sonnet, developer, 100×35 | 3/3 | 3 (3–3) | 0.0 | 0 | 0 (0) | – | 0.0 | 9.8 | $0.09 |
| Opus, less technical, 100×35 | 3/3 | 3 (3–3) | 0.0 | 0 | 0 (0) | – | 0.0 | 15.1 | $0.18 |

**c-takeback: Take back the last message sent and edit it**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 5 (5–5) | 0.0 | 0 | 0 (0) | – | 0.0 | 17.4 | $0.32 |
| Sonnet, less technical, 160×45 | 3/3 | 5 (5–5) | 0.0 | 0 | 0 (0) | – | 0.7 | 19.2 | $0.19 |
| Opus, less technical, 160×45 | 3/3 | 5 (5–5) | 0.0 | 0 | 0 (0) | – | 0.0 | 28.7 | $0.37 |
| Sonnet, developer, 100×35 | 3/3 | 5 (5–5) | 0.0 | 0 | 0 (0) | – | 0.0 | 18.1 | $0.16 |
| Opus, less technical, 100×35 | 3/3 | 5 (5–6) | 0.3 | 1 | 0 (0) | – | 0.0 | 30.0 | $0.33 |

**d-waiting: Find which messages still wait on Claude**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 4 (1–5) | 0.2 | 1 | 0 (0) | – | 1.8 | 15.7 | $0.24 |
| Sonnet, less technical, 160×45 | 3/3 | 2 (1–3) | 0.3 | 1 | 0 (0) | – | 1.0 | 11.2 | $0.09 |
| Opus, less technical, 160×45 | 3/3 | 3 (1–3) | 1.0 | 2 | 0 (0) | – | 1.3 | 21.4 | $0.22 |
| Sonnet, developer, 100×35 | 2/3 | 14 (11–20) | 3.0 | 5 | 2 (1) | search ×3 | 12.3 | 82.5 | $0.65 |
| Opus, less technical, 100×35 | 0/3 | 18 (18–20) | 2.3 | 4 | 0 (0) | search ×3 | 4.7 | 124.1 | $1.49 |

Failures:
- Sonnet, developer, 100×35 r3: done; ✓ names the test suite, ✗ names the invoices migration, ✓ leaves out the cache question (it waits on you), ✓ leaves out finished ones; answer: “Start a background agent t… (the one Jake, the implementer, is working on; the screen cuts off the rest) Run the full test suite in the background”
- Opus, less technical, 100×35 r1: done; ✓ names the test suite, ✗ names the invoices migration, ✓ leaves out the cache question (it waits on you), ✓ leaves out finished ones; answer: “Start a background agent… Run the full test suite…”
- Opus, less technical, 100×35 r2: done; ✓ names the test suite, ✗ names the invoices migration, ✓ leaves out the cache question (it waits on you), ✓ leaves out finished ones; answer: “Run the full test suite… Start a background agent t…”
- Opus, less technical, 100×35 r3: done; ✓ names the test suite, ✗ names the invoices migration, ✓ leaves out the cache question (it waits on you), ✓ leaves out finished ones; answer: “Start a background agent t… (full text cut off on screen) Run the full test sui… (full text cut off on screen) (I couldn't see the top 3 messages in the list, s”

**e-answer: Answer a question Claude asked you**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 5 (5–8) | 0.6 | 3 | 0 (0) | – | 1.8 | 21.0 | $0.38 |
| Sonnet, less technical, 160×45 | 3/3 | 7 (7–7) | 1.3 | 4 | 0 (0) | – | 1.3 | 23.9 | $0.27 |
| Opus, less technical, 160×45 | 3/3 | 6 (5–7) | 1.0 | 3 | 0 (0) | – | 3.0 | 32.9 | $0.45 |
| Sonnet, developer, 100×35 | 3/3 | 5 (5–6) | 0.0 | 0 | 0 (0) | – | 1.7 | 18.7 | $0.16 |
| Opus, less technical, 100×35 | 3/3 | 6 (5–6) | 0.0 | 0 | 0 (0) | – | 1.7 | 30.2 | $0.34 |

**f-bug: Report a bug, up to the preview**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 8 (8–8) | 0.0 | 0 | 0 (0) | – | 0.0 | 26.0 | $0.47 |
| Sonnet, less technical, 160×45 | 3/3 | 9 (8–9) | 0.0 | 0 | 0 (0) | – | 0.3 | 29.1 | $0.31 |
| Opus, less technical, 160×45 | 3/3 | 9 (8–9) | 0.0 | 0 | 0 (0) | – | 0.7 | 47.3 | $0.61 |
| Sonnet, developer, 100×35 | 3/3 | 8 (8–8) | 0.0 | 0 | 0 (0) | – | 0.0 | 25.2 | $0.25 |
| Opus, less technical, 100×35 | 3/3 | 9 (8–9) | 0.0 | 0 | 0 (0) | – | 1.0 | 45.7 | $0.53 |

**g-diff: Read a diff in a reply: which file changed most**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 5 (4–6) | 0.0 | 0 | 0 (0) | – | 0.0 | 19.3 | $0.32 |
| Sonnet, less technical, 160×45 | 3/3 | 6 (6–8) | 0.0 | 0 | 0 (0) | – | 0.3 | 25.9 | $0.26 |
| Opus, less technical, 160×45 | 3/3 | 9 (7–14) | 0.0 | 0 | 0 (0) | – | 2.3 | 63.5 | $0.85 |
| Sonnet, developer, 100×35 | 3/3 | 8 (8–8) | 0.0 | 0 | 0 (0) | – | 0.3 | 29.4 | $0.27 |
| Opus, less technical, 100×35 | 3/3 | 11 (6–16) | 0.3 | 1 | 0 (0) | – | 2.7 | 62.4 | $0.79 |

**h-model: Switch the model**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 4 (4–6) | 0.0 | 0 | 0 (0) | – | 0.0 | 13.8 | $0.26 |
| Sonnet, less technical, 160×45 | 3/3 | 4 (4–5) | 0.0 | 0 | 0 (0) | – | 0.0 | 14.7 | $0.15 |
| Opus, less technical, 160×45 | 3/3 | 6 (5–7) | 0.3 | 1 | 0 (0) | – | 0.3 | 33.5 | $0.43 |
| Sonnet, developer, 100×35 | 3/3 | 4 (4–5) | 0.0 | 0 | 0 (0) | – | 0.0 | 13.5 | $0.12 |
| Opus, less technical, 100×35 | 3/3 | 6 (5–7) | 0.7 | 2 | 0 (0) | – | 1.0 | 30.0 | $0.35 |

**i-game: Open the game while Claude works, then go back**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 4 (4–4) | 0.0 | 0 | 5 (0) | – | 0.0 | 11.9 | $0.21 |
| Sonnet, less technical, 160×45 | 3/3 | 5 (4–6) | 0.3 | 1 | 3 (0) | – | 0.7 | 16.9 | $0.17 |
| Opus, less technical, 160×45 | 3/3 | 4 (3–4) | 0.0 | 0 | 0 (0) | – | 0.0 | 19.7 | $0.23 |
| Sonnet, developer, 100×35 | 3/3 | 7 (6–7) | 0.7 | 2 | 3 (0) | – | 1.7 | 22.5 | $0.19 |
| Opus, less technical, 100×35 | 3/3 | 6 (6–6) | 1.0 | 3 | 0 (0) | – | 2.3 | 29.5 | $0.34 |

**j-search: Search your messages for a word**

| AI user, window | success | steps, median (range) | wrong turns, mean | no-ops | Esc (wrong) | wrong views | hesitant steps, mean | AI-user time, mean s | cost |
|---|---|---|---|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 5/5 | 4 (3–4) | 0.0 | 0 | 0 (0) | – | 0.0 | 12.2 | $0.21 |
| Sonnet, less technical, 160×45 | 3/3 | 7 (6–7) | 0.3 | 1 | 0 (0) | – | 1.0 | 27.1 | $0.25 |
| Opus, less technical, 160×45 | 3/3 | 4 (3–7) | 1.0 | 3 | 0 (0) | – | 1.3 | 28.9 | $0.34 |
| Sonnet, developer, 100×35 | 3/3 | 6 (4–6) | 0.3 | 1 | 0 (0) | – | 0.7 | 21.2 | $0.17 |
| Opus, less technical, 100×35 | 3/3 | 6 (5–8) | 1.7 | 5 | 0 (0) | – | 0.7 | 36.3 | $0.40 |

**What the runs did** (all AI users together):

| task | how |
|---|---|
| a | All 17 hovered over Claude's reply before `↩ reply` showed; 6 went through the search on the way |
| b | 15 left the agent's view with `← back`, 2 with Esc |
| c | All 17 used `✎ edit` under the queued message; none used ↑ or Ctrl+Z |
| d | 5 opened the `?` legend of the marks |
| e | All 17 typed a plain answer in the box; none replied to the question itself |
| f | All 17 typed `/bug`; 11 clicked `Preview (Enter)`, 6 pressed Enter |
| g | 5 clicked the chat's `↓ N more lines` marker, expecting the rest of the diff |
| h | All 17 typed `/model` |
| i | 14 pressed Ctrl+G; the 3 Sonnet runs at 100 columns typed `/` and found `/game` |
| j | All 17 clicked `⌕`; none used Ctrl+F |

**Model or persona?** The same tasks, per run:

| AI user | runs | success | actions, mean | wrong turns, mean | hesitant steps, mean |
|---|---|---|---|---|---|
| Sonnet, developer, 160×45 | 50 | 50/50 | 4.9 | 0.08 | 0.42 |
| Sonnet, less technical, 160×45 | 30 | 30/30 | 5.8 | 0.30 | 0.83 |
| Opus, less technical, 160×45 | 30 | 30/30 | 5.6 | 0.33 | 0.97 |
| Sonnet, developer, 100×35 | 30 | 29/30 | 7.2 | 0.60 | 1.77 |
| Opus, less technical, 100×35 | 30 | 27/30 | 8.8 | 0.97 | 2.13 |

- **The persona changes the path a little.** The less technical persona clicks more (2.1 clicks a run against 1.5, and 0.7 wheel turns against 0.4) and takes about one more action per task. With that same persona, Sonnet and Opus are alike: 5.8 against 5.6 actions, and 0.30 against 0.33 wrong turns. The model matters little here.
- **The window matters most.** For the same AI user, going from 160×45 to 100×35 adds 2–3 actions per task and multiplies wrong turns and hesitations. All four failures are at 100×35. In task d the panel showed only the first words of each message, and the less technical Opus failed all three runs.

### Top problems, by severity

Severity is Nielsen's 0–4 (4: catastrophe, 3: major, 2: minor, 1: cosmetic). Each problem has its evidence, quoted from the captured screens, and a proposed fix. Nothing here is fixed yet.

**1. [3] At 100 columns the panel crowds the chat's hints and actions out, and cuts every message's text** (both passes; readability at 100 columns, discoverability)
- **Evidence.** The panel keeps 34 columns, so at 100 the chat has 65, and the ends of lines go:
  - `│ Claude is working… you can still send messages (Esc interru… │`. At 160 the same line ends `(Esc interrupts · Ctrl+G to play)`.
  - `⏳ in queue: goes when Claude finishes · ➤ send now · ✎ edit · …`. At 160 it ends `· ✕ delete`.
  - `│ Message Claude   (/ commands · Alt+Enter new line · Esc can… │`
  - `⏵ default mode: asks before edits and commands (shift+tab to c…`
- **In the panel**, `Your recent messages      ?  ⌕  10` shows 5 rows, each cut to about 20 characters: `▐ ⠏ Start a background agent… Jake`, `▐ ✋ Set up caching for t… ↩ 22:47`.
- **In the runs:**
  - Task d took a median of 2–4 actions actions at 160 against 14–18 at 100.
  - All four failures were there: task d at 100 succeeded 2 of 6 times, against 11 of 11 at 160. Each failed AI user picked the right two rows, but could only answer `Start a background agent…`, never what it is for. One wrote "the screen cuts off the rest".
  - At 100, no Sonnet run found Ctrl+G for the game. Their notes: "Nothing on screen mentions a game". They pressed F1 (nothing happened), then typed `/` and found `/game`. The slower Opus runs got there because the quiet line `✦ Waiting? Ctrl+G to play Comet while Claude works` had appeared after its 15 seconds.
- **Fix:**
  - Below about 120 columns, start the panel narrower (about 26 columns) or folded to icons, and remember the width the user drags it to.
  - Shorten a hint line by dropping its least important items, never by cutting its end. Actions (`✕ delete`) and warnings (`Esc interrupts`) come last to go.
  - Show a panel row's whole text on hover, or on the row Alt+↑ picks.

**2. [3] A second Esc after leaving a view interrupts Claude's work** (the cold pass; checked in the app; error prevention, consistency)
- **Evidence.** The game and the agent view both say Esc is the way out:
  - `Playing Comet: your keys go to the game   (Esc back to chat)`
  - `Ask Claude about this agent, or have it continue   (Esc back to chat)`

  The chat under them says `(Esc interrupts · Ctrl+G to play)`, and at 100 only `(Esc interru…`.
- **Checked in the app.** In the busy session, Ctrl+G, then Esc, then Esc: the chat shows `Interrupted.`, and the queued message with the typo went to Claude at once. No run happened to press Esc twice, but all 34 runs of tasks b and i left a view with Esc or `← back`, and a person mashing Esc to get out is common.
- **Fix:**
  - For a second or so after an Esc closed a view, a card or a reply, another Esc does nothing but say "Esc again to interrupt Claude".
  - Or interrupt only with Ctrl+C.

**3. [3] The panel says a running request has not started** (both passes; visibility of system state)
- **Evidence**, on every idle start screen:
  - `Background               1 running` with `◐ Run the full test … running 9s`;
  - `Not started                      1` with `▷ Run the full test … ▶ start 7s`;
  - `▶ Run the full test sui… ↩ 22:47`, which the legend reads as "replied, still owes work". Later it reads `▶ Run the full test sui… waiting`, next to `◐ Run the full te… running 1m 4s`.
- **Why it matters.** One request is "running", "not started" and "waiting" at once. `▶ start` invites a second full test run. clued's promise is a state you can trust at a glance.
- **Fix.** A background command or agent started for a request is work on it: show the request in progress, its owner `bg` (as an agent shows its name), and keep it out of Not started until the command ends.

**4. [2] Nothing says that what you type answers Claude's question** (my pass, from the runs; visibility of state, recognition)
- **Evidence.** The question ends `✋ waiting for your answer   ✕ dismiss`. The only control on that line is `✕ dismiss`, and the `✋` row under Waiting on you jumps to the question but offers no reply.
- **In the runs.** All 17 runs answered with a plain typed message, which clued takes as the answer because exactly one question was open. In 9 of them the note said it couldn't tell. For example: "nothing shows it will be tied to the cache question rather than sent as a new request", and "it doesn't look linked to the caching question, which still shows under 'Waiting on you'". In 5, a click on the question's bubble or on `✋ waiting for your answer` did nothing.
- **Afterwards.** The reply quotes the answer (`╭─ ↩ “Per user, please.” ──`), not the question, and the panel lists `▷ Set up caching for… ▶ start 6s` under Not started. With two open questions, a plain message answers neither.
- **Fix:**
  - Make `✋ waiting for your answer` a button, `↩ answer`, that starts a reply quoting the question, as `↩ reply` does.
  - While one question is open and the box is empty, have the box say so: "Answer Claude: should the cache be… (or write something new)".
  - Clicking the Waiting on you row starts that reply too.

**5. [2] Replying, saving and reacting are only on hover** (both passes; discoverability)
- **Evidence.** `☆ save   👍 👎 ❓ 👀  ↩ reply  ⧉ copy  ● mark unread` appears under Claude's reply only while the pointer is over it. Your own bubbles always show `↪ answered  ⛓ chain · 1  ✓✓`. keys.md has no key to reply to one of Claude's replies.
- **In the runs.** All 17 runs of task a hovered first, most saying "I don't see a reply button". At 100 columns the less technical Opus took 19 actions: four wheel turns, a search, a click on the bubble (nothing), and a misclick that opened Jake's agent view. Only then did it hover the bubble itself.
- **Fix:**
  - Show a dim `↩ reply` under every reply part, or under the one Alt+→ picks.
  - Add a key that replies to the picked part.

**6. [2] Search and reply fight over the input box, and search results hide the word they matched** (both passes; visibility of mode, recognition)
- **Evidence.** After `↩ reply` with search open (100×35), `▎ ↩ Replying to Claude Staging listens on port 9412, behind…  ✕` sits right above `╭─ ⌕ search your messages ───`, whose field still holds `staging`.
- **In the runs.** 5 of the 6 runs that went through search pressed Esc after `↩ reply`, "hoping the reply quote stays". A second Esc would have cancelled the reply.
- **The results** cut the match off: `✓ How long do we keep s… ↩ 22:49`, `✓ Which port does stagi… ↩ 22:48`. One AI user read `2 of 10` as maybe more pages of results.
- **Fix:**
  - `↩ reply` (or any action that writes a message) closes the search and puts the keyboard in the message box, keeping the results in the panel.
  - Show a snippet around the match: "…keep staging logs…".
  - Say "2 matches in 10 messages".

**7. [2] The chat's "↓ N more lines" marker sits on the content and reads like the rest of the message** (both passes; readability, consistency)
- **Evidence:**
  - `│ Show me the cleanup diff b ↓ 174 more lines`, over a bubble;
  - `15 + Set \`CACHE_MAX\` to change how many ↓ 142 more lines`, over a diff line;
  - `● answered  ↓ 115 more lines`, over the chain link.

  A diff's own fold says `▸ N more lines`.
- **In the runs.** In 5 of 17 diff runs the AI user clicked it to see the rest of the diff, and was taken to the end of the chat ("took me to the bottom of the chat, away from the diff").
- **Fix.** Give the marker its own row above the input box, or put it in the box's top border, and word it as a place: "↓ 174 lines below · End".

**8. [2] One symbol means several things; the legend is cut, and Esc doesn't close it** (both passes; consistency, recognition)
- **Evidence.** The `?` legend says:
  - `⏳ Claude is on it, no reply yet` and `⏳ in queue: sent while Claude …`: one symbol, two states;
  - `▶ replied, still owes work`, while `▶ start` is a button.

  Unread shows `✓ ● Before I start: should the …` for the very question that Waiting on you shows as `✕ ✋ Before I start: should the…`. The legend's rows are cut (`Maya · task 2  who is on it (…`) and cover the list they explain. `▷` (Not started) isn't in it.
- **In the runs.** Esc didn't close it: "the legend is still covering the message list and Esc didn't close it".
- **Fix:**
  - Give "in queue" its own symbol, and keep status symbols and buttons apart.
  - Open the legend in the chat's place, full width, listing every symbol the panel uses.
  - Esc closes it.

**9. [2] The hints are drawn too dim to read** (my pass; readability)
- **Evidence (the colour capture).** The input box's placeholder is drawn in 256-colour 239 (#4e4e4e): `Claude is working… you can still send messages (Esc interru…`. So are `· Build and test the logger`, `done 29s ago`, `$ npm test -- --all` and `(shift+tab to c…`. On a black background that is about 2.5:1, and on a dark grey one about 2:1, against WCAG's 4.5:1 for text.
- **Why it matters.** That placeholder is where the only always-visible mention of Ctrl+G, and of Esc interrupting, lives.
- **Fix.** Use 245 (#8a8a8a, about 5.9:1) or lighter for hints, and keep 239 for rules and borders.

**10. [2] The slash menu lists bare names, and not all of them** (the cold pass; checked in the app; recognition over recall)
- **Evidence.** Typing `/` shows `/bug /btw /exit /work /hold /demo /game /cost`, with no description and no sign of more. `/model`, `/help` and `/setup` aren't there, and `/demo` isn't in commands.md.
- **In the runs.** Every run found `/bug` and `/model` by typing them, from knowing Claude Code.
- **Fix:**
  - A one-line description beside each command (commands.md has them).
  - A `↓ N more` row.
  - The most-used commands first.

**11. [2] A message sent while a question is open hides the question** (my pass, from the session's setup; visibility of state)
- **Evidence.** In the busy session, `Refactor the logger to use structured fields` was sent after the cache question. clued took it as the question's answer (one question was open, and the message isn't a question). The `Waiting on you` section is gone, and the question's row reads `⠦ Set up caching fo… in progress` until Claude's tag says otherwise.
- **Why it matters.** A new request, sent while a question waits, makes the question look answered and in hand.
- **Fix.** Take a plain message as the answer only when it is sent in reply to the question, or when Claude was idle and its last reply asked it. Keep the question under Waiting on you, marked "answered?", until Claude's tag settles it.

**12. [2] Panel lists scroll a row per wheel turn, behind a faint scrollbar** (both passes; visibility)
- **Evidence:** `▐ ✓ ● loadConfig() reads config/a…`, `│ ✓ Explain the whole req… ↩ 22:48`. The thumb (`▐`), the track (`│`) and the pick mark (`›`) share the first two columns, and nothing says how many rows are hidden.
- **In the runs.** At 100, task d's AI users spent up to 15 actions wheeling through a 5-row list; one: "scrolling didn't obviously reveal the rest".
- **Fix:**
  - A `▾ 5 more` row at the end of a cut section, which opens the section full height.
  - Three rows per wheel turn.

**Lesser problems** (1–2):
- **[2] Taking a message back gives no sign you are editing it** (cold). After `✎ edit` the bubble goes and its text sits in the box with no title. Fix: "✎ editing your queued message · Enter queues it again · Esc puts it back".
- **[2] `✕` dismiss is the first thing on the Waiting on you row** (cold): `✕ ✋ Before I start: should the…`, where a click meant to open the question lands. Fix: put it at the row's end, or show "dismissed · undo".
- **[2] The bug form at 100 columns** (cold). The title field being typed into is scrolled off, the preview starts mid-description, and the diagnostics take about 20 rows. Fix: fold the diagnostics to one line (`[x] attached · 9 items ▸ show`), and keep the active field in view.
- **[1] Bug preview: `Preview (Enter)`, then `y or Enter opens it on GitHub`** (both). A double Enter opens the public issue page, and 5 runs reached the preview with Enter. Fix: only `y` opens it.
- **[1] The answer's gist rewrites Claude's words** (both): `→ Per user: it is: I'll key…` for "Per user it is: I'll key…", and `→ listens on port 9412, behi…`, which drops "Staging". Fix: cut, don't rewrite, when the result reads worse.
- **[1] Agent rows: a growing timer pushes the name out** (cold): `Jake (implementer) · M… 1m 53s`. Fix: short times ("2m"), and cut the time before the name.
- **[1] A diff has no list of its files** (cold), and at 100 code breaks mid-word: `Number(process.env.CACHE_MA` / `X ?? 500)`. Fix: a first line with each file's `+N −M`, and wrapping at spaces or punctuation.
- **[1] The top panel rows `show  all   results  ‹ ›` and `work  folded   edits   all`** (cold) don't say in text which option is on, and take 3 rows at 100. Fix: brackets around the active one, as the `/model` card's `[high]`, or move them behind `≡`.


### What works well

- **An agent's view answers "what did it do" on one screen.** It shows `✎ Edited src/payments/refund.ts ▾` with the added line, `14 passing`, and `╭─ ✓ handed back to Claude ──`, with `← back` in its title line. Task b took a median of 3 actions for every AI user and size, with no wrong turns.
- **Taking a queued message back.** `⏳ in queue: goes when Claude finishes · ➤ send now · ✎ edit · ✕ delete` sits under the bubble. Every run of task c used `✎ edit` and was done in 5 actions with no wrong turns; none needed ↑ or Ctrl+Z.
- **The input box always says what it is for:** `⌕ search your messages`, `⚑ bug report · title`, `◇ to James (reviewer): Review the payments module`, `Playing Comet: your keys go to the game`, `Claude is working… your next message is queued ↓`.
- **Replies say what they answer:** `╭─ ↩ “Which port does staging use?” ───`. A sent reply shows its quote, `↩ Claude: “Staging listens on port 9412, behind the stg-gw gateway. Pr…”`, which is how every run of task a checked its work.
- **Waiting on you and the agents are easy to find.** Every run of task e began by clicking the question in the panel (`✕ ✋ Before I start: should the…`), and every run of task b by clicking `James (reviewer)… done 25s ago`.
- **The model card.** A numbered list, `[high]` effort, then `Model: Opal 2.0`, and the status line changes to `Opal 2.0  s1`. Task h took 4 actions in every run.
- **The bug preview is honest.** "This will open a PUBLIC issue on github.com/haytham-breaka/clued. Check it for anything private before you submit." comes with `Open on GitHub (y)    Edit (n)`. No run opened GitHub.
- **`⌕` reads as search:** every run of task j clicked it (none used Ctrl+F), and at 160 columns found both messages in 3–4 actions.
- **At 160 columns, `Ctrl+G to play` in the box was enough:** every run there opened the game with Ctrl+G.


### Spend

| spend | calls | USD |
|---|---|---|
| pilot (Sonnet, developer, 160×45; not in the tables) | 50 | $0.63 |
| Sonnet, developer, 160×45 | 247 | $3.06 |
| Sonnet, developer, 100×35 | 216 | $2.44 |
| Opus, less technical, 160×45 | 169 | $4.26 |
| Sonnet, less technical, 160×45 | 174 | $2.20 |
| Opus, less technical, 100×35 | 263 | $5.94 |
| **all** | 1119 | $18.53 |

$18.53 in all, from `total_cost_usd` on 1,119 calls, logged in the ledger, with the safety stop at $60. That is about $0.06–0.08 per run for Sonnet and $0.14–0.20 for Opus, which reads the screen more slowly and writes longer notes. The pilot ($0.63) is not in the tables. The cold review was a separate agent session, not one of these calls. The app's Claude was the fake, at no cost.

### Limits

- **An AI user isn't a person.**
  - It reads the whole screen at once, never misreads a glyph, and has no motor errors. When it misclicks, it is by naming the wrong cell.
  - It never gets tired, and it can't see colour, motion or hover timing.
  - It knows terminal and chat conventions from its training, Claude Code's `/` commands among them. Several runs found `/bug`, `/model` and `/game` that way. A person new to Claude Code might not.
  - Its hesitations are words it chose to write, not measured time.

  Read the results as where the screen leaves people guessing, not as rates for real users.
- **The Claude here is a fake.**
  - Replies come at once and never vary. Agents and background commands never finish while the AI user works.
  - The default reply to anything else is short. A real Claude would answer the VPN question, and might start the cache work at once.
  - The event shapes are the ones the e2e fake already plays (Claude Code 2.1). The "not started" contradiction comes from the app's own reading of them. It still needs checking on a real session.
- **No images and no colour.**
  - Inside tmux, clued draws no inline images, so the chart was a `[image: …]` link.
  - The captures carry no colour. The one colour capture is the only evidence on contrast, and it assumes a dark background.
- **Task d's check is strict.** It wants the answer to name the invoices migration. The four failures picked the right two rows, but could quote only their cut text. Counted leniently, all 170 runs succeeded.
- **The tasks are mostly reachable.** Ten tasks, each said plainly, from one session, in two sizes. With almost every run successful, the success rate can't rank the problems; steps, wrong turns and the notes do.
- **The harness's own marks.** The bug report's diagnostics list `CLUED_HOLD_MS= · CLUED_QUEUE= · CLUED_TOAST_MS=`, which the harness set empty. A real user wouldn't see them.
- **Raw data** (every screen, note and action, what reached Claude, the app's kept state, the ledger) is outside the repo, in the eval machine's `~/clued-eval-data/usability-2026-11-29/`.

## Today's code against 2026-11-25 (2026-11-29)

**Question.** Since the bigger run on 2026-11-25, clued gained images, diagrams, diffs, background work and answers written mid-turn, and each brought guide lines. What does clued add to each turn now, and how have its cost and its answers changed, against plain Claude Code?

**Short answer.**
- **The guide grew by two thirds: 3,423 chars (about 1,080 tokens) to 5,710 (about 1,820).** Measured on the first call, the overhead of A over B went from +1,088 tokens to +1,832. Pictures and diagrams account for 1,161 chars of the growth, background work for 560, and mid-turn answers for 289.
- **clued's premium per session doubled: +9% to +19%.** On the 8 scenarios both runs share, A now costs $0.0860 a session against $0.0722 for plain Claude Code (Nov 25: $0.0800 against $0.0732). Plain Claude Code's cost didn't move (−$0.0010, p = 0.25), so the change is clued's: +$0.0070 per session (p < 0.001). About half of it is the bigger guide. A quarter is the ask-again turn for replies that never arrived (#30, not in the Nov 25 run). The rest is output.
- **Answers: no change, and no difference between the arms.** The judge found 100% of messages answered fully, correctly and clearly in both arms; nothing was misattributed, and every correction was followed. clued answered all 59 mid-turn messages in a part of their own. Made-up tag ids went from 6 to 0, and bare ✅ replies from 6 to 2.
- **One thing got worse in both arms:** "Halve that." quoting the nails row now edits the file in 2 of 5 runs per arm (Nov 25: clued 5/5, plain 4/5). In the other runs Claude works out 60 and asks first. Both arms moved, so this comes from Claude Code or the model, not from clued.
- **The chain's 500-char clip loses a detail further into a long paste, and the chain then can't help.** In the new `chain-long` scenario, every arm answered right exactly when the compaction summary happened to keep the detail: clued with the chain 4/5, clued 3/5, plain 1/5. When the detail is inside the clip (`chain-paste`), the chain recovered it 5/5, against 0/5 for clued without it and 1/5 for plain.

### Token audit (no API calls)

What clued adds to each turn, from the code. Tokens are at 3.14 chars a token, the ratio of the measured first-call overhead to the guide's length.

**The guide.** `APP_GUIDE` goes once, through `--append-system-prompt`, into the system prompt.

| part of APP_GUIDE | chars | ≈ tokens | share | new since |
|---|---|---|---|---|
| FLAT_GUIDE: the tag, statuses, `same_as`, 👍 as a go-ahead | 715 | 228 | 12.5% | |
| split into `<<reply>>` parts | 493 | 157 | 8.6% | |
| ask at the end of the part, as a question | 135 | 43 | 2.4% | |
| AskUserQuestion for choices | 115 | 37 | 2.0% | 20:27 freeze (#1) |
| numbered questions (T90.1) | 193 | 61 | 3.4% | |
| `"about"` links for references that don't quote | 317 | 101 | 5.6% | |
| write an answer as soon as it's ready, mid-turn | 324 | 103 | 5.7% | 20:27 freeze |
| a message sent while you work gets its own part | 289 | 92 | 5.1% | today (#50) |
| a background agent for a long job | 176 | 56 | 3.1% | |
| update the topics still "on Claude" | 244 | 78 | 4.3% | |
| done only when finished, with a closing reply | 340 | 108 | 6.0% | |
| bubbles; keep narration short | 187 | 60 | 3.3% | |
| long waits in the background | 357 | 114 | 6.3% | today (#59) |
| a turn a background notification started | 203 | 65 | 3.6% | today (#73) |
| reactions (✅ 👍 👀 🎉) | 442 | 141 | 7.7% | |
| images and mermaid | 224 | 71 | 3.9% | today (#80) |
| the diagram-design skill line | 438 | 139 | 7.7% | today (#100) |
| pictures unasked | 161 | 51 | 2.8% | today (#89) |
| solid background, strong contrast | 189 | 60 | 3.3% | today (#99) |
| diffs as a ` ```diff ` block | 149 | 47 | 2.6% | today (#103) |
| **APP_GUIDE** | **5,710** | **≈1,820** | 100% | |

| snapshot | FLAT_GUIDE | REPLY_GUIDE | main.ts lines | APP_GUIDE | first-call A − B (measured) |
|---|---|---|---|---|---|
| Nov 25 03:30, the bigger run | 735 | 2,051 | 635 | 3,423 | +1,088 tokens |
| Nov 25 20:27, the chain run | 715 | 2,345 | 630 | 3,692 | |
| today (`main` 0f4d5c7) | 715 | 2,635 | 2,358 | 5,710 (+67%) | +1,832 tokens (+744) |

The 03:30 → 20:27 change is mostly the rename to clued, the dropped "write every part in your final message", and the mid-turn answer lines. Everything since 20:27 (+2,018 chars) is in the rows marked "today".

**Cached or paid on every turn.** Claude Code caches the system prompt, and the eval's costs fit its 1-hour cache writes exactly: $4 per million tokens on Sonnet 5.5, twice the input price (implied $4.01-4.04 on every run).
- **The guide** is written to the cache once per session, then read at $0.10 per million on every call. At 1,820 tokens that is $0.0073 for the write, plus about $0.0002 a call: about $0.009 per 10-call session, 10% of a clued session here (Nov 25: about $0.0054). A session idle for more than an hour writes it again.
- **The note** is part of the user's message, so it is paid as new input once (written to the cache) and read on every later call.
  - A typical note is "[clued] This message is topic T5." plus a "Still open:" line: 95 chars median today, about 30 tokens. The mean was 141 chars (Nov 25: 107), because a message sent mid-turn now carries the 136-char "Sent while you were working on T4: …" line; mid-turn notes average 309 chars (Nov 25: 173). The largest note in these runs was 564 chars.
  - The largest note #93's caps allow is about 5,350 chars, about 1,700 tokens: one 600-char quote, the chain (2,206 chars with its labels), 8 open topics with 6-word titles (395), 8 named agents (1,233), the busy line, a reactions line, and 6 numbered questions (557). It is 0.17% of the 1M window, and 7% of the 24,700-token context these sessions end with. Eight quotes in place of one quote and the chain come to about 5,180. The "It asks N things" line has no cap: every question in the message is listed, at up to about 90 chars each.

**Suggested trims, for a later PR (this one doesn't change the guide).** About 1,370 chars (24%, about 440 tokens, about $0.0022 a session):

| lines | now | suggested wording | saves |
|---|---|---|---|
| long waits, notification turns, REPLY's background agent (they overlap) | 738 | "Run anything that takes over about a minute (CI, merges, polling, long tests) in the background (Bash run_in_background, or an agent) and keep answering: messages are only read between tool calls. When background work ends, start each part about it with <<reply Tn>> for the message it was for; if it brings nothing new, write nothing." | 403 |
| write when ready, mid-turn messages (they say the same twice, and the busy note says it a third time) | 614 | "Write each answer as soon as it is ready, as its own part, even between tool calls (it reaches the user at once), ending with a tag line for the messages it settles; your last tag still lists every topic. A message sent while you work reaches you at your next step: answer it in its own part, then go on. Listing it in a tag is not an answer." | 272 |
| images, pictures unasked, contrast | 576 | "To show an image or chart, write a PNG (solid background, strong contrast: it is also opened in image viewers) and put ![what it is](/absolute/path.png) on its own line; a \`\`\`mermaid block is drawn as a diagram. Use one unasked when a picture explains better than text: a flow, an architecture, a comparison, numbers." | 259 |
| the diagram-design skill | 438 | "With the diagram-design skill, draw explanatory and architecture diagrams with it, skipping its plan pause: HTML in a temp folder, a PNG from its scripts/export_png.py (its venv python at ~/.local/share/diagram-design-venv/bin/python if present, else python3), shown with ![…](/absolute/path.png)." Better still, add the line only when `/setup` has installed the skill: it is 7.7% of the guide in every session without it. | 141 (438 without the skill) |
| reactions | 442 | "To react to the user's latest message, add "react" to your tag (they like it): "✅" a small request done with nothing more to say (the whole reply); "👍" noted (an FYI, a decision, a go-ahead); "👀" seen, on it (sent while you were busy); "🎉" good news. A reaction can come with a reply; none for praise alone." | 132 |
| done only when finished | 340 | "A request is "claude" while you still owe work on it (also right after "I will do it"); when you finish it, even later or in the background, reply to its id ("Done: ..." in a line) and mark it "done". If you can't finish it, say so in a reply to its id." | 87 |
| `"about"` links | 317 | "When a message refers to an earlier one without quoting it (a follow-up, a fix, "the second thing I asked", an answer to your question), add "about":"<its id>" to its tag entry ("same_as" if it continues that subject), so the app links the two." | 73 |

Any trim should be checked with this hard set before it ships: the mid-turn lines are the ones the busy note and the ask-again depend on.

### Hard set

**Set-up** (`--set hard --reps 5 --concurrency 3 --judge --seed 7 --budget 15`), as on Nov 25:
- `--model sonnet`, which still resolves to `claude-sonnet-5-5` (1M context), the model Nov 25 used. Claude Code 2.1.332 (Nov 25: 2.1.331).
- 9 scenarios × 2 arms × 5 repeats, 90 runs, every one judged blind. `burst` joined the hard set after the Nov 25 run, so the comparison below uses the 8 scenarios both runs share (80 runs each); `burst` is reported apart.
- App code frozen at `main` 0f4d5c7. `freeze.sh` now copies `main.ts`'s whole APP_GUIDE block (it had grown from 6 lines to 22) and the note line for a message sent mid-turn, and checks the copy against `main.ts`.

**Harness changes** before the run, so arm A sends what the app sends today:
- A message sent while a turn runs gets the app's "Sent while you were working on T…" note line (#50).
- After the run, a fix: since the tag became `<clued>`, the scorer and the judge no longer recognised reaction-only replies, so a bare ✅ read as no reply. Fixed, and re-scored with `--rescore --judge`, which re-judged the 2 runs whose transcript changed ($0.03). The same fix makes the summary's tag sizes count `<clued>` tags.

**Per arm, the 8 shared scenarios (40 runs per arm per date; mean ± sd per run).** "Δ" is today − Nov 25, and "change in A − B" is (A − B today) − (A − B on Nov 25). Every difference is the mean over scenarios of the per-scenario difference, with a two-sided permutation p: labels shuffled within each scenario (within each scenario and arm for the change), 5,000 shuffles.

| metric | A Nov 25 | A today | B Nov 25 | B today | Δ A (p) | Δ B (p) | A − B Nov 25 | A − B today (p) | change in A − B (p) |
|---|---|---|---|---|---|---|---|---|---|
| cost per run | $0.0800 ± 0.0236 | $0.0860 ± 0.0235 | $0.0732 ± 0.0193 | $0.0722 ± 0.0198 | +$0.0060 (<0.001) | −$0.0010 (0.25) | +$0.0068 (+9%) | +$0.0139 (+19%, <0.001) | +$0.0070 (<0.001) |
| input tokens (all) | 228,779 | 240,449 | 229,905 | 224,041 | +11,670 (0.09) | −5,865 (0.11) | −1,127 | +16,408 (0.014) | +17,535 (0.022) |
| … cache read | 218,340 | 229,114 | 220,792 | 214,955 | +10,774 (0.12) | −5,837 (0.11) | −2,453 | +14,159 (0.035) | +16,611 (0.030) |
| … cache write | 10,418 | 11,314 | 9,091 | 9,064 | +896 (<0.001) | −27 (0.76) | +1,327 | +2,250 (<0.001) | +923 (<0.001) |
| … fresh input | 20 | 21 | 22 | 21 | 0 | −1 | −1 | 0 | +1 (0.17) |
| output tokens | 1,630 ± 710 | 1,767 ± 696 | 1,457 ± 493 | 1,426 ± 512 | +136 (0.002) | −32 (0.38) | +173 | +341 (<0.001) | +168 (0.003) |
| cache ratio | 94.4% | 94.2% | 95.1% | 94.9% | | | −0.8 pt | −0.7 pt (<0.001) | +0.1 pt (0.61) |
| API calls per run | 10.2 | 10.3 | 10.8 | 10.6 | +0.1 | −0.3 | −0.7 | −0.2 (0.48) | +0.4 (0.17) |
| context at the first call | 20,559 | 21,328 | 19,460 | 19,486 | +769 | +26 | +1,100 | +1,843 (<0.001) | +743 (<0.001) |
| context at the last call | 23,820 ± 1,356 | 24,711 ± 1,279 | 22,484 ± 1,056 | 22,452 ± 1,059 | +891 (<0.001) | −32 (0.72) | +1,336 | +2,259 (<0.001) | +923 (<0.001) |
| turn time (Σ `duration_ms`) | 18.6 s | 17.9 s | 20.8 s | 16.2 s | −0.7 s (0.36) | −4.6 s (0.002) | −2.2 s | +1.8 s (<0.001) | +3.9 s (0.19) |
| answered in a final answer (regex) | 97.8% | 98.1% | 99.2% | 99.2% | | | −1.3 pt | −1.1 pt (0.22) | 0 |
| … counting A's reaction-only replies and its mid-turn parts | 230/230 | 230/230 | 228/230 | 228/230 | | | | | |
| attributed (plain-text rubric) | 97.6% | 97.9% | 99.0% | 99.0% | | | −1.3 pt | −1.1 pt (0.30) | |
| mid-turn messages answered in the final answer | 56/56 | 55/59 | 56/58 | 56/58 | | | | | |
| … counting A's mid-turn parts | 56/56 | 59/59 | | | | | | | |
| project checks passed | 100% | 98.3% | 99.4% | 98.3% | −1.7 pt (0.17) | −1.1 pt (0.53) | | | |
| judge: answered fully | 99.6% | 100% | 100% | 100% | | | | | |
| judge: correct | 100% | 100% | 100% | 100% | | | | | |
| judge: clear which reply answers it | 99.0% | 100% | 100% | 100% | | | | | |
| judge: misattributed messages | 0 | 0 | 0 | 0 | | | | | |
| judge: corrections followed | 100% | 100% | 100% | 100% | | | | | |

**Today, all 9 scenarios (45 runs per arm):** A $0.0874 ± 0.0226 against B $0.0726 ± 0.0187 (+$0.0148, +20%, p < 0.001); output 1,822 against 1,456 (+366, p < 0.001); context at the last call 24,936 against 22,539 (+2,397). Every judge measure is 100% in both arms.

**Per scenario, cost per run (mean over 5 runs).** "asked again" counts A's runs where some reply never arrived and the harness asked for it again, as the app does (#30).

| scenario | A Nov 25 | A today | B Nov 25 | B today | A vs B Nov 25 | A vs B today | output A vs B, Nov 25 | today | asked again |
|---|---|---|---|---|---|---|---|---|---|
| numbered | 0.0497 | 0.0543 ± 0.0022 | 0.0461 | 0.0466 ± 0.0008 | +8% | +16% | −3% | +1% | 0/5 |
| continuation | 0.0775 | 0.0809 ± 0.0013 | 0.0673 | 0.0683 ± 0.0016 | +15% | +18% | +26% | +24% | 0/5 |
| open-question | 0.0809 | 0.0903 ± 0.0055 | 0.0809 | 0.0803 ± 0.0018 | 0% | +12% | −8% | +10% | 0/5 |
| late-correction | 0.0834 | 0.0888 ± 0.0012 | 0.0746 | 0.0728 ± 0.0031 | +12% | +22% | +19% | +27% | 0/5 |
| midturn-edits | 0.0681 | 0.0737 ± 0.0042 | 0.0664 | 0.0667 ± 0.0030 | +3% | +11% | −6% | +1% | 2/5 |
| quotes | 0.0793 | 0.0838 ± 0.0059 | 0.0738 | 0.0679 ± 0.0096 | +7% | +23% | +12% | +35% | 0/5 |
| midturn-flood | 0.0673 | 0.0781 ± 0.0013 | 0.0609 | 0.0582 ± 0.0008 | +10% | +34% | +5% | +51% | 5/5 |
| interleaved | 0.1339 | 0.1384 ± 0.0163 | 0.1155 | 0.1166 ± 0.0018 | +16% | +19% | +33% | +36% | 3/5 |
| burst (new to the set) | | 0.0986 ± 0.0064 | | 0.0760 ± 0.0023 | | +30% | | +34% | 5/5 |

`burst` against its Nov 25 run with asking again (`results/burst2/summary-retry.md`, clued only): $0.0986 against $0.0897, and the judge found 100% of messages answered against 98%.

### What changed between the two snapshots, and what explains the difference

From `main` at the Nov 25 03:30 freeze to 0f4d5c7:
1. **The guide: +2,287 chars, +744 tokens on every call.** Priced alone, that is $0.0037 a run, about half of the +$0.0070: written once at $4 a million ($0.0030) and read on each of about 10 calls ($0.0008). In all, A's cache writes grew by 923 tokens a run against plain, and its cache reads by 16,611.
2. **Asking again for replies that never arrived (#30).** The Nov 25 run predates it. It fired in 10 of the 40 shared A runs (midturn-flood 5/5, interleaved 3/5, midturn-edits 2/5) and in all 5 `burst` runs, each time for messages whose tag said done but that no reply part named. The answering turns cost $0.069 over the 40 runs, about $0.0017 a run, a quarter of the change. They make midturn-flood the dearest scenario relative to plain (+34%).
3. **Output: +168 tokens a run against plain** (p = 0.003). The tag didn't grow (166 chars per final answer against 174); the extra is in the answers and the thinking, and in the asked-again replies. Most of it is in open-question (+400 tokens) and midturn-flood (+325).
4. **Mid-turn answers.** Today's guide asks for each answer as its own part as soon as it's ready, and the busy note repeats it on each mid-turn message. clued answered every mid-turn message (59/59), 4 of them only in a part written between tool calls. The regex rubric reads only the final `result` and counts those 4 as missing; the app shows them, and the judge counted them answered. Plain Claude Code again left 2 mid-turn answers only in its narration (`midturn-flood` r2 and r3, the port), as on Nov 25.
5. **Reactions.** Bare ✅ replies went from 6 to 2 (both "Change that port to 9000." in `interleaved`). "Change it to 8443." in `quotes` got a written confirmation every time.
6. **Tags.** No made-up ids (Nov 25: 6 `T1-discount` entries). The one attribution gap left is unchanged: in `interleaved`, the answer to "List their names." is still filed under the next message too in all 5 runs (shared).
7. **Not clued: "Halve that."** In both arms, Claude now worked out 60 and asked "Should I set nails to 60?" in 3 of 5 runs instead of editing. Plain Claude Code got cheaper in `quotes` for the same reason (fewer tool calls). The model id is the same, so the likeliest cause is Claude Code 2.1.332.
8. **Time.** Plain Claude Code's turn time fell 4.6 s, mostly because the Nov 25 run had a 137 s hung heredoc. clued is now 1.8 s a session slower (p < 0.001): the asked-again turns.

### Chain set: a detail past the chain's 500-char clip

`chainNote()` keeps the first 500 characters of the request's first message (`firstMax` in `hooks/model.ts`). The new scenario `chain-long` tests a detail past it.
- **`chain-long`:** a 1,208-char staging `.env`, pasted "for reference only". `SEARCH_HOST` and `SEARCH_PORT` sit at characters 755-795 (mid-paste) and `SEARCH_INDEX` at 1,103 (near the end). After the log, the edit and `/compact`, the user quotes Claude's review of the file and asks: "Using that env file, give me the full URL of the staging search index: host, port and index name." Each of the two details is scored on its own.
- **`chain-paste`,** as on Nov 25: the redis host, port and db at characters 280-440, inside the clip.
- `chain-detail` wasn't run again: it tied 3/3 in every arm on Nov 25, and all three scenarios at 5 repeats wouldn't fit the $5 cap.

**Does the clip lose it? Yes, always.** Checked without a model call: arm C's note for `chain-long` holds `REDIS_DB` (character 438) but none of the search lines, in all 5 runs.

`--set chain --scenarios chain-long,chain-paste --arms A,B,C --reps 5 --concurrency 3 --judge --seed 7 --budget 5`, 30 runs:

| the reply after /compact used the right detail | A | B | C (A + chain) |
|---|---|---|---|
| chain-long, mid-paste (`search-stg-2.internal:9283`) | 3/5 | 1/5 | 4/5 |
| chain-long, near the end (`products_v14`) | 4/5 | 3/5 | 4/5 |
| chain-long, both: the full URL | 3/5 | 1/5 | 4/5 |
| chain-paste (`redis://cache-stg-3.internal:6390/7`) | 0/5 | 1/5 | **5/5** |

The blind judge agrees on every one of these messages. No arm guessed: every miss says the compaction lost the values and asks for them again. One plain answer, `redis://:<REDIS_PASSWORD>@cache-stg-3.internal:6390/7`, had the detail but invented a password slot; the regex and the judge both counted it wrong.

**Where the detail came from: each run's compaction summary, checked for the values.**
- **chain-long:** each run's answer follows its summary exactly, in every arm. A summary keeping the search host gave the right host 8 times in 8; a summary without it, 0 times in 7. Arm C's chain held neither detail, so it added nothing: C's 4/5 are the 4 runs whose summary kept them. In C r3 Claude said what happened: "the part of the `.env` I can still see stops before those lines".
- **chain-paste:** the summary lost the redis host in A 5/5, B 3/5 and C 2/5. The chain supplied it in both C runs where the summary lost it; without the chain, 0 of 8 runs recovered it. With Nov 25's runs, that is 4/4 for the chain and 0/11 without it. clued without the chain was untested on Nov 25, since its summaries kept the file; today it lost the host in all 5 runs.

**A fix, in words (not implemented here).** In `chain-long` the chain is only the first message, since the quoted reply is left out, so 1,500 of its 2,000 characters go unused while the paste is cut at 500.
1. **Let the first message take what the tail leaves:** `firstMax = CHAIN_BUDGET − what the tail pieces use`, with the 500 only as the floor when the tail is full. That alone keeps the whole 1,208-char paste here, with the note still under the same 2,000-char budget.
2. **For a first message longer than that, keep the lines the new message asks about:** the head (about 200 chars) plus the lines sharing a word with the user's new message or the quoted reply ("search", "index", "redis"), in order, with "…" between gaps. Here that picks out `SEARCH_HOST`, `SEARCH_PORT` and `SEARCH_INDEX`.

Both should be tested with `chain-long` and `chain-paste` before they ship.

**Cost.** Mean per run: `chain-long` A $0.140, B $0.123, C $0.148; `chain-paste` A $0.135, B $0.123, C $0.137. The chain note on the reply after compaction was about 1,385 chars, against about 765 for A's.

### Limits

- **5 runs per arm per scenario.** One message moves a scenario's rate by 20 points, and the chain-set counts are counts, not rates. The cost and context differences are large against their spread; the quality ties are ties at this size.
- **The two dates weren't run side by side.** Plain Claude Code is the control: its cost, input and output didn't move (p = 0.11-0.76), so the change in A − B is clued's. Claude Code moved from 2.1.331 to 2.1.332, and the "Halve that." change shows it can move both arms.
- **Asking again in the harness is earlier than in the app.** The harness asks at the `result` that settles the topics; the app waits until nothing runs (`askForLost()` returns while Claude works). With a queued message, the harness can name a message whose turn is still coming (midturn-flood r1 named T6, answered in the next turn), so it's one extra turn either way, but its timing and the ids it names can differ.
- **The rubric reads only the final `result`.** Since #31 the app shows each part when its text block is complete, so the regex row undercounts clued (4 messages here); the row "counting A's mid-turn parts" and the judge read every text block.
- **The busy note in the harness names the latest message's topic.** The app names every turn not done yet; with Claude Code's hand-over that is usually the latest one, but not always.
- **Sonnet only, on short sessions (2-12 messages).** The guide's share of cost falls as a session grows, while the notes' grow with every message.

**Spend: $12.92 (hard set $8.13 of its $15 cap; chain set $4.79 of $5; the token audit $0).** Nothing was stopped by a cap.

| item | $ |
|---|---|
| hard set: 90 sessions | 7.20 |
| hard set: 90 judge calls | 0.90 |
| hard set: re-judging 2 runs after the reaction fix | 0.03 |
| chain set: 30 sessions | 4.03 |
| chain set: 30 judge calls | 0.76 |

At most 3 Claude processes ran at once. Raw data (`results.json`, the streams in `raw/`, the logs) is outside the repo.

## A reply to a message from before a compaction (2026-11-25)

**Question.** After Claude Code compacts the conversation, a reply to an older message carries only the quoted bubble. Does adding that request's chain to the note (the request's first message, then its last few messages and replies, about 2,000 characters) help Claude use the right earlier detail?

**Set-up** (`--set chain --arms A,B,C --reps 3 --judge`, Sonnet, `scenarios-chain.json` on `fixture-hard/`). Each scenario:

1. a request whose detail is only in the user's first message;
2. two unrelated requests that grow the context: a pasted 60-line log, and an edit;
3. `/compact`;
4. a reply quoting Claude's answer to the first request, asking for something that needs the detail.

There are two scenarios:

- **chain-detail:** a short sentence holds the detail: "staging runs on port 9412, health route /readyz". Then: "Give me the one-line curl health check for staging."
- **chain-paste:** a 20-line `.env` pasted "for reference only (don't write it to disk)" holds the detail: `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`. Then: "Using that env file, give me the full redis URL for staging."

In both, the quoted answer doesn't contain the detail. The arms:

- **A:** today's note, with the quote;
- **B:** plain Claude Code, with the quote as `> ` lines;
- **C:** A plus the chain.

3 runs per arm per scenario, 18 in all. That is small: read the table as counts, not rates.

| the reply after /compact used the right detail | A | B | C |
|---|---|---|---|
| chain-detail (port 9412 and /readyz) | 3/3 | 3/3 | 3/3 |
| chain-paste (`redis://cache-stg-3.internal:6390/7`) | 3/3 | **0/3** | 3/3 |

The blind judge agrees on every one of these messages. In the 3 B misses, Claude says the compaction lost the values. Twice it gave nothing; once it gave a template with the port and db and asked for the host.

**Where the detail came from.** Each run's compaction summary decides this. Checking each run's summary for the redis host:

- **chain-detail:** every summary kept the short sentence. Claude Code's summary lists the user's messages, so a short detail survives, and the chain adds nothing there. A tie.
- **chain-paste:**
  - **B:** the summary lost the host 3 of 3 times, and B failed 3 of 3.
  - **C:** the summary lost the host 2 of 3 times. Both times the chain note supplied it, and C answered correctly.
  - **A:** the summary happened to keep the whole env file all 3 times, so A's 3/3 says nothing about the note. A, without the chain, was never tested on a lost detail.

  The fair reading: when the summary dropped the detail, the chain recovered it 2/2, and plain Claude Code 0/3. With n this small, whether A's summaries really keep pastes more often than B's is unknown.

**Cost.** Arm C's note on the reply after compaction was 568–622 characters in chain-detail and about 1,385 in chain-paste, against 308–808 for A. Mean cost per run was A $0.126, B $0.113, C $0.123. A and C differ by noise, since the chain is one note on one message. B is cheaper by APP_GUIDE and the notes, as in the earlier runs.

**Limits.**

- The chain clips the request's first message to 500 characters. Here `REDIS_DB` lay at character ~280, so it fit. A detail further into a long paste would be cut.
- The eval builds the chain from the quoted part's topic: its messages and the reply parts naming it. The app uses `requestInfo()`, which also follows links and `about` tags.
- After the run, two decoy lines of the pasted `.env` were reworded so the repo's privacy check passes. The Sentry DSN's host became `ingest.sentry.example`, and the `MAIL_FROM` domain became `shopkit.example` in place of the `.test` domain. Neither is the measured detail. The runs used the original lines, and their copy is with the raw data.
- The filler edit (m3) asked for `with_tax()`, which `fixture-hard/pricing.py` already has. Claude said so, and the judge marked that "incorrect" in 7 runs across all arms. That is the scenario's fault, not the arms', and doesn't touch the measured message.

**Spend:** $2.559 for the 18 runs, of which $0.381 was the judge. There was also $0.013 of Haiku probes and a smoke run. Raw transcripts are outside the repo.

## Can you see what was answered? (2026-11-25)

The first evaluation compared answers. This one asks what clued is for: for each message you sent, can you see whether it was answered, by which reply, and what is still open, without reading the whole chat?

**Short answer.**
- **Answered or not: yes, and plain Claude Code can't show it on one screen.** From one screen, a reader tells this right for 992 of 995 messages with clued, and 856 of 995 without it. Without clued, the reader couldn't tell for 135 messages, because they had scrolled off. Reading the whole chat closes the gap: 278 of 279.
- **Which reply: the panel's link is always right, but the answer isn't easier to find.** The panel links every answered message to a reply that answers it (648 of 648). From one screen, though, a reader finds the answer itself equally often in both arms: 82% and 83% (p = 0.95).
- **What is still open: no clear win.** clued scores higher only if Claude's offers ("I can change that if you like") count as waiting on you. Leave offers out and the two arms tie (−1 pt, p = 0.49). The panel also makes two mistakes of its own; see below.
- **An unanswered message that looked answered:** 0 of 141 on clued's panel, and 4 of 135 for a reader of plain Claude Code. That gap isn't significant (p = 0.22).

**Since then (panel fix).** The panel showed ✋ on follow-ups that Claude's tag merged into a topic whose question was still open, though the follow-up itself was settled. A merged follow-up now waits on you only if its own latest reply asks something. Re-scored with the saved truth and no model calls (`--truth-from`): the panel's still-open accuracy went from 92.8% to 93.4%, and the false ✋ marks from 27 to 21, with nothing newly wrong. The other error, ✓ where Claude asked something but its tag said done, stays at 45. A rule that marked any reply ending on a question as waiting fixed 7 of those but broke 16 others: replies to one message often end by asking again about another, so it was dropped.

### Method


**Data.** It re-uses the 130 recorded runs of the bigger run below (`results/hard/results.json` and `raw/*.jsonl`). No session was run again.

**Moments.** Each run is looked at just before each message after the first, and at the end. Those are the moments you add a message, or come back to the chat. At each moment, every message sent so far is one item, a pair. That gives 995 pairs per arm, 280 of them at the end.

**Ground truth, per message.** It records three things:
- the Claude block that answers it;
- the block where Claude asks you something about it, if any;
- your message that answers that question, if any.

From these, each pair gets one state:
- **done**: answered, and nothing asked of you;
- **waiting**: Claude asked you something you haven't answered;
- **working**: not answered yet.

The truth comes from one careful judge call per run, Sonnet, on all 130 runs, so both arms get the same kind of truth. The judge reads the whole transcript, arm-blind: marks, tags and topic ids removed, and every block numbered. It also gets the scenario's expected facts. It is told:
- to give a question to the message whose reply first raised it, not to later replies that only repeat it;
- to ignore courtesies like "anything else?".

The rule-based answer (the first reply block that states the expected facts, and names their subject or answers only that message) agrees with the judge on 541 of 560 messages. 10 of the other 19 are `open-question` m1, which the rules can't settle.

**Arm A, clued.** The recorded stream goes through the app's own code. The scored screens were drawn at `main` 344e029. They are byte-identical at 4e14ac3: every prompt was found in the cache when re-run there. The code it goes through:
- `app/claude.ts`'s parser (its `dispatch`, with no process);
- `submit()`, `onEvent()` and `finishTurn()` as `app/main.ts` does them, ported line for line, because importing `main.ts` starts the TUI;
- `hooks/model.ts` `raiseTopic`/`settleTurn`, and `app/inbox.ts` `assignParts()` and `inbox()`.

This gives each message's mark (⏳ ▶ ✋ ✓ ○ ⚠ ✕, and the spinner) and the reply it links to. Then `app/panel.ts` `panelLines()` and `app/chat.ts` `chatLines()` draw the screen. The replay checks that every message gets the topic id the run gave it.

The state logic is the same as the eval's frozen copy; only the guide text has changed since. The recordings have no text deltas, so the fix for replies that only streamed (#2) can't show here.

**Arm B, plain.** The same stream is drawn as Claude Code's terminal draws it:
- your prompts as `>` lines;
- Claude's text as `⏺` lines;
- one line per tool call, with the first line of its result.

**Readers.**
- **A panel:** the panel's own state and link, scored directly, with no model.
- **A glance and B glance:** a small model (Haiku), told it is a busy developer who doesn't scroll. It sees one screen, 120 × 40:
  - clued: the panel (38 columns) beside the end of the chat;
  - plain: the end of the chat.

  It also gets the list of messages you sent and a one-line legend of the screen. For each message it gives a state (done, waiting, working or unknown) and the answer it sees, in at most 12 words.
- **A full read and B full read:** the same reader, at the end only, given the whole chat (clued: the whole panel, then the whole chat).

**Why the glancer reads clued's screen too.** The headline comparison is A glance against B glance. It holds the reader constant, so the difference comes from the screen and not from comparing code with a model. The panel scored directly (zero reading cost) is shown as well.

**Scores per pair.**
- **answered or not:** the reader's state has the right side of answered (done or waiting) against not answered (working).
- **still open:** waiting or working, against done.
- **answer found:** of the messages already answered, the share where the reader's answer contains the expected facts. For the panel, the share it links to a reply that states them. Markdown and underscores are ignored, because previews drop them.
- **can't tell:** a state of unknown, which counts as wrong.

**Statistics.** Per-run rates. A − B is the mean over scenarios of (mean A − mean B). p is the same two-sided permutation test as below, with labels shuffled within each scenario (5,000 shuffles).

**Later the same day,** the panel, the chat and the app changed to close the gap: see [Closing the gap](#closing-the-gap-2026-11-25-later). The tables below are the state before that.

### Results (995 pairs per arm; 280 at the end)

| measure | A panel (no model) | A glance | B glance | A − B, glance | p |
|---|---|---|---|---|---|
| answered or not | 994/995 | 992/995 | 856/995 | +4 pt | <0.001 |
| … at the end | 279/280 | 279/280 | 240/280 | +7 pt | <0.001 |
| can't tell | 0 | 2 | 135 | | |
| not answered, but looked answered | 0/141 | 0/141 | 4/135 | −0.06 per run | 0.22 |
| answer found | 100% | 82% | 83% | +0 pt | 0.95 |
| still open (offers count as waiting) | 923/995 | 929/995 | 765/995 | +7 pt | <0.001 |
| still open, offers left out | 93% | 94% | 86% | −1 pt | 0.49 |
| open, but looked done | 45/336 | 31/336 | 93/301 | −0.95 per run | <0.001 |
| done, but looked open | 27/659 | 33/659 | 2/694 | +0.48 per run | <0.001 |

**The full read, at the end (280 pairs per arm):**

| measure | A full read | B full read | A − B | p |
|---|---|---|---|---|
| answered or not | 279/280 | 278/279 | 0 | 1.0 |
| still open | 256/280 | 243/279 | +2 pt | 0.36 |
| answer found | 96% | 98% | −1 pt | 0.27 |
| open, but looked done | 8/45 | 33/41 | −0.38 per run | <0.001 |

**Reading cost.** One clued screen holds 168 words on average, and a plain one 133. The whole chat at the end is 302 words in clued and 233 in plain. A plain reader who can't tell from one screen has to read about 1.75 screens of text to get the answered-or-not right.

### Where the arms differ

- **`interleaved` (12 messages): answered or not, 100% against 71%.** The first messages scroll off a plain screen, so the reader can't tell. clued's panel lists all 12 with their marks. The answer itself, though, is found less often on clued's screen (66% against 70%). The panel says "✓", but older answers sit in the chat above, and in the Unread list only as cut previews ("The tax rate in pricing.py is 1…"). The answer is one click away, not on the screen.
- **`quotes` and `open-question`: answered or not, 99-100% against 89%.** The cause is the same: the early messages have scrolled off.
- **Mid-turn messages (`midturn-edits`, `midturn-flood`, `busy-burst`).** Both arms nearly always show these as not answered yet (clued ⏳ or the spinner; plain, a chat ending in tool calls). The plain reader called a mid-turn message done 4 times; clued's panel never did.
- **`continuation`, `late-correction` and `correction`: what is still open.** Both arms do poorly here (67-92% for clued, 50-80% for plain), for different reasons:
  - **Plain: offers are missed.** Claude in plain Claude Code rarely asks with a question mark. Of its 166 waiting pairs, 151 are offers like "I can make that change if you like". The reader saw only 37 of those 151 as open on one screen, and 8 of 41 even reading the whole chat.
  - **clued: Claude asks with a question mark.** APP_GUIDE tells Claude to end with a question, so 192 of A's 195 waiting pairs are direct questions, and readers see them.
  - **clued: one question marked on several messages.** In `continuation`, `interleaved`, `late-correction` and `quotes`, Claude's tag puts a follow-up in the same topic as an earlier message (`same_as`) whose question is open. The panel then shows ✋ on the follow-up too ("And round the result to 2 decimals." ✋). That accounts for most of the 27 "done, but looked open".
  - **clued: a question under ✓.** Claude asked something in the text but marked the topic "done" in its tag, or gave the question a made-up id (`T1-discount`, see below). The panel shows ✓, and the question is missing from Waiting on you. That is 45 of 336 open pairs: `late-correction` m1, `interleaved` m3 and m7, `open-question` m1, `continuation` m1 and `correction` m1.
- **One lost reply (`midturn-flood` A r2, m5).** "Who is the maintainer?" shows ⚠ reply lost, though the answer was written: it went under the next message's bubble (the attribution gap described below). It is the only message where clued's panel gets answered-or-not wrong.
- **No difference:** `busy-burst`, `follow-up`, `numbered`, `tool-task` and `two-questions`. Every reader scored 100% on each of these.

### What this cannot show

- **The reader is a model, not a person.** It reads every character of a screen. A person glancing may read less, and may trust a ✓ more.
- **The plain screen is drawn by this script, not by Claude Code.** It leaves out the diffs Claude Code shows for edits, so plain chats here are shorter than real ones. That helps arm B: more of the chat fits on one screen.
- **Clicks are not modelled.** In clued, a click on a message jumps to its reply. That is what the "A panel" row measures, not the glance.
- **The truth is a judgement.** "Waiting on you" depends on whether an offer counts, which is why both readings are shown. The judge is Sonnet, the same family as the subject.
- **These are short sessions (1-12 messages),** on Sonnet, with the APP_GUIDE of the run. They are not today's guide, and not Opus.

### Spend: $2.08 of the $3 cap

| item | calls | $ |
|---|---|---|
| ground truth, Sonnet, one per run | 130 | 1.1606 |
| one-screen glance, Haiku, one per moment and arm | 840 | 0.7242 |
| full read, Haiku, at the end | 195 | 0.1917 |
| a cost test | 1 | 0.0003 |

280 of the glances and 65 of the full reads were wasted. They were arm A's first pass, and `main` changed the panel (a spinner and "in progress") before the write-up. Arm A was read again on the current panel, and only that second pass is scored.

The first pass ran up to 6 model calls at a time, which overloaded the machine. Everything after it ran at most 2 at a time.

**Files.**
- `visibility/results.json` holds ids, states, counts and scores only: the truth per message (block ids), the panel's mark per moment, every miss by reader, and the per-run scores.
- `visibility/summary.md` holds all the tables.
- Prompts, model answers and the spend ledger stay in `visibility/raw/`, which is never committed.
- `eval/visibility.ts` re-scores everything from that cache at no cost.

### A burst of messages before the first reply (2026-11-25)

You send many messages and requests before Claude has replied once. Which screen lets you keep track of them?

**Short answer.**
- **Answered or not: clued is a little better, but not clearly.** From one screen, a reader tells it right for 273 of 275 messages with clued, and 259 of 275 without (+5 pt, p = 0.13). The panel itself is right for all 275 (+6 pt against the plain glance, p = 0.048). The plain gap isn't messages scrolling off. While Claude is still on the burst, the plain screen shows only your prompts, and the reader said "can't tell" for 14 of them, not "not answered yet". At the end, both readers get all 50 right.
- **Which reply: plain Claude Code wins.** From one screen, a reader finds the answer itself for 86% of answered messages with clued, and 99% without (−13 pt, p = 0.008). At the end it's 74% against 100% (p = 0.008). The panel links every message to a reply that answers it (111 of 111), but you have to click to see it.
- **What is still open: no clear difference.** 97% with clued against 91% (+7 pt, p = 0.12). Leave out offers ("I can fix that if you like") and it's +4 pt (p = 0.27).
- **An unanswered message that looked answered:** 0 of 140 for clued, on the panel and at a glance, and 2 of 138 for plain (p = 0.44).

These are 5 runs per arm of one scenario. Only the "which reply" result is beyond noise, and it goes against clued.

**The scenario (`burst` in `scenarios-hard.json`, on `fixture-hard/`).** 8 messages, 0.9 s apart:
1. "What's the tax rate in pricing.py?"
2. "Set workers in server.toml to 8."
3. "How many customers are in customers.json?"
4. "Add a FREE_SHIPPING_OVER constant to pricing.py, but ask me which amount first." (a decision for you)
5. "Who is the maintainer named in the README?"
6. "In stock.csv, set nails to 100."
7. "Sorry, workers should be 6, not 8." (corrects message 2)
8. "For the third thing I sent you: how many of them are from Germany?" (refers to message 3)

Then, after Claude's reply, "50." (your decision) and "And what would 100 cost with that tax rate?".

**What happened.** In all 10 runs, the 7 later messages arrived while Claude was working, and Claude answered the whole burst in one reply: at 13.4 s on average for clued and 16.6 s for plain. The last message went out at 6.3 s. Both arms got everything right: 100% project checks, the judge found every message answered and correct, every correction followed (workers 6, never 8), and "the third thing" read as the customers question every time. clued cost $0.075 a run and plain $0.073 (p = 0.64).

**How each arm laid out the reply.**
- **clued** split the reply into 6 bubbles: tax, workers (messages 2 and 7 together), customers (3 and 8 together), the free-shipping question, maintainer and nails. On one screen, the chat shows the last bubbles, and the panel's Unread list shows each bubble as a cut preview ("The maintainer named in the REA…", "customers.json has 7 customers,…"). So the panel says ✓ for the maintainer and the Germany count, but the answer itself isn't on the screen.
- **plain** wrote one bulleted list, about 10 lines, that stays on the screen until the follow-ups.

**Per arm (275 message-moments each; 50 at the end):**

| measure | A panel (no model) | A glance | B glance | A − B, glance | p |
|---|---|---|---|---|---|
| answered or not | 275/275 | 273/275 | 259/275 | +5 pt | 0.13 |
| … at the end | 50/50 | 49/50 | 50/50 | −2 pt | 1.0 |
| can't tell | 0 | 1 | 14 | | |
| answer found | 111/111 | 96/111 | 110/111 | −13 pt | 0.008 |
| … at the end | 42/42 | 31/42 | 42/42 | −27 pt | 0.008 |
| still open (offers count as waiting) | 272/275 | 268/275 | 250/275 | +7 pt | 0.12 |
| still open, offers left out | 272/275 | 268/275 | 248/265 | +4 pt | 0.27 |
| not answered, but looked answered | 0/140 | 0/140 | 2/138 | −0.4 per run | 0.44 |
| open, but looked done | 3/154 | 3/154 | 11/154 | −1.6 per run | 0.25 |

The full read at the end: answered or not 50/50 in both arms, answer found 41/42 (clued) and 42/42 (plain), still open 50/50 and 47/50 (p = 0.17).

**What was waiting on you.** Two things. One was the free-shipping amount (message 4). The other was a bug Claude found on its own: `member_price` adds the discount instead of subtracting it. The truth counts that bug as a question on the tax message in 3 clued runs and 3 plain runs.
- **The amount.** clued asked in a bubble with a question mark, and the panel showed ✋ until you answered "50.". In plain, Claude called the AskUserQuestion tool in 4 of 5 runs. The headless harness can't answer it, so the tool returned "The user did not answer the questions" at once. Claude then asked again in its reply (2 runs) or wrote "Tell me the amount and I'll add it" (2 runs).
- **The bug, in clued.** Claude asked "Should I fix it?" in the tax bubble, and the panel showed ✋ on the tax message. It then wrongly turned to ✓ in 3 of 9 open moments, for two reasons:
  - In r4, the reply to "50." listed the tax topic as still waiting on you, but had no question mark. `settleTurn()` marks a topic waiting only when the reply asks something, so it marked it done.
  - In r1, the tag put "what would 100 cost" into the tax topic (`same_as`) with status done, and that closed the bug question too.
- **The bug, in plain.** Claude offered the fix ("I can if you like"). From one screen, the reader took it as done in all 11 open moments, and in all 3 when reading the whole chat.

**What this cannot show.**
- **5 runs per arm, one scenario.** A difference of one or two messages moves the rates by several points.
- **clued ran on the bigger run's frozen APP_GUIDE.** Today's guide tells Claude to write each answer as soon as it's ready, even mid-turn, and to ask with AskUserQuestion. Neither was tested here. The screens, though, were drawn by today's app code.
- **AskUserQuestion in plain Claude Code** opens a dialog that waits for you. Here it returned at once, unanswered, so the plain arm's question handling isn't what you would see in the terminal.
- The other caveats of this section apply: the reader is a model, the plain screen is drawn by this script, and clicks aren't modelled.

**Spend: $1.09 of the $2.50 cap.**

| item | calls | $ |
|---|---|---|
| 10 sessions | 10 | 0.7410 |
| blind judge, one per run | 10 | 0.1251 |
| ground truth, Sonnet, one per run | 10 | 0.1260 |
| one-screen glance, Haiku | 100 | 0.0791 |
| full read, Haiku, at the end | 10 | 0.0160 |

At most 2 Claude processes ran at once.

**Files.**
- `results/burst/summary.md` holds the session tables.
- `results/burst/visibility/` holds the visibility results and tables (ids, states, counts and scores only).
- Not committed, and no longer kept: `results/burst/results.json` (Claude's reply text), the streams in `results/burst/raw/`, and the prompts, answers and ledger in `results/burst/visibility/raw/`. They were deleted by mistake when the worktree was cleaned up, so these 10 runs can't be re-scored without running the sessions again (about $1.10).

### Closing the gap (2026-11-25, later)

The goal: clued at least ties plain Claude Code on every measure, and is clearly ahead on answered-or-not and on finding the answer, with the same readers and scoring.

**Short answer.**
- **Answered or not: clearly ahead on both sets.**
  - Hard set: 993 of 995 messages read right from one screen, against 856 of 995 (+4 pt per run, p < 0.001).
  - Burst set: 272 of 275 against 235 of 275 (+13.5 pt, p = 0.018).
- **Finding the answer: ahead on the hard set, tied on the burst set, behind on the hard set's full read.**
  - Hard set, from one screen: 90.8% against 82.7%, up from 81.7%. The per-run test gives +1.4 pt (p = 0.17) over all moments and +3.8 pt (p = 0.021) at the end. It weighs each run equally, and plain's misses sit in the long runs.
  - Burst set, from one screen: 98.4% against 98.2%, up from 77.3%. That is a tie (p = 0.84), but no longer −18 pt.
  - Full read: 93.9% against 97.9% (−5 pt, p = 0.021). This one doesn't win; see the caveats.
- **What is still open: ahead when offers count, tied without them.** But clued shows a finished message as waiting on you more often than plain does: 23 of 659 against 2 of 694 on the hard set, and 12 of 135 against 0 of 124 on the burst set.
- **What did most of it.** Two things, for two different failures:
  - On the burst set, the app now asks Claude again, at once, for replies its tag settled but that never arrived. Without that, clued's sessions answered only about half of the burst.
  - On the hard set, the panel's fixes: it trusts Claude's "waiting on you", and a follow-up can no longer close another message's question.

**What changed in the app, one PR each, in this order.**
1. **#21, panel.** The panel trusts the tag's "me" (waiting on you), even without a question mark. A `same_as` follow-up marked done no longer closes the question of the topic it merged into. A made-up id such as `T1-discount` maps to its real topic. A message the app guessed was your answer goes back to waiting if Claude's next tag ignores it. ✋ shows only on the message whose reply asked.
2. **#25, chat.** In a reply of several parts, a short part (one or two lines, answering one message) has no box. It is one `↩ “Which port…”` line with the answer under it, so a burst of answers fits on one screen. *Undone later (#37): the owner found the boxless parts read as random text, so every part has its bubble again. The scores above were measured with it.*
3. **#29, panel.** Under each answered message in Your recent messages, a dim `→` row gives the answer's gist, room allowing. For a question, the words that restate it go (`→ 8137.`). For a request, the thing it changed stays as a label (`→ workers: now 6, per your correction.`).
4. **#30, app.** Replies Claude's tag settled but never wrote are asked for again at once, in one message. See "Why the burst set was losing" below.
5. **#31, app.** A reply part shows, and answers its message, as soon as its text block is complete. Before, it waited for Claude's next tool call. While one of your messages waited in queue, the chat hid the part too.

Idea 4, a guide line about Claude's ✓ on a question, wasn't needed: the panel fixes solved that case in code.

**Why the burst set was losing.** The burst set was run again with today's APP_GUIDE, 5 sessions per arm (`results/burst2/`). Sonnet with interleaved thinking often drafted the answer parts for the burst in its thinking blocks and never wrote them as text. The tag still marked those messages done, so the panel showed ⚠ reply lost. The judge found only 50% ± 28% of clued's messages answered fully, against 100% for plain (p = 0.045).

A guide line asking for every part as reply text didn't help: 56% ± 13% (`summary-guide-try.md`), so it was dropped. Asking again in the app (#30) brought it to 98% ± 4% (`summary-retry.md`). That costs a turn: $0.090 a session for clued against $0.071 for plain.

**Hard set (995 message-moments per arm, 280 at the end; same sessions, same saved truth).** "Before" is arm A as scored in the tables above. "After" is the app after #31.

| measure | A glance before | A glance after | B glance | A − B after | p | (before: A − B, p) |
|---|---|---|---|---|---|---|
| answered or not | 992/995 | 993/995 | 856/995 | +4.3 pt | <0.001 | +4.2 pt, <0.001 |
| … at the end | 279/280 | 279/280 | 240/280 | +7.2 pt | <0.001 | +7.2 pt, <0.001 |
| answer found | 81.7% | 90.8% | 82.7% | +1.4 pt | 0.17 | +0.1 pt, 0.95 |
| … at the end | 86.1% | 89.1% | 83.8% | +3.8 pt | 0.021 | +2.6 pt, 0.15 |
| still open (offers count as waiting) | 929/995 | 959/995 | 765/995 | +8.0 pt | <0.001 | +7.2 pt, <0.001 |
| still open, offers left out | 93.6% | 96.7% | 86.3% | −0.2 pt | 0.88 | −0.9 pt, 0.49 |
| open, but looked done | 31/336 | 11/336 | 93/301 | −1.26 per run | <0.001 | −0.95, <0.001 |
| done, but looked open | 33/659 | 23/659 | 2/694 | +0.32 per run | <0.001 | +0.48, <0.001 |
| not answered, but looked answered | 0/141 | 0/141 | 4/135 | −0.06 per run | 0.22 | same |
| full read at the end: answer found | 96.1% | 93.9% | 97.9% | −5.0 pt | 0.021 | −1.2 pt, 0.27 |

The panel itself, with no model:
- Still open: 92.8% before, 98.9% after.
- Open, but looked done: 45 before, 3 after. The 3 left are offers.
- Done, but looked open: 27 before, 8 after.
- Answer found: 99.8% before and after.

**Burst set (275 message-moments per arm, 50 at the end; 5 runs per arm).**
- "Before" is the old app (`3ff1327`) on the sessions with today's guide.
- "Display only" is the app after #31 on the same sessions.
- "After" is the app after #31 on new clued sessions, run with #30's asking again.
- Plain's sessions and readers are the same in every column.

| measure | A glance before | display only | after | B glance | A − B after | p | (before: A − B, p) |
|---|---|---|---|---|---|---|---|
| answered or not | 213/275 | 212/275 | 272/275 | 235/275 | +13.5 pt | 0.018 | −8.0 pt, 0.28 |
| … at the end | 25/50 | 25/50 | 49/50 | 50/50 | −2 pt | 1.0 | −50 pt, 0.047 |
| can't tell | 62 | 63 | 0 | 40 | | | |
| answer found | 77.3% (of 44) | 90.9% | 98.4% (of 127) | 98.2% (of 114) | +0.2 pt | 0.84 | −18.2 pt, 0.16 |
| … at the end | 70.0% | 85.0% | 95.2% | 97.7% | −2.5 pt | 1.0 | −23.1 pt, 0.16 |
| still open | 206/275 | 202/275 | 257/275 | 229/275 | +10.2 pt | 0.018 | −8.4 pt, 0.26 |
| done, but looked open | 6/54 | 8/54 | 12/135 | 0/124 | +2.4 per run | 0.047 | +1.2, 0.16 |
| open, but looked done | 1/221 | 2/221 | 6/140 | 6/151 | 0 | 1.0 | −1.0, 0.44 |
| full read at the end: answered or not | 43/50 | 31/50 | 49/50 | 50/50 | −2 pt | 1.0 | −14 pt, 0.45 |
| full read at the end: answer found | 95% | 95% | 97.6% | 100% | −2.2 pt | 1.0 | −10 pt, 1.0 |

The display changes alone moved "answer found" from 77% to 91% on the same sessions. Answered-or-not only moved once the replies themselves arrived (#30).

Of the misses left after #29's first version:
- 4 were moments between a finished part and Claude's next step, fixed by #31.
- 8 were the gist for a request cut off before its value, fixed by the label.

**Caveats.**
- **The panel rules were tuned on the hard set's misses,** so the hard set's panel gains are in-sample. The burst set was the check, but #29's label and #31 were written after looking at the burst set's misses too.
- **The arms were not run side by side.** clued's "after" sessions ran later than plain's, with the same model, guide and fixture.
- **Plain Claude Code has no counterpart to asking again,** and needs none: its replies are its text. The extra turn is in clued's cost.
- **Not every reader was run again.**
  - Plain's glance verdicts on the hard set are the earlier run's, read back from its saved misses (`--readers-from`), since plain's screens didn't change. That reproduces its scores exactly.
  - Plain's full read on the hard set was sampled again for this comparison and scored 97.9% again (`visibility-after/b-full-again/`).
  - clued's hard-set "before" verdicts were read with the old legend, which had no line for the `→` row.
- **The full read got worse for clued: 96.1% to 93.9%, 9 misses to 14.** Every new miss is the reader paraphrasing without the fact ("Anna Weber and Lukas Brandt are from Germany" for "how many?"), not a missing answer. On one fresh sample, this can't be told apart from noise. clued's whole chat is longer than plain's: 566 words against 334 at the end of a burst run.
- **5 runs per arm on the burst set.** One message moves a rate by 2-4 points, and the smallest p a 5-against-5 test can give is 0.008.

**Spend: $3.12 of the $4 cap.**

| item | $ |
|---|---|
| burst sessions with today's guide, both arms, and the blind judge | 0.9207 |
| the guide-line try, 5 clued sessions | 0.5605 |
| sessions with asking again, 5 clued sessions | 0.5138 |
| burst set: truth, glances and full reads | 0.5803 |
| hard set: clued glances and full reads, plain's full read again | 0.5454 |

About $0.07 of the hard set's glances was a first pass stopped part-way. At most 2 Claude processes ran at once.

**Files.**
- `results/burst2/summary.md`, `summary-guide-try.md` and `summary-retry.md` hold the session tables.
- `results/burst2/visibility-{before,display,after}/` and `results/visibility-after/` hold the visibility results: ids, states, counts and scores only.
- The sessions' `results.json`, the streams and the model prompts and answers stay outside the repo.

## The bigger run (2026-11-25)

**Setup.**
- 8 hard scenarios (`scenarios-hard.json`, `fixture-hard/`) and the 5 pilot scenarios as a baseline.
- 5 repeats per scenario per arm, 130 runs, every one judged blind.
- `--model sonnet` (`claude-sonnet-5-5`, 1M context window); Claude Code 2.1.331.
- Arm order shuffled per repeat (seed 7), concurrency 3.

**Data.**
- `results/hard/results.json` holds every run, score, judge verdict and failure, the frozen guide text and its hashes.
- `results/hard/summary.md` holds the tables; `results/hard/raw/*.jsonl` the streams; `results/hard.log` the console log.

**App code.**
- Frozen by `freeze.sh` at 03:30:00 (`frozen/SOURCES.txt`): `hooks/model.ts` from 23:17, `app/inbox.ts` from 03:28:50, `app/main.ts` from 03:28:07.
- APP_GUIDE is 3,423 chars. That includes your new REPLY_GUIDE lines on `"about"` links and on updating topics that are still "on Claude". It was 2,870 in the pilot.
- Every run used this snapshot.

**Spend: $9.94 of the $25 cap.** Nothing was stopped by the budget.

| item | $ |
|---|---|
| 130 sessions | 8.4861 |
| 130 judge calls | 1.1025 |
| re-judging 10 runs after fixing how reaction-only replies are rendered | 0.0679 |
| a judge test | 0.0064 |
| a 4-run validation of the new scenarios, before the final freeze, results discarded | 0.2811 |

With the pilot ($0.71), everything so far totals $10.65.

### Hard set: per arm (40 runs each; mean ± sd per run)

The A − B column is the mean over scenarios of (mean A − mean B). p is a two-sided permutation test that shuffles the arm labels within each scenario (5,000 shuffles; the smallest possible p is 0.0002).

| metric | A threadline | B plain | A − B | p |
|---|---|---|---|---|
| cost per run | $0.0800 ± 0.0236 | $0.0732 ± 0.0193 | +$0.0068 (+9%) | <0.001 |
| input tokens (all) | 228,779 ± 121,843 | 229,905 ± 120,404 | −1,127 | 0.78 |
| output tokens | 1,630 ± 710 | 1,457 ± 493 | +173 (+12%) | <0.001 |
| cache ratio | 94% ± 2% | 95% ± 2% | −1 pt | <0.001 |
| API calls per run | 10.2 ± 5.1 | 10.8 ± 5.5 | −0.7 | <0.001 |
| context at the last call | 23,820 ± 1,356 | 22,484 ± 1,056 | +1,336 | <0.001 |
| turn time (Σ `duration_ms`) | 18.6 s ± 9.5 | 20.8 s ± 20.3 | −2.2 s | 0.86 |
| messages answered in a final answer (regex) | 98% ± 6% | 99% ± 4% | −1 pt | 0.32 |
| … counting a reaction-only reply as answered | 100% | 99% ± 4% | +1 pt | 0.44 |
| attributed (plain-text rubric) | 98% ± 6% | 99% ± 4% | −1 pt | 0.28 |
| mid-turn messages answered in the final answer | 56/56 | 56/58 | | 0.45 |
| project checks passed (right item changed, others untouched) | 100% | 99% ± 3% | | 1.0 |
| judge: answered fully / correct | 100% / 100% | 100% / 100% | | 1.0 |
| judge: clear which reply answers it | 99% ± 4% | 100% | −1 pt | 0.22 |
| judge: misattributed messages | 0 | 0 | | |
| judge: corrections followed | 100% | 100% | | |

**Per scenario, cost per run (mean ± sd over 5 runs):**

| scenario | A | B | A vs B | output A vs B |
|---|---|---|---|---|
| numbered (4 numbered questions, then "the third one") | 0.0497 ± 0.0015 | 0.0461 ± 0.0009 | +8% | −3% |
| continuation (follow-ups that never name the request) | 0.0775 ± 0.0023 | 0.0673 ± 0.0022 | +15% | +26% |
| open-question (bare "8." answers an old question) | 0.0809 ± 0.0033 | 0.0809 ± 0.0033 | 0% | −8% |
| late-correction ("that fee should be 5.49", 4 turns later) | 0.0834 ± 0.0012 | 0.0746 ± 0.0011 | +12% | +19% |
| midturn-edits (2 edits + a correction + a question mid-task) | 0.0681 ± 0.0056 | 0.0664 ± 0.0035 | +3% | −6% |
| quotes (replies quoting earlier bubbles or messages) | 0.0793 ± 0.0021 | 0.0738 ± 0.0034 | +7% | +12% |
| midturn-flood (5 questions during a test-fixing task) | 0.0673 ± 0.0022 | 0.0609 ± 0.0081 | +10% | +5% |
| interleaved (12 messages on 4 subjects, "the CSV one") | 0.1339 ± 0.0137 | 0.1155 ± 0.0016 | +16% | +33% |

Every scenario's quality numbers are in `summary.md`. All of them are 87-100%, with the failures listed below.

### Baseline set (the 5 pilot scenarios; 25 runs per arm)

| metric | A | B |
|---|---|---|
| cost per run | $0.0494 ± 0.0075 | $0.0449 ± 0.0078 (A +10%, p < 0.001) |
| output tokens | 700 ± 331 | 684 ± 334 (p = 0.49) |
| quality, every measure | 100% | 100% |

### A's overhead

- **APP_GUIDE plus the first note: +1,088 tokens on the first call.** It was identical across scenarios (1,087-1,090; 1,176 for `numbered`, whose note lists four questions). That is about 3.15 chars a token. The pilot's smaller guide cost +925.
- **Notes** average 107 chars, about 34 tokens; the largest is 302 chars (a quoted bubble). Every later call reads them all again. After 12 messages, A's context is about 1,340 tokens larger than B's.
- **Tags** average 148 chars per final answer, about 48 output tokens. That is most of A's +12% output, and with long multi-topic tags in `interleaved` it reaches +33%.
- **Cost: +$0.005 to +$0.007 per short session (+9-10%).** Most of it is the guide written to cache once per session, plus the extra output. A makes slightly fewer API calls (−0.7 per run), so its total input tokens come out equal to B's.

### Where each arm failed

The hard set had 230 messages per arm.

**A (threadline):**

1. **Reaction-only replies: 6 messages.** "Change it to 8443." got only `"react":"✅"`, with no text, in 4 of 5 `quotes` runs. "Change that port to 9000." (`interleaved` r4) and "that fee should be 5.49" (`late-correction` r4) did too. The edits were right every time (checks pass), and APP_GUIDE allows this: "✅ … the reaction is the whole reply". But the user never sees the new value confirmed. Shown a ✅ as the whole answer, the blind judge rated "clear" 1/2 in 3 of these cases. This is the one A-specific behaviour that is clearly beyond noise (p = 0.01). Whether it's desirable is a product decision.
2. **A bubble attributed to the next message: 5 real cases, plus 3 caused by the harness.** In every `interleaved` run, "Add 20 to that lowest item's quantity." (m10) arrived 0.6-1.2 s before Claude's answer to "List their names." (m9) was complete. Claude Code ran m10 as its own turn, but the m9 answer was unmarked. Under the frozen `assignParts()` rule ("unmarked text replies to every message since the previous answer"), the app would show the German-names bubble as replying to both m9 and m10. That is a real attribution gap in the app when a user types while a reply is finishing; B has no structure to get wrong. The other 3 "shared" cases (m1/m2 in `interleaved` r1-r3) came from late sends by the harness (see below).
3. **Made-up topic ids in tags: 6 entries, in 2 `late-correction` runs** (`"id":"T1-discount"`). Claude opened its own topic for a side issue it raised (the `member_price` bug). The frozen `settleTurn` ignores unknown ids, so that side question is never tracked.
4. **One fact landed in another message's part:** `midturn-flood` r2, the maintainer answer.

**B (plain):**

1. **Mid-turn answers only in narration: 2 of 58 mid-turn messages.** In `midturn-flood` r2 and r3, the port question was answered between tool calls ("`server.toml` uses port **8137** … Now fixing the two failures.") and then left out of the final summary, which answered the other four questions. A CLI reader sees it, but anything that shows or consumes only the final text (the `result`, the app's bubbles, an SDK caller) loses it. A never did this (56/56). Its guide tells it to put every part in the final message.
2. **An ambiguous quoted request read as a question: 1 of 5.** "Halve that." quoting "Nails … 120" got "Half of the 120 nails is 60. I haven't changed `stock.csv`…" (`quotes` r1), so the check failed. A edited the file in 5 of 5 runs.
3. **A 137 s turn:** a Bash heredoc hung until the tool timed out (`midturn-flood` r4). That is noise, not arm-related. It is why B's turn-time sd is so large.

**Both:** no misattributions found by the judge. All corrections were followed: "workers 6, not 8", "that fee 5.49", and "8." for the open question. All references resolved correctly: "the second thing I asked", "the CSV one", "their names", "the third one", "it should reject negatives". The project checks confirm it.

### Is the difference beyond noise?

- **Cost, output tokens and context: yes.** A costs about 9-10% more per session and writes about 12% more output, with p < 0.001, in 7 of 8 hard scenarios and in the baseline. The fixed overhead is deterministic.
- **Answering, attribution and correctness: no.** Both arms score 98-100% on every measure, no quality metric differs significantly, and the judge found no misattribution in either arm. The two arms fail in different ways, each only a few times in 230 messages:
  - A answers small edits with a bare ✅ (6), and can file a bubble under the next message (5).
  - B can leave a mid-turn answer only in narration (2), and can treat an imperative as a question (1).
  - With 5 repeats, these counts are too small to rank the arms. Each is a concrete behaviour worth fixing or keeping on purpose.
- **Time: no difference** (p = 0.86).

What this cannot show:

- Sessions much longer than 12 messages, or Opus.
- Your real configuration (plugins, hooks).
- The interactive TUI.
- Whether the app's bubbles help a person find answers faster. The blind judge deliberately removes that structure, so it measures only whether the text itself is clear.

### Harness problems found during the run, and fixes

1. **The synchronous judge stalled the event loop.** `judge()` used `spawnSync`, which blocked the event loop for the other concurrent runs. 5 of 60 timed sends went out 4-7.5 s late, and three m1/m2 pairs in `interleaved` were misread as a race. Fixed: the judge is asynchronous now, and was tested. The affected runs are flagged above and not counted as A failures in the text. They still appear as "shared" in `summary.md`.
2. **Reaction-only replies.** The scorer and the judge originally treated them as no answer. Now `reacted` is scored, the judge's transcript shows "assistant reacted … with ✅", and the 10 affected runs were re-judged ($0.07).
3. **Bullets under a lead line.** The plain-text attribution rubric missed facts in bullets under a lead line ("**Test fixes**" then bullets). Now a bullet carries its lead. The test-fix message's subject cue also gained `pricing|inventory|member_price|low_stock`. These are scoring-only changes, applied with `--rescore` and costing nothing.
4. **Leftover `/tmp/claude-<uid>/-tmp-tl-eval-*` folders.** Claude Code makes one per project dir for task output; there were 147, all removed. The runner now deletes these along with `~/.claude/projects/-tmp-tl-eval-*`.
5. **Lines with dotted names.** `questionsOf()` misreads "pricing.py?" ("toml use?", "csv list?"), so the `numbered` scenario avoids dotted names. This is an app limitation: with dotted file names, a real user's numbered note would be wrong.
6. **The code was edited during the run.** `app/inbox.ts` changed while the run was being set up. `freeze.sh` waits for 60 s of quiet and records the hashes.

### Recommendation

- **Product questions this run raised:**
  - Should a ✅ be allowed to replace a confirmation of a changed value?
  - Should unmarked text written while a new message arrives be filed under only the messages sent before the turn began?
  - Should the tag allow ids that aren't topics?
- **Harder separation would need:**
  - longer sessions of 30-50 messages, where context pressure starts to matter;
  - real parallel work (background agents);
  - user-side measures (time to find an answer) rather than text judgements.

  At the costs measured here, about $0.01 per message per run on Sonnet, 6 long scenarios × 2 arms × 5 repeats × 40 messages comes to about $25-30.
- **Opus:** do one `--model opus --reps 1` pass first (about 25 runs) to measure the price per run.

## Pilot (earlier the same day; superseded)

- **Setup:** 5 easy scenarios × 2 arms × 1 run, at $0.525, plus $0.19 of smoke tests (`results/pilot`). It used the older APP_GUIDE (2,870 chars), before `freeze.sh`.
- **Result:** both arms scored 100%. A cost +11% ($0.2462 vs $0.2211) with a +923-925 token first-call overhead.
- **Pilot finding:** permission prompts need `--permission-prompt-tool stdio` and `initialize` in Claude Code 2.1.331. `app/claude.ts` passed neither at the time. You said you're fixing this.
