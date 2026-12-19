// Claude provider for CI. promptfoo's built-in Anthropic provider refuses to start without
// ANTHROPIC_API_KEY, so it can't use Workload Identity Federation. The official SDK's default
// credential chain can: in CI it trades a short-lived GitHub OIDC token for a 10-minute
// Anthropic token, so no API key is stored in GitHub. Locally it falls back to ANTHROPIC_API_KEY.
import Anthropic from '@anthropic-ai/sdk';

type Config = { model: string; max_tokens: number; effort?: 'low' | 'medium' | 'high'; thinking?: { type: string } };
let client: Anthropic | undefined;

export default class Claude {
  constructor(private opts: { id?: string; config: Config }) {}

  id() {
    return this.opts.id ?? `claude:${this.opts.config.model}`;
  }

  async callApi(prompt: string) {
    const { model, max_tokens, effort, thinking } = this.opts.config;
    try {
      client ??= new Anthropic({ maxRetries: 4 });
      const msg = await client.messages.create({
        model,
        max_tokens,
        messages: [{ role: 'user', content: prompt }],
        ...(effort && { output_config: { effort } }),
        ...(thinking && { thinking }),
      } as Anthropic.MessageCreateParamsNonStreaming);
      const output = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      const { input_tokens: prompt_ = 0, output_tokens: completion = 0 } = msg.usage;
      return {
        output,
        isRefusal: msg.stop_reason === 'refusal',
        tokenUsage: { prompt: prompt_, completion, total: prompt_ + completion, numRequests: 1 },
      };
    } catch (e) {
      // Never echo request details: the error message is enough to debug, and may reach CI logs.
      return { error: `API call error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
}
