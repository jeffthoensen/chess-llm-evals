# chess-llm-evals

An eval harness, built on [promptfoo](https://www.promptfoo.dev/), that measures how well Claude models solve chess puzzles and explain the move they chose.

Each test gives the model a position (FEN) and the side to move. The model must return:

```json
{"move": "e2e4", "explanation": "One or two sentences."}
```

Chess works well as an eval domain because the ground truth is checkable. A move is legal or it isn't, and an engine can say how much worse it is than the best move. The explanation is the hard part: it's free text, so it needs an LLM judge, and the judge in turn needs calibrating against human labels.

## What each scorer measures, and why it exists

| # | Scorer | Check | Why |
|---|---|---|---|
| 1 | [format](scorers/format.ts) | The output contains JSON with a UCI `move` and a 1-400 char `explanation`. | Every other scorer depends on it. It separates "didn't follow instructions" from "can't play chess". |
| 2 | [legality](scorers/legality.ts) | The move is legal in the position (chess.js). | Illegal and hallucinated moves are the most common LLM chess failure, and the cheapest to detect. |
| 3 | [correctness](scorers/correctness.ts) | The move equals the puzzle's first solution move. | The puzzle's own ground truth. |
| 4 | [quality](scorers/quality.ts) | Centipawn loss vs Stockfish's best move at fixed depth 15. Pass if under 150 cp. | Puzzles often have more than one winning move (an alternate mate, a different winning capture). Exact match counts those as failures; this scorer doesn't. |
| 5 | faithfulness ([rubric](promptfooconfig.yaml)) | An LLM judge, given an ASCII board, checks that every piece and square the explanation mentions exists as described, and that the explanation describes the chosen move. | A right move with a made-up explanation is a failure that scorers 1-4 can't see. The judge does not grade move quality. |

The judge is Claude Opus 5.5, so neither model under test grades its own output. It uses a [verdict-only template](prompts/judge.json): promptfoo's default asks the judge to return a `reason` field, and Anthropic's safety classifier refuses some of those requests as `reasoning_extraction`.

## Dataset

[data/puzzles.csv](data/puzzles.csv) holds 40 puzzles from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0): 10 each of `mateIn1`, `mateIn2`, `hangingPiece` and `fork`, rated 800-2000. [scripts/sample-puzzles.ts](scripts/sample-puzzles.ts) regenerates it from the full DB with a fixed seed. Lichess updates the DB monthly, so the same seed reproduces the sample only for the same snapshot.

In the Lichess file, the FEN is the position *before* the opponent's last move. `Moves[0]` is that opponent move, and the first solution move is `Moves[1]`. The sample script plays `Moves[0]` first and stores the resulting position, and a unit test checks this. Without that step, every "solution" would be scored against the wrong position.

## Experiment

- Models: `claude-haiku-5-5` and `claude-sonnet-5-5`, with up-front thinking off.
- Prompt: [plain](prompts/plain.txt). A second prompt that asked the model to list candidate moves before answering was dropped (see Known limitations).
- Each puzzle runs 3 times per model. Results are pass rates over all runs, with the min-max across runs.

**Why no temperature setting:** the original design called for temperature 0.7. Current Claude models return a 400 error for `temperature`, `top_p` and `top_k`, so every model samples at its fixed default. The 3 repeats still measure run-to-run variance.

**Why thinking is off:** to measure what the model does in a single pass, and to keep cost predictable.

## Results

First full run, 2026-12-19: 40 puzzles × 2 models × 3 repeats = 240 answers, each graded by all 5 scorers.

| Model | n | Format | Legality | Correctness | Quality | Faithfulness | Refused |
|---|---|---|---|---|---|---|---|
| Haiku 5.5 | 120 | 91% (85-95) | 71% (70-73) | 18% (13-23) | 18% (13-23) | 35% (33-40) | 0% |
| Sonnet 5.5 | 120 | 98% (95-100) | 93% (90-95) | 55% (45-63) | 55% (45-63) | 63% (62-67) | 1% |

Pass rate over all 3 runs, with the lowest and highest single-run rate in parentheses. 3 of 240 judge calls returned no verdict and are left out of the faithfulness rate. Reproduce with `npm run eval` and `npm run summarize`.

What it shows:

- **Sonnet solves about three times as many puzzles as Haiku** (55% vs 18%).
- **Haiku plays an illegal move in about 1 of 3 answers.** Sonnet does in about 1 of 14.
- **One run is not enough.** Sonnet's correctness ranged from 45% to 63% across the three runs of the same 40 puzzles.
- **Quality matched correctness exactly.** Every wrong but legal move lost at least 495 centipawns, and every correct move was within 59 of Stockfish's best. These puzzles have one clearly winning move each, so the quality scorer found no alternative good moves to credit. It matters more on positions with several reasonable moves.
- **Faithfulness is higher than correctness.** Models often describe the board accurately and still pick the wrong move.
- **Sonnet refused 1 answer.** On a mate-in-2 it wrote analysis despite the prompt asking for JSON only, and the API's safety classifier stopped it as `reasoning_extraction`. It counts as a fail.

## Judge calibration

An LLM judge is only useful if it agrees with a human. To measure that:

```bash
npm run labels:export      # writes 20 random judged explanations to data/human_labels.csv
# fill in the human_pass column with true/false
npm run labels:agreement   # percent agreement and Cohen's kappa
```

Kappa corrects for agreement by chance. If the judge passes 90% of explanations, it will match a human on most rows even if it's useless, and kappa exposes that.

## Known limitations

- **Judge bias.** LLM judges are lenient and favor fluent text. The judge sees the model's whole answer next to an ASCII board, and it is told to ignore instructions inside the answer. A model could still try to talk the judge into a pass. Calibration against human labels is the check on this.
- **Small sample.** 40 puzzles, 10 per theme. A difference of a few points between cells is noise. Per-theme numbers are too small to report.
- **Sampling variance.** Temperature can't be set, so results vary run to run. The min-max across 3 repeats shows how much.
- **Puzzle-solution ground truth.** Correctness only accepts the first move of the Lichess solution. The quality scorer partly fixes this. It is itself limited by engine depth: depth 15 with the small Stockfish network can misjudge deep tactics.
- **No prompt comparison.** The original design compared the plain prompt with one that asked the model to list 3 candidate moves and their threats before answering. Sonnet 5.5 refused some of those answers with category `reasoning_extraction`: the API's safety classifier read the request as asking the model to reproduce its reasoning. Shortening the prompt, per [Anthropic's guidance](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback#keep-reasoning-in-thinking-blocks), cut the refusals to 1 in 10 but didn't remove them. The prompt was dropped rather than reworded until it got past the classifier. A sanctioned way to compare would be plain vs. adaptive thinking.
- **Format affects every other scorer.** An unparseable answer fails all five scorers, so a format regression looks like a chess regression unless you read the format column first.

## How to run

Needs Node 26.15.1 or later (earlier Node 26 releases have a critical JSON.parse vulnerability, CVE-2026-143945).

```bash
npm ci --ignore-scripts
npm test                   # unit tests, no API calls
npm run sample             # optional: regenerate data/puzzles.csv (~300 MB download)
export ANTHROPIC_API_KEY=... # set it in your shell; never commit it
npm run eval               # full matrix: 240 model calls + 240 judge calls
npm run summarize          # results table
```

If some calls fail (for example, the API account runs out of credits), `npm run eval:retry` reruns only the failed answers into `output/retry.json`, and `npm run summarize -- output/retry.json` merges them, keeping exactly 3 answers per puzzle.

`npm run eval:ci` runs the cheap subset CI uses: 10 puzzles, scorers 1-3, 1 run.

## CI

[.github/workflows/eval.yml](.github/workflows/eval.yml) runs on every pull request:

1. Unit tests, type check, `npm audit` and `npm audit signatures`. No API key needed.
2. The CI subset against both models. It fails if the legality rate drops below [baseline.json](baseline.json), or if more than 10% of API calls error.

No API key is stored in GitHub. The eval job uses [Workload Identity Federation](https://platform.claude.com/docs/en/manage-claude/wif-providers/github-actions): GitHub signs a short-lived identity token for the run, and Anthropic exchanges it for an API token that expires in 10 minutes. promptfoo's built-in Anthropic provider requires an API key, so CI uses [providers/claude.ts](providers/claude.ts), a thin wrapper on the official SDK that handles the exchange. Fork PRs get read-only permissions from GitHub, so they can't get a token, and the eval job skips.

## Security

- Dependencies install with `--ignore-scripts` and are pinned exactly, with a committed lockfile.
- Model output is untrusted: its size is capped before parsing, and moves are regex-checked before they reach chess.js or Stockfish.
- Stockfish runs in a child process. Loaded in-process, its WASM build replaces `globalThis.fetch`, which silently broke the judge's API calls. A test guards this.
- promptfoo telemetry and update checks are off. Results are never uploaded (`promptfoo share` is not used).
- A gitleaks pre-commit hook blocks commits that contain secrets.

## License

MIT for the code. Puzzle data: CC0, from Lichess.
