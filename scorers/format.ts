// Scorer 1: output contains JSON matching {"move": <UCI>, "explanation": <1-400 chars>}.
import { parseAnswer } from '../lib/chess.ts';

export default (output: string) => {
  const answer = parseAnswer(output);
  return typeof answer === 'string'
    ? { pass: false, score: 0, reason: `format: ${answer}` }
    : { pass: true, score: 1, reason: 'format: ok' };
};
