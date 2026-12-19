// Scorer 3: the move equals the puzzle's first solution move.
import { parseAnswer } from '../lib/chess.ts';

export default (output: string, { vars }: { vars: { solution_move: string } }) => {
  const answer = parseAnswer(output);
  if (typeof answer === 'string') return { pass: false, score: 0, reason: `correctness: unparseable (${answer})` };
  const ok = answer.move === vars.solution_move;
  return { pass: ok, score: ok ? 1 : 0, reason: `correctness: got ${answer.move}, solution ${vars.solution_move}` };
};
