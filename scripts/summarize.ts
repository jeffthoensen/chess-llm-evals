// Print a markdown table: pass rate per model x prompt x scorer, with the spread across repeats.
// Usage: npm run summarize   (reads output/results.json)
import { graded, loadResults, type Row } from '../lib/results.ts';

const METRICS = ['format', 'legality', 'correctness', 'quality', 'faithfulness'];
const path = process.argv[2] ?? 'output/results.json';
const all = loadResults(path);
const rows = graded(all);
const pct = (xs: Row[], m: string) => (xs.length ? (100 * xs.filter((r) => r.scores[m]).length) / xs.length : NaN);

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
console.log(`| model | prompt | n | ${METRICS.join(' | ')} |`);
console.log(`|---|---|---|${METRICS.map(() => '---').join('|')}|`);
for (const key of cells) {
  const [model, prompt] = key.split('|');
  const cell = rows.filter((r) => r.model === model && r.prompt === prompt);
  const perRun = runs(cell);
  const stats = METRICS.map((m) => {
    const rates = perRun.map((run) => pct(run, m));
    const spread = rates.length > 1 ? ` (${Math.min(...rates).toFixed(0)}-${Math.max(...rates).toFixed(0)})` : '';
    return `${pct(cell, m).toFixed(0)}%${spread}`;
  });
  console.log(`| ${model} | ${prompt} | ${cell.length} | ${stats.join(' | ')} |`);
}
console.log(`\nPass rate over all runs; (min-max) across the ${runs(rows).length} repeats.`);
console.log(`Errored calls excluded: ${all.length - rows.length} of ${all.length}.`);
