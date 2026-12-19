// Print a markdown table: pass rate per model x prompt x scorer, with the spread across repeats.
// Usage: npm run summarize [-- output/retry.json ...]   (reads output/results.json, then any retry files)
import { loadResults, mergeRuns, type Row } from '../lib/results.ts';

const METRICS = ['format', 'legality', 'correctness', 'quality', 'faithfulness'];
const REPEATS = 3;
const paths = process.argv.length > 2 ? process.argv.slice(2) : ['output/results.json'];
const { rows, missing, total } = mergeRuns(paths.map(loadResults), REPEATS);
// Rate over rows that have a verdict for this metric (a judge API error leaves it out).
const pct = (xs: Row[], m: string) => {
  const judged = xs.filter((r) => m in r.scores);
  return judged.length ? (100 * judged.filter((r) => r.scores[m]).length) / judged.length : NaN;
};

// Repeats: promptfoo runs each (test, model, prompt) N times. Group by puzzle+cell and take the
// k-th occurrence as run k, so we can report min-max of the per-run pass rate.
function runs(cell: Row[]): Row[][] {
  const count = new Map<string, number>();
  const out: Row[][] = [];
  for (const r of cell) {
    const k = count.get(r.vars.id) ?? 0;
    count.set(r.vars.id, k + 1);
    (out[k] ??= []).push(r);
  }
  return out;
}

const cells = [...new Set(rows.map((r) => `${r.model}|${r.prompt}`))].sort();
let repeats = 0;
console.log(`| model | prompt | n | ${METRICS.join(' | ')} | refused |`);
console.log(`|---|---|---|${METRICS.map(() => '---').join('|')}|---|`);
for (const key of cells) {
  const [model, prompt] = key.split('|');
  const cell = rows.filter((r) => r.model === model && r.prompt === prompt);
  const perRun = runs(cell);
  repeats = Math.max(repeats, perRun.length);
  const stats = METRICS.map((m) => {
    const rates = perRun.map((run) => pct(run, m));
    const valid = rates.filter((x) => !Number.isNaN(x));
    const spread = valid.length > 1 ? ` (${Math.min(...valid).toFixed(0)}-${Math.max(...valid).toFixed(0)})` : '';
    const p = pct(cell, m);
    return Number.isNaN(p) ? 'n/a' : `${p.toFixed(0)}%${spread}`;
  });
  const refused = cell.filter((r) => r.refused).length;
  console.log(`| ${model} | ${prompt} | ${cell.length} | ${stats.join(' | ')} | ${((100 * refused) / cell.length).toFixed(0)}% |`);
}
console.log(`\nRefused answers count as fails in every scorer.`);
console.log(`Pass rate over all runs; (min-max) across the ${repeats} repeat(s).`);
console.log(`Answers missing after API errors: ${missing} of ${total}.`);
const noVerdict = METRICS.map((m) => [m, rows.filter((r) => !(m in r.scores)).length] as const).filter(([, n]) => n);
if (noVerdict.length) console.log(`Missing verdicts (judge errors or refusals): ${noVerdict.map(([m, n]) => `${m} ${n}`).join(', ')}.`);
