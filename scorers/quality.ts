// Scorer 4: centipawn loss vs Stockfish's best move. Pass if loss < 150.
// Catches correct-but-different moves (e.g. an alternate mate) that exact match misses.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { parseAnswer, playUci } from '../lib/chess.ts';

const DEPTH = 15; // fixed depth, so scores are reproducible
const THRESHOLD = 150;
const MATE = 10_000;
const TIMEOUT_MS = 60_000;

let engine: ChildProcessWithoutNullStreams | undefined;
let onLine: ((line: string) => void) | undefined;
let queue: Promise<unknown> = Promise.resolve();

// Stockfish runs in its own process. Loading it in-process replaces globalThis.fetch,
// which breaks every API client created afterwards (it broke the LLM judge).
function send(cmd: string) {
  if (!engine) {
    // lite-single: small network, no threads; still far stronger than any puzzle needs.
    const path = createRequire(import.meta.url)('stockfish').findEngine('lite-single');
    engine = spawn(process.execPath, [path], { stdio: 'pipe' });
    createInterface({ input: engine.stdout }).on('line', (line) => onLine?.(line));
    engine.on('exit', () => (engine = undefined));
    // Never keep promptfoo alive: unref the process and all its pipes, and kill it on exit.
    engine.unref();
    for (const s of [engine.stdin, engine.stdout, engine.stderr]) (s as unknown as { unref?(): void }).unref?.();
    const child = engine;
    process.once('exit', () => child.kill());
  }
  engine.stdin.write(`${cmd}\n`);
}

/** Score (cp, side to move's view) at fixed depth, optionally restricted to one move. */
function search(fen: string, move?: string): Promise<number> {
  const run = () =>
    new Promise<number>((resolve, reject) => {
      let score: number | undefined;
      const timer = setTimeout(() => {
        onLine = undefined;
        send('stop');
        reject(new Error('stockfish timeout'));
      }, TIMEOUT_MS);
      onLine = (line) => {
        const m = line.match(/ score (cp|mate) (-?\d+)/);
        if (m) {
          const v = Number(m[2]);
          score = m[1] === 'cp' ? v : v > 0 ? MATE - v : -MATE - v;
        }
        if (line.startsWith('bestmove')) {
          clearTimeout(timer);
          onLine = undefined;
          score === undefined ? reject(new Error('no score from stockfish')) : resolve(score);
        }
      };
      send('ucinewgame');
      send(`position fen ${fen}`);
      send(`go depth ${DEPTH}${move ? ` searchmoves ${move}` : ''}`);
    });
  // One engine, so searches run one at a time even when promptfoo runs tests concurrently.
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

export default async (output: string, { vars }: { vars: { fen: string } }) => {
  const answer = parseAnswer(output);
  if (typeof answer === 'string') return { pass: false, score: 0, reason: `quality: unparseable (${answer})` };
  // FEN comes from our validated dataset; the move is regex-checked and legal, so nothing
  // untrusted reaches the UCI command stream.
  if (!playUci(vars.fen, answer.move)) return { pass: false, score: 0, reason: `quality: ${answer.move} is illegal` };
  const best = await search(vars.fen);
  const chosen = await search(vars.fen, answer.move);
  const loss = Math.max(0, best - chosen);
  return {
    pass: loss < THRESHOLD,
    score: Math.max(0, 1 - loss / 1000),
    reason: `quality: ${answer.move} loses ${loss}cp vs best (best ${best}, move ${chosen})`,
  };
};
