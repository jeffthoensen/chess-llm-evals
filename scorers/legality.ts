// Scorer 2: the move is legal in the puzzle position (chess.js).
import { parseAnswer, playUci } from '../lib/chess.ts';

export default (output: string, { vars }: { vars: { fen: string } }) => {
  const answer = parseAnswer(output);
  if (typeof answer === 'string') return { pass: false, score: 0, reason: `legality: unparseable (${answer})` };
  const legal = playUci(vars.fen, answer.move) !== null;
  return { pass: legal, score: legal ? 1 : 0, reason: `legality: ${answer.move} is ${legal ? 'legal' : 'illegal'}` };
};
