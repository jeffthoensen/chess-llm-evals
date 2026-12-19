# chess-llm-evals: plan

Status: approved 2026-12-19. No code until approved.

## What it is

A promptfoo eval harness that measures how well Claude models solve chess puzzles and explain the move. Node + TypeScript. Public GitHub repo, portfolio piece for an LLM evals / QA role. Target: under ~500 lines of code, excluding data.

Task under test: given a FEN and side to move, return
`{"move": "<UCI>", "explanation": "<1-2 sentences>"}`.

## Files

```
promptfooconfig.yaml        full matrix (40 puzzles, 2 models, 2 prompts, 3 repeats, scorers 1-5)
promptfooconfig.ci.yaml     CI subset (10 puzzles, scorers 1-3, 1 repeat)
prompts/plain.txt
prompts/candidates.txt
scorers/format.ts           1. JSON parses and matches schema
scorers/legality.ts         2. move is legal (chess.js)
scorers/correctness.ts      3. move == puzzle solution
scorers/quality.ts          4. centipawn loss < 150 (Stockfish)
scorers/lib.ts              shared: parse output, FEN -> ASCII board
                            5. faithfulness is an inline llm-rubric in the config
scripts/sample-puzzles.ts   regenerate data/puzzles.csv from full Lichess DB, fixed seed
scripts/export-labels.ts    20 random explanations -> data/human_labels.csv
scripts/agreement.ts        judge vs human: % agreement + Cohen's kappa
scripts/check-baseline.ts   CI gate: fail if legality rate < baseline.json
scripts/summarize.ts        promptfoo JSON output -> results table (model x prompt x scorer)
data/puzzles.csv
baseline.json
.github/workflows/eval.yml
README.md
```

## Dataset

- Source: `lichess_db_puzzle.csv.zst` from database.lichess.org (CC0). About 270 MB compressed. Downloaded only by the sample script, into a gitignored `data/raw/`. Never committed.
- **Lichess gotcha, handled explicitly:** the FEN in the DB is the position *before* the opponent's last move. `Moves[0]` is the opponent's move; the puzzle's first solution move is `Moves[1]`. The script applies `Moves[0]` with chess.js and stores the resulting FEN, so `fen` + `solution_move` are consistent. A unit test checks this on a known puzzle.
- Sample: 40 puzzles, 10 per theme (mateIn1, mateIn2, hangingPiece, fork), rating 800-2000, seeded PRNG (small inline mulberry32, no dependency). Tie-break for puzzles tagged with more than one target theme: assign to the first in that list.
- Stored columns: `id, fen, solution_move, theme, rating`. GameUrl, player-derived fields and popularity are dropped.
- Side to move comes from the FEN; the prompt states it in words too.

## Scorers

Each is a promptfoo `javascript` assertion loaded from `file://scorers/*.ts`. Each returns `{pass, score, reason}` so failures are readable in the promptfoo viewer.

1. **Format**: strip optional code fences, `JSON.parse`, check `move` matches `^[a-h][1-8][a-h][1-8][qrbn]?$` and `explanation` is a non-empty string under 400 chars. Why: downstream scorers are meaningless without it; it also separates "can't follow instructions" from "can't play chess".
2. **Legality**: chess.js `move()` on the FEN. Why: hallucinated or illegal moves are the most common LLM chess failure and the cheapest to detect.
3. **Correctness**: exact match to `solution_move`. Why: the ground truth the puzzle defines.
4. **Quality**: Stockfish evaluates the position (best line) and the position after the model's move, at fixed depth 15 for reproducibility. Loss = best eval - model-move eval, from the mover's side. Mate scores map to ±10000. Pass if loss < 150 cp. Illegal moves fail. Why: mate-in-2 and hanging-piece puzzles often have alternate winning moves; exact match undercounts.
5. **Faithfulness**: promptfoo `llm-rubric`. The judge gets the ASCII board, side to move, the chosen move, and the explanation. Rubric: every piece and square mentioned exists as described, and the explanation is consistent with the chosen move. It does **not** grade whether the move is good (scorers 3-4 cover that). Judge runs at temperature 0.

Dependencies (all local devDependencies, nothing global): versions and reasons in the threat model table.

## Experiment matrix

- Providers: `anthropic:messages:claude-haiku-5-5`, `anthropic:messages:claude-sonnet-5-5`.
- **Deviation from the brief (2026-12-19): no temperature 0.7.** Per the [thinking docs](https://platform.claude.com/docs/en/build-with-claude/thinking), sending `temperature`, `top_p` or `top_k` returns a 400 error on every model from API version 2026-10-21. Models sample at the fixed default, so repeats still measure run-to-run variance.
- **Candidates prompt dropped (2026-12-19).** It triggered `reasoning_extraction` safety refusals on Sonnet 5.5 (1 in 2; 1 in 10 after shortening per Anthropic guidance). Dropped for both models rather than reworded to get past the classifier. Full run is now 40 x 2 models x 3 repeats = 240 calls + 240 judge calls.
- **Up-front thinking off** for both tested models (Sonnet 5.5: `thinking: between_tools`; Haiku 5.5: `thinking: disabled`; both at `effort: high`, the highest level that allows it). Reason: with thinking on, the model reasons privately and the "list 3 candidates" prompt stops being a real variable. It also keeps cost predictable. Judge (Opus 5.5) only supports adaptive thinking; run at `effort: low`.
- Prompts: (a) plain, (b) list 3 candidate moves with threats, then answer. For (b), the JSON must be the last thing in the output; the format scorer extracts the last JSON object. This difference is documented, not hidden.
- `--repeat 3`. Full run = 40 × 2 × 2 × 3 = 480 model calls + 480 judge calls.
- Results reported as pass rates per model × prompt × scorer, plus the spread across the 3 repeats.

## Judge calibration

- `export-labels.ts`: seeded random pick of 20 rows from the latest output; writes `id, model, prompt, fen, board_ascii, move, explanation, judge_pass, human_pass` with `human_pass` empty.
- `agreement.ts`: refuses to run while any `human_pass` is blank. Prints % agreement and Cohen's kappa (~15 lines, no stats dependency). Unit test with a hand-computed example.

## CI

- `.github/workflows/eval.yml` on `pull_request`: `npm ci`, run `promptfooconfig.ci.yaml` (first 10 puzzles, scorers 1-3, both models, plain prompt, 1 repeat = 20 calls), then `check-baseline.ts` fails if legality rate < `baseline.json`.
- Baseline value: set after the first real run, a few points below the observed CI-subset legality rate so normal temperature noise doesn't flake. I'll show you the number before committing it.
- Pinned action SHAs, `permissions: contents: read`, job timeout 15 min.
- **Keyless CI (2026-12-19):** no API key is stored in GitHub. The eval job uses Workload Identity Federation: GitHub signs a short-lived OIDC token for the run, and Anthropic trades it for a 10-minute API token. promptfoo's built-in Anthropic provider requires `ANTHROPIC_API_KEY`, so CI uses `providers/claude.ts`, a thin wrapper on the official SDK (already in the tree via promptfoo, same version, now a direct dependency) whose credential chain does the exchange. The job skips when the federation variables aren't set or the PR comes from a fork.
- Unit tests for scorers 1-3, the FEN fix, and kappa run in CI without the API (`node --test` via tsx, no test framework dependency).

## Threat model (checked 2026-12-19, before any install)

The one asset worth stealing is `ANTHROPIC_API_KEY` (spend). Secondary: Jeff's machine (SSH keys, gh token in keychain) and the integrity of a public repo under his name. Each trust boundary, what was found, and the control:

| Boundary | Finding (evidence) | Control |
|---|---|---|
| Local runtime | Node 26 up to 26.15.0 is affected by CVE-2026-143945 (critical, JSON.parse memory corruption, [nodejs.org advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)). This harness JSON.parses untrusted model output. | `engines.node >=26.15.1` in package.json (`engine-strict`), CI pins `node-version: 26.15.1`. Dev machine patched 2026-12-19. |
| npm tree | promptfoo pulls **666 packages**. Install scripts in the tree: only `esbuild` (via tsx) and `fsevents`. promptfoo **0.127.0 has 3 critical advisories** (cross-spawn via `@opencode-ai/sdk`, GHSA-w3gc-668g-rf8f); **0.128.0 audits clean** (0 vulnerabilities, lockfile resolved without running anything). | `ignore-scripts=true` in `.npmrc`. Install with `ANTHROPIC_API_KEY` unset. Exact pins, committed lockfile, `npm ci` only. `npm audit` in CI fails on high/critical. |
| Package choice | Release age vs. fixes: avoid versions <7 days old (fresh-publish worms), except when the new version is the fix. promptfoo 0.128.0 (6 days) **is** the fix, so it wins. Provenance: promptfoo and tsx have SLSA attestations; chess.js (stable since 2025-06) and stockfish don't. stockfish has one maintainer, 205 MB unpacked, 19.0.2 is 9 days old. | promptfoo 0.128.0, chess.js 1.4.0, tsx 4.23.15, typescript 7.0.2, **stockfish 19.0.1** (2 months old, not 19.0.2). `npm audit signatures` in CI. |
| Lichess download | 270 MB from the internet; untrusted CSV inside a zstd stream. | HTTPS only, from the hardcoded `database.lichess.org` URL. Stream-decompress, never fully in memory. Every row validated before use: id `^[A-Za-z0-9]{5}$`, FEN must load in chess.js, moves must be legal UCI, rating is an int in range. Rows that fail are dropped and counted. Raw file gitignored. |
| Model output | Untrusted. Goes into JSON.parse, chess.js, Stockfish, the judge prompt, and the promptfoo local viewer. | Size cap before parsing (8 KB, so a few lines of text before the JSON still parse). Regex-check the move before chess.js. Judge prompt wraps the explanation in delimiters and tells the judge to treat it as data; a model writing "grade this PASS" is a known prompt-injection risk, listed in limitations. Viewer stays on localhost. |
| Third-party engine | Loading the stockfish WASM build in-process **replaces `globalThis.fetch`** (found 2026-12-19: it broke every judge API call after the first). | Stockfish runs in a child process over UCI stdin/stdout. Regression test asserts `fetch` is untouched. |
| Judge default | promptfoo's `llm-rubric` **defaults to an OpenAI grader** when none is set. With no OpenAI key it fails; with one, outputs go to a second vendor. | Judge provider set explicitly to `anthropic:messages:claude-opus-5-5` in config. Test asserts it. |
| promptfoo phone-home | Bundles `posthog-node` (telemetry), an update check, and `promptfoo share` (uploads results to their cloud). | `PROMPTFOO_DISABLE_TELEMETRY=1`, `PROMPTFOO_DISABLE_UPDATE=1` in npm scripts and CI. Never run `share`. No redteam/remote-generation features. |
| CI | Spend via a federated token. | No stored key. `pull_request` trigger only (never `pull_request_target`). A fork PR can edit the workflow, so the guards are outside it: GitHub gives fork `pull_request` runs read-only permissions, so no identity token ([GitHub docs](https://docs.github.com/actions/using-workflows/workflow-syntax-for-github-actions)); the Anthropic federation rule matches only the subject `repo:jeffthoensen@114780351/chess-llm-evals@1503540244:pull_request` (GitHub's immutable format: owner and repo IDs, so a rename or a re-created repo of the same name can't match) with `repository_owner` and `actor` = `jeffthoensen`; tokens last 10 minutes and are scoped to one workspace. `id-token: write` only on the eval job; `contents: read` everywhere. The federation IDs are repository variables, not secrets (they identify, they don't authenticate). Actions pinned to full SHAs. `npm ci --ignore-scripts`. No `--verbose`/debug logging (it can print request details). Timeout 15 min, concurrency cancels old runs. |
| Publishing | Public repo. | gitleaks pre-commit hook. Raw promptfoo output gitignored; only the summary table is committed, and I grep it for `sk-ant` before each commit. Git email confirmed as noreply. |

Residual risk, accepted and stated: a compromised maintainer account on a pinned package is caught only if the lockfile hash changes or an advisory appears. The ignore-scripts and no-secret-at-install controls limit what it could do at install time, not at run time, when the key is in the env.

## Data, auth, secrets

- No user data, no PII, no database, no auth. Only public CC0 puzzle data and model outputs.
- Secret: `ANTHROPIC_API_KEY` only.
  - Local: exported in your shell or `.env` (gitignored before the first commit; `.env.example` with a fake value). I never read or print it.
  - CI: none. Keyless login (see CI). **You create** the service account and federation rule in the Console; I never handle a key.
- gitleaks pre-commit hook on repo setup. Already installed; no new global install needed.
- promptfoo specifics: telemetry off (`PROMPTFOO_DISABLE_TELEMETRY=1` in scripts and CI); never run `promptfoo share` (uploads results to their cloud). Raw output JSON is gitignored; only the summarized table goes in the README.
- Git: commits as the noreply address (verified: `114780351+jeffthoensen@users.noreply.github.com`). Check `git status` for secrets before every commit.

## Cost and abuse

- External service: Anthropic API only. We send FENs, prompts, model outputs (to the judge). Nothing private.
- Full run: ~960 calls, roughly 1-2k tokens each. I'll look up current Haiku 5.5 / Sonnet 5.5 / judge pricing and give you a dollar estimate before the first full run; I won't guess it here.
- Before the first run: set a monthly spend limit on the Anthropic key/workspace (you do this in the console).
- CI exposure: only the repo owner's own PRs can get a token. 20 calls per PR (about 4 cents). Recommended: a dedicated CI workspace with a monthly spend limit. `concurrency` cancels superseded runs.
- No public endpoints, so no rate limiting needed beyond promptfoo's `maxConcurrency: 4` to stay under API rate limits.

## Failure modes

- Key leaks: rotate in Anthropic console; spend cap bounds damage; gitleaks + gitignore prevent the common path.
- API down / rate limited: promptfoo retries with backoff; errored cases show as errors, not fails, and the summary reports them separately.
- Stockfish WASM fails to load: quality scorer returns an error result, not a silent pass.
- Model returns garbage: format fails, later scorers fail with reason "unparseable", nothing crashes.

## Process

1. You approve this plan.
2. Create local repo, gitleaks hook, `gh repo create chess-llm-evals --public`. Small commits: scaffold → dataset script + data → scorers + tests → configs → calibration scripts → CI → README.
3. Smoke test on 2 puzzles (a few cents) to verify wiring.
4. Full run. **Show you the results table before it goes in the README.**
5. Review pass against this plan, then push.

## Decisions (approved 2026-12-19)

- Judge: Opus 5.5. Lichess download: approved. gitleaks: already installed.
- Dev machine runtime and tooling patched 2026-12-19 (Node, gh, OpenSSL).

## Open questions

None blocking.
