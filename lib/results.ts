// Read a promptfoo output JSON file (`promptfoo eval -o file.json`) into flat rows.
import { readFileSync } from 'node:fs';

export type Row = {
  model: string;
  prompt: string;
  vars: Record<string, string>;
  output: string;
  error: string | null;
  refused: boolean; // the API's safety classifier stopped the answer (stop_reason: refusal)
  scores: Record<string, boolean>; // metric name -> pass
};

type Component = { pass: boolean; reason?: string; assertion?: { metric?: string } };
type Result = {
  provider: { id: string; label?: string };
  prompt: { label?: string };
  vars: Record<string, string>;
  response?: { output?: unknown; isRefusal?: boolean };
  error?: string | null;
  failureReason?: number; // promptfoo: 0 none, 1 assertion failed, 2 provider/API error
  gradingResult?: { componentResults?: Component[] } | null;
};

export function loadResults(path: string): Row[] {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { results: { results: Result[] } };
  return data.results.results.map((r) => ({
    model: r.provider.label ?? r.provider.id,
    prompt: (r.prompt.label ?? '?').split(':')[0], // label comes back as "plain: prompts/plain.txt: ..."
    vars: r.vars,
    output: typeof r.response?.output === 'string' ? r.response.output : '',
    // `error` also holds assertion-failure text, so only failureReason 2 means the call itself failed.
    refused: r.response?.isRefusal === true,
    error: r.failureReason === 2 ? (r.error ?? 'provider error') : null,
    scores: Object.fromEntries(
      (r.gradingResult?.componentResults ?? [])
        // A grader (judge) API failure is not a verdict: leave that metric out of the row.
        .filter((c) => c.assertion?.metric && !isGraderError(c))
        .map((c) => [c.assertion!.metric!, c.pass]),
    ),
  }));
}

export const isGraderError = (c: { reason?: string }) => /^API call error/.test(c.reason ?? '');

/** API/provider errors are not model failures: report them separately, never count them as fails. */
export const graded = (rows: Row[]) => rows.filter((r) => !r.error && r.output);
