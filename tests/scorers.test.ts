import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boardAscii, parseAnswer, playUci, puzzleFromLichess } from '../lib/chess.ts';
import { parseCsv, toCsv } from '../lib/csv.ts';
import { agreement, rng } from '../lib/stats.ts';
import correctness from '../scorers/correctness.ts';
import format from '../scorers/format.ts';
import legality from '../scorers/legality.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ok = (move: string) => JSON.stringify({ move, explanation: 'Develops the knight.' });

test('format: accepts bare JSON and JSON after reasoning', () => {
  assert.equal(format(ok('g1f3')).pass, true);
  assert.equal(format(`1. Nf3 ... 2. e4 ...\n${ok('e2e4')}`).pass, true);
  assert.equal(format('```json\n' + ok('e7e8q') + '\n```').pass, true);
});

test('format: rejects garbage, SAN, missing fields, oversized output', () => {
  for (const bad of ['', 'Nf3', '{"move": "Nf3", "explanation": "x"}', '{"move": "g1f3"}', '{not json}', ok('g1f3') + 'x'.repeat(9000)]) {
    assert.equal(format(bad).pass, false, bad.slice(0, 40));
  }
  assert.equal(typeof parseAnswer(42), 'string');
});

test('legality: legal vs illegal vs unparseable', () => {
  const vars = { fen: START };
  assert.equal(legality(ok('g1f3'), { vars }).pass, true);
  assert.equal(legality(ok('g1g3'), { vars }).pass, false);
  assert.equal(legality('nope', { vars }).pass, false);
});

test('correctness: exact match on first solution move', () => {
  const vars = { solution_move: 'g1f3' };
  assert.equal(correctness(ok('g1f3'), { vars }).pass, true);
  assert.equal(correctness(ok('b1c3'), { vars }).pass, false);
});

test('lichess: applies the opponent setup move before the solution', () => {
  // After 1.e4, the puzzle starts with Black to move; solution e7e5 must be legal there.
  const p = puzzleFromLichess(START, 'e2e4 e7e5');
  assert.ok(p);
  assert.equal(p.solution, 'e7e5');
  assert.match(p.fen, / b /);
  assert.equal(playUci(START, 'e7e5'), null); // the solution is NOT legal in the raw Lichess FEN
  assert.equal(puzzleFromLichess(START, 'e2e4 e2e4'), null);
});

test('dataset: every stored puzzle has a legal solution in its FEN', () => {
  const rows = parseCsv(readFileSync('data/puzzles.csv', 'utf8'));
  assert.equal(rows.length, 40);
  for (const r of rows) assert.ok(playUci(r.fen, r.solution_move), `${r.id}: ${r.solution_move} illegal`);
});

test('board: ascii diagram, rank 8 on top', () => {
  const lines = boardAscii(START).split('\n');
  assert.equal(lines[0], '8 r n b q k b n r');
  assert.equal(lines[7], '1 R N B Q K B N R');
});

test('csv: round-trips quotes, commas, newlines', () => {
  const rows = [{ a: 'x,"y"\nz', b: 1 }];
  assert.deepEqual(parseCsv(toCsv(rows, ['a', 'b'])), [{ a: 'x,"y"\nz', b: '1' }]);
});

test('stats: kappa matches a hand-computed example', () => {
  // 10 items: agree on 4 true + 4 false, disagree on 2. po = 0.8, pa = pb = 0.5, pe = 0.5, kappa = 0.6.
  const a = [1, 1, 1, 1, 1, 0, 0, 0, 0, 0].map(Boolean);
  const b = [1, 1, 1, 1, 0, 1, 0, 0, 0, 0].map(Boolean);
  const { percent, kappa } = agreement(a, b);
  assert.equal(percent, 80);
  assert.ok(Math.abs(kappa - 0.6) < 1e-9);
  assert.ok(Number.isNaN(agreement([true, true], [true, true]).kappa));
});

test('stats: seeded rng is reproducible', () => {
  const [r1, r2] = [rng(7), rng(7)];
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
});

test('results: assertion failures are graded, provider errors are excluded', async () => {
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { graded, loadResults } = await import('../lib/results.ts');
  const base = { provider: { id: 'p', label: 'm' }, prompt: { label: 'plain: prompts/plain.txt: x' }, vars: { id: 'a' }, response: { output: 'o' } };
  const file = join(mkdtempSync(join(tmpdir(), 'res-')), 'r.json');
  writeFileSync(file, JSON.stringify({ results: { results: [
    { ...base, error: 'legality: illegal', failureReason: 1, gradingResult: { componentResults: [{ pass: false, assertion: { metric: 'legality' } }] } },
    { ...base, error: 'HTTP 529 overloaded', failureReason: 2, gradingResult: null, response: { output: 'o', isRefusal: true } },
    { ...base, error: 'x', failureReason: 1, gradingResult: { componentResults: [
      { pass: true, assertion: { metric: 'format' } },
      { pass: false, reason: 'API call error: Connection error.', assertion: { metric: 'faithfulness' } },
      { pass: false, reason: 'No output', metadata: { graderError: true }, assertion: { metric: 'legality' } },
    ] } },
  ] } }));
  const rows = loadResults(file);
  assert.equal(rows[0].prompt, 'plain');
  assert.equal(graded(rows).length, 2);
  assert.equal(graded(rows)[0].scores.legality, false);
  assert.deepEqual(rows[2].scores, { format: true }); // judge API error is not a FAIL verdict
  assert.equal(rows[1].refused, true);
  assert.equal(rows[0].refused, false);
});

test('quality: scores in a child process and leaves globalThis.fetch alone', async () => {
  // Regression: loading stockfish in-process replaced fetch and broke the LLM judge's API calls.
  const before = globalThis.fetch;
  const { default: quality } = await import('../scorers/quality.ts');
  const vars = { fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1' }; // a1a8 is mate
  assert.equal((await quality(ok('a1a8'), { vars })).pass, true);
  assert.equal((await quality(ok('g1h1'), { vars })).pass, false);
  assert.equal(globalThis.fetch, before);
});

test('prompts: nothing we send asks for reasoning (Anthropic reasoning_extraction triggers)', () => {
  // promptfoo's default judge template asks for {"reason": ...}; that got judge calls refused.
  const config = readFileSync('promptfooconfig.yaml', 'utf8');
  assert.match(config, /rubricPrompt: file:\/\/prompts\/judge\.json/);
  // promptfoo's default grader is an OpenAI model; the judge must be set explicitly.
  assert.match(config, /provider:\n\s+id: anthropic:messages:claude-opus-5-5/);
  const rubric = config.slice(config.indexOf('value: |'), config.indexOf('evaluateOptions:')); // the judge's rubric text
  const sent = ['prompts/plain.txt', 'prompts/judge.json'].map((f) => readFileSync(f, 'utf8')).join('\n') + rubric;
  assert.ok(rubric.includes('faithful'), 'rubric not found');
  for (const word of ['reason', 'think', 'scratchpad', 'trace', 'step by step', 'chain of thought', 'verbatim']) {
    assert.ok(!sent.toLowerCase().includes(word), `prompt text contains "${word}"`);
  }
});

test('results: merging a retry keeps at most 3 answers per puzzle, originals first', async () => {
  const { mergeRuns } = await import('../lib/results.ts');
  const row = (id: string, tag: string, error: string | null = null) =>
    ({ model: 'm', prompt: 'plain', vars: { id }, output: tag, error, refused: false, scores: {} });
  const original = [row('a', 'a1'), row('a', 'a2'), row('a', '', 'credit'), row('b', '', 'credit'), row('b', '', 'credit'), row('b', '', 'credit')];
  const retry = [row('a', 'a-r1'), row('a', 'a-r2'), row('a', 'a-r3'), row('b', 'b-r1'), row('b', 'b-r2'), row('b', '', 'credit')];
  const { rows, missing, total } = mergeRuns([original, retry], 3);
  assert.deepEqual(rows.map((r) => r.output), ['a1', 'a2', 'a-r1', 'b-r1', 'b-r2']);
  assert.equal(missing, 1);
  assert.equal(total, 6);
});

test('CI provider: without credentials it returns an error result, never throws or hangs', async () => {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (k.startsWith('ANTHROPIC_')) delete process.env[k];
  process.env.ANTHROPIC_CONFIG_DIR = '/nonexistent-anthropic-config';
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9'; // closed port: nothing leaves the machine
  try {
    const { default: Claude } = await import('../providers/claude.ts');
    const r = await new Claude({ config: { model: 'claude-haiku-5-5', max_tokens: 10 } }).callApi('hi');
    assert.match(('error' in r && r.error) || '', /^API call error/);
  } finally {
    process.env = saved;
  }
});

test('CI uses the same token limit as the full run, so CI numbers are comparable to the baseline', () => {
  const full = readFileSync('promptfooconfig.yaml', 'utf8');
  const ci = readFileSync('promptfooconfig.ci.yaml', 'utf8');
  const modelLimit = (text: string, model: string) => {
    const line = text.split('\n').findIndex((l) => l.includes(model));
    return text.split('\n').slice(line, line + 3).join(' ').match(/max_tokens: (\d+)/)?.[1];
  };
  for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5']) {
    assert.ok(modelLimit(full, model), `no max_tokens for ${model} in full config`);
    assert.equal(modelLimit(ci, model), modelLimit(full, model), model);
  }
});
