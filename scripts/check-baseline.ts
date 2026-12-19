// CI gate: fail if the legality pass rate drops below baseline.json, or too many calls errored.
// Usage: npm run baseline   (reads output/ci.json)
import { readFileSync } from 'node:fs';
import { graded, loadResults } from '../lib/results.ts';

const { legality: baseline, maxErrorRate } = JSON.parse(readFileSync('baseline.json', 'utf8')) as {
  legality: number;
  maxErrorRate: number;
};
const all = loadResults(process.argv[2] ?? 'output/ci.json');
const rows = graded(all);
const errorRate = all.length ? (all.length - rows.length) / all.length : 1;
const legality = rows.length ? rows.filter((r) => r.scores.legality).length / rows.length : 0;

console.log(`legality ${(legality * 100).toFixed(1)}% (baseline ${(baseline * 100).toFixed(1)}%), errors ${(errorRate * 100).toFixed(1)}% of ${all.length}`);
// Fail loud: a run where most calls errored must not pass just because the few graded rows were legal.
if (errorRate > maxErrorRate) {
  console.error(`FAIL: error rate above ${maxErrorRate * 100}%`);
  process.exit(1);
}
if (legality < baseline) {
  console.error('FAIL: legality below baseline');
  process.exit(1);
}
console.log('PASS');
