import { Chess } from 'chess.js';

export type Answer = { move: string; explanation: string };

// Model output is untrusted: cap its size before parsing anything.
export const MAX_OUTPUT_CHARS = 8000;
export const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Find the last flat {...} object in the output (models sometimes write text before the JSON). */
export function parseAnswer(output: unknown): Answer | string {
  if (typeof output !== 'string') return 'output is not a string';
  if (output.length > MAX_OUTPUT_CHARS) return `output longer than ${MAX_OUTPUT_CHARS} chars`;
  const matches = output.match(/\{[^{}]*\}/g);
  if (!matches) return 'no JSON object found';
  let data: unknown;
  try {
    data = JSON.parse(matches[matches.length - 1]);
  } catch {
    return 'last JSON object does not parse';
  }
  const { move, explanation } = (data ?? {}) as Record<string, unknown>;
  if (typeof move !== 'string' || !UCI.test(move)) return `move is not UCI: ${JSON.stringify(move)}`;
  if (typeof explanation !== 'string' || !explanation.trim()) return 'explanation missing';
  if (explanation.length > 400) return 'explanation longer than 400 chars';
  return { move, explanation };
}

/** Apply a UCI move. Returns the resulting FEN, or null if the move is illegal. */
export function playUci(fen: string, uci: string): string | null {
  if (!UCI.test(uci)) return null;
  const chess = new Chess(fen);
  try {
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return chess.fen();
  } catch {
    return null;
  }
}

export function sideToMove(fen: string): 'White' | 'Black' {
  return fen.split(' ')[1] === 'b' ? 'Black' : 'White';
}

/** Board from White's side, rank 8 at the top, with coordinates. Uppercase = White. */
export function boardAscii(fen: string): string {
  const rows = new Chess(fen).board().map((rank, i) =>
    `${8 - i} ${rank.map((sq) => (sq ? (sq.color === 'w' ? sq.type.toUpperCase() : sq.type) : '.')).join(' ')}`,
  );
  return [...rows, '  a b c d e f g h'].join('\n');
}

/**
 * Lichess stores the position BEFORE the opponent's last move. Moves[0] is that
 * opponent move; the puzzle's first solution move is Moves[1].
 */
export function puzzleFromLichess(fen: string, moves: string): { fen: string; solution: string } | null {
  const [setup, solution] = moves.split(' ');
  if (!setup || !solution) return null;
  const puzzleFen = playUci(fen, setup);
  if (!puzzleFen || !playUci(puzzleFen, solution)) return null;
  return { fen: puzzleFen, solution };
}
