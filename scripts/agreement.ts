// Judge vs human agreement on data/human_labels.csv: percent agreement and Cohen's kappa.
// Usage: npm run labels:agreement
import { readFileSync } from 'node:fs';
import { parseCsv } from '../lib/csv.ts';
import { agreement } from '../lib/stats.ts';

const rows = parseCsv(readFileSync('data/human_labels.csv', 'utf8'));
const bool = (v: string, where: string) => {
  const s = v.trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'pass') return true;
  if (s === 'false' || s === '0' || s === 'fail') return false;
  throw new Error(`${where}: expected true/false, got ${JSON.stringify(v)}. Label every row first.`);
};
const judge = rows.map((r, i) => bool(r.judge_pass, `row ${i + 2} judge_pass`));
const human = rows.map((r, i) => bool(r.human_pass, `row ${i + 2} human_pass`));
const { percent, kappa } = agreement(judge, human);

console.log(`n = ${rows.length}`);
console.log(`percent agreement: ${percent.toFixed(1)}%`);
console.log(`Cohen's kappa:     ${Number.isNaN(kappa) ? 'undefined (both raters used one label)' : kappa.toFixed(2)}`);
console.log(`judge pass rate ${((100 * judge.filter(Boolean).length) / rows.length).toFixed(0)}%, human ${((100 * human.filter(Boolean).length) / rows.length).toFixed(0)}%`);
