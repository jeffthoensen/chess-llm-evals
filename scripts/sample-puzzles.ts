// Regenerate data/puzzles.csv from the full Lichess puzzle DB (CC0).
// Usage: npm run sample
// The DB is updated monthly, so the same seed gives the same sample only for the same snapshot.
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import { puzzleFromLichess } from '../lib/chess.ts';
import { toCsv } from '../lib/csv.ts';
import { rng } from '../lib/stats.ts';

const URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const RAW = 'data/raw/lichess_db_puzzle.csv.zst';
const MAX_BYTES = 1_000_000_000; // refuse anything wildly larger than the ~300 MB file
const THEMES = ['mateIn1', 'mateIn2', 'hangingPiece', 'fork'];
const PER_THEME = 10;
const MIN_RATING = 800;
const MAX_RATING = 2000;
const SEED = 20261219;

async function download() {
  if (existsSync(RAW)) return;
  mkdirSync('data/raw', { recursive: true });
  const res = await fetch(URL);
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  if (new globalThis.URL(res.url).host !== 'database.lichess.org') throw new Error(`unexpected redirect to ${res.url}`);
  let bytes = 0;
  const cap = new Transform({
    transform(chunk, _enc, cb) {
      bytes += chunk.length;
      cb(bytes > MAX_BYTES ? new Error('download exceeds size cap') : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), cap, createWriteStream(`${RAW}.part`));
  renameSync(`${RAW}.part`, RAW); // only a complete download gets the real name
  console.log(`downloaded ${(bytes / 1e6).toFixed(0)} MB`);
}

async function sample() {
  const random = rng(SEED);
  const picked = new Map(THEMES.map((t) => [t, [] as Record<string, string | number>[]]));
  const seen = new Map(THEMES.map((t) => [t, 0]));
  let rows = 0;
  let rejected = 0;

  const lines = createInterface({ input: createReadStream(RAW).pipe(createZstdDecompress()) });
  for await (const line of lines) {
    if (rows++ === 0) continue; // header: PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
    if (line.length > 1000) { rejected++; continue; }
    const [id, fen, moves, ratingStr, , , , themes] = line.split(',');
    const rating = Number(ratingStr);
    if (!Number.isInteger(rating) || rating < MIN_RATING || rating > MAX_RATING) continue;
    const theme = THEMES.find((t) => themes?.split(' ').includes(t)); // first match wins
    if (!theme) continue;
    if (!/^[A-Za-z0-9]{5}$/.test(id)) { rejected++; continue; }
    let puzzle;
    try { puzzle = puzzleFromLichess(fen, moves); } catch { puzzle = null; }
    if (!puzzle) { rejected++; continue; }

    // Reservoir sampling: uniform per theme in one pass, bounded memory.
    const n = seen.get(theme)! + 1;
    seen.set(theme, n);
    const bucket = picked.get(theme)!;
    const row = { id, fen: puzzle.fen, solution_move: puzzle.solution, theme, rating };
    if (bucket.length < PER_THEME) bucket.push(row);
    else {
      const j = Math.floor(random() * n);
      if (j < PER_THEME) bucket[j] = row;
    }
  }

  // Interleave themes so the CI subset (first 10 rows) covers every theme.
  for (const b of picked.values()) b.sort((a, b2) => String(a.id).localeCompare(String(b2.id)));
  const out = Array.from({ length: PER_THEME }, (_, i) => THEMES.map((t) => picked.get(t)![i]).filter(Boolean)).flat();
  writeFileSync('data/puzzles.csv', toCsv(out, ['id', 'fen', 'solution_move', 'theme', 'rating']));
  console.log(`scanned ${rows - 1} rows, rejected ${rejected} invalid, eligible per theme:`, Object.fromEntries(seen));
  console.log(`wrote ${out.length} puzzles to data/puzzles.csv`);
}

await download();
await sample();
