// Adds derived vars to every test: side to move (for prompts) and an ASCII board (for the judge).
import { boardAscii, sideToMove } from '../lib/chess.ts';

export default (vars: { fen: string }) => ({ ...vars, side: sideToMove(vars.fen), board: boardAscii(vars.fen) });
