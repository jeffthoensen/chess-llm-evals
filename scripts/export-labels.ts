// Export 20 random judged explanations to data/human_labels.csv for hand-labeling.
// Usage: npm run labels:export   (reads output/results.json). Refuses to overwrite existing labels.
import { existsSync, writeFileSync } from 'node:fs';
import { boardAscii, parseAnswer } from '../lib/chess.ts';
import { toCsv } from '../lib/csv.ts';
import { graded, loadResults } from '../lib/results.ts';
import { rng } from '../lib/stats.ts';

const OUT = 'data/human_labels.csv';
const N = 20;
if (existsSync(OUT)) throw new Error(`${OUT} exists; delete it yourself if you really want a new sample`);

// Only rows the judge actually graded and that have a parseable answer.
const pool = graded(loadResults(process.argv[2] ?? 'output/results.json'))
  .map((r) => ({ r, a: parseAnswer(r.output) }))
  .filter(({ r, a }) => typeof a !== 'string' && 'faithfulness' in r.scores);
if (pool.length < N) throw new Error(`only ${pool.length} judged rows; need ${N}`);

const random = rng(42);
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1));
  [pool[i], pool[j]] = [pool[j], pool[i]];
}

const rows = pool.slice(0, N).map(({ r, a }) => {
  const { move, explanation } = a as { move: string; explanation: string };
  return {
    id: r.vars.id, model: r.model, prompt: r.prompt, fen: r.vars.fen, board: boardAscii(r.vars.fen),
    move, explanation, judge_pass: r.scores.faithfulness, human_pass: '',
  };
});
writeFileSync(OUT, toCsv(rows, ['id', 'model', 'prompt', 'fen', 'board', 'move', 'explanation', 'judge_pass', 'human_pass']));
console.log(`wrote ${N} rows to ${OUT}; fill human_pass with true/false, then run npm run labels:agreement`);
