// api/_lib/claude.ts
// The one place every Anthropic call in the app goes through. It does five things for every call:
//   1. Checks today's real spend against the daily cap (daily_spend_cap.cap_amount, $10 a day) before the call is made.
//   2. For Sonnet 5.x models, turns off the up-front reasoning, so the whole max_tokens allowance goes to the written answer.
//   3. Reads the reply by finding its text blocks, so a reply that starts with a reasoning block still gives its text.
//   4. Records the real token counts and cost of the call in model_usage_log. That table is what the cap adds up.
//   5. Throws a clear error when the cap is reached or when Anthropic refuses the call.
// "Today" is the UTC date, the same day boundary daily_spend_cap already uses.

const API_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_CAP_USD = 10;
const WEB_SEARCH_COST_USD = 0.01; // Anthropic bills web search at $10 per 1,000 searches

export interface ClaudeBlock { type: string; text?: string; [key: string]: unknown }
export interface ClaudeMessage { role: 'user' | 'assistant'; content: string | ClaudeBlock[] }

export interface ClaudeCall {
  sourceFile: string;                 // which file is calling, recorded in model_usage_log
  model: string;
  maxTokens: number;
  messages: ClaudeMessage[];
  system?: string;
  tools?: unknown[];
  toolChoice?: unknown;
  thinking?: unknown;                 // set this only to override the default handling below
  effort?: 'low' | 'medium' | 'high'; // how much the model deliberates; left out, the model's own default applies
  label?: string;                     // name shown in the log line
}

export interface ClaudeResult {
  text: string;                       // every text block of the reply, joined
  blocks: ClaudeBlock[];              // the whole reply, for callers that read tool or search blocks
  stopReason: string;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
}

export class DailyCapReached extends Error {
  spent: number; cap: number;
  constructor(spent: number, cap: number) {
    super(`Daily spend cap reached: $${spent.toFixed(2)} spent of $${cap.toFixed(2)} today`);
    this.name = 'DailyCapReached';
    this.spent = spent; this.cap = cap;
  }
}

export class ClaudeApiError extends Error {
  status: number; body: string;
  constructor(status: number, body: string) {
    super(`Anthropic error ${status}`);
    this.name = 'ClaudeApiError';
    this.status = status; this.body = body;
  }
}

function supabaseEnv(): { url: string; key: string } | null {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

function sbHeaders(key: string): Record<string, string> {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

// Dollars per million tokens. Same rates the app has always used.
export function ratesFor(model: string): { in: number; out: number } {
  if (model.startsWith('claude-sonnet-5')) return { in: 2, out: 10 };
  if (model.startsWith('claude-sonnet')) return { in: 3, out: 15 };
  return { in: 1, out: 5 };
}

export function costOf(model: string, inputTokens: number, outputTokens: number, webSearches = 0): number {
  const r = ratesFor(model);
  return (inputTokens / 1_000_000) * r.in + (outputTokens / 1_000_000) * r.out + webSearches * WEB_SEARCH_COST_USD;
}

// Sonnet 5.x thinks up front by default, and that thinking counts against max_tokens. "between_tools" turns the
// up-front thinking off. Older models (Haiku 4.5, Sonnet 4.x) do not take this field.
function defaultThinkingFor(model: string): { type: 'between_tools' } | undefined {
  return model.startsWith('claude-sonnet-5') ? { type: 'between_tools' } : undefined;
}

async function todaysSpendAndCap(e: { url: string; key: string }): Promise<{ spent: number; cap: number }> {
  const today = new Date().toISOString().slice(0, 10);

  const capRes = await fetch(`${e.url}/rest/v1/daily_spend_cap?spend_date=eq.${today}&select=cap_amount`, { headers: sbHeaders(e.key) });
  if (!capRes.ok) throw new Error(`cap read failed (${capRes.status})`);
  const capRows = await capRes.json();
  const cap = Number(capRows?.[0]?.cap_amount ?? DEFAULT_CAP_USD);

  // Add up every call recorded since 00:00 UTC. Read in pages of 1,000 rows.
  let spent = 0;
  const PAGE = 1000;
  for (let page = 0; page < 20; page++) {
    const r = await fetch(
      `${e.url}/rest/v1/model_usage_log?created_at=gte.${today}T00:00:00Z&select=cost_usd&order=created_at.asc&limit=${PAGE}&offset=${page * PAGE}`,
      { headers: sbHeaders(e.key) }
    );
    if (!r.ok) throw new Error(`spend read failed (${r.status})`);
    const rows = (await r.json()) as Array<{ cost_usd: number | string }>;
    for (const row of rows) spent += Number(row.cost_usd) || 0;
    if (rows.length < PAGE) break;
  }
  return { spent, cap };
}

// Stops the call when today's spend has reached the cap. Also stops it when the spend cannot be read,
// because a call made without a working cap check is the risk the cap exists to remove.
export async function assertUnderDailyCap(): Promise<void> {
  const e = supabaseEnv();
  if (!e) throw new Error('Spend cap could not be checked: the Supabase settings are missing');
  let figures: { spent: number; cap: number };
  try { figures = await todaysSpendAndCap(e); }
  catch (err) { throw new Error(`Spend cap could not be checked: ${err instanceof Error ? err.message : String(err)}`); }
  if (figures.spent >= figures.cap) throw new DailyCapReached(figures.spent, figures.cap);
}

export async function recordUsage(u: { sourceFile: string; model: string; inputTokens: number; outputTokens: number; durationMs?: number; webSearches?: number }): Promise<void> {
  const e = supabaseEnv();
  if (!e) return;
  const cost_usd = costOf(u.model, u.inputTokens, u.outputTokens, u.webSearches ?? 0);
  await fetch(`${e.url}/rest/v1/model_usage_log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...sbHeaders(e.key), Prefer: 'return=minimal' },
    body: JSON.stringify({ source_file: u.sourceFile, model: u.model, input_tokens: u.inputTokens, output_tokens: u.outputTokens, cost_usd, ...(u.durationMs !== undefined ? { duration_ms: Math.round(u.durationMs) } : {}) }),
  });
}

export async function callClaude(call: ClaudeCall): Promise<ClaudeResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set');

  await assertUnderDailyCap();

  const thinking = call.thinking ?? defaultThinkingFor(call.model);
  const body: Record<string, unknown> = {
    model: call.model,
    max_tokens: call.maxTokens,
    messages: call.messages,
    ...(call.system !== undefined ? { system: call.system } : {}),
    ...(call.tools ? { tools: call.tools } : {}),
    ...(call.toolChoice ? { tool_choice: call.toolChoice } : {}),
    ...(thinking ? { thinking } : {}),
    ...(call.effort ? { output_config: { effort: call.effort } } : {}),
  };

  const startedAt = Date.now();
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errBody = (await res.text().catch(() => '')).slice(0, 600);
    console.error(`[${call.label ?? call.sourceFile}] Anthropic error ${res.status}: ${errBody}`);
    throw new ClaudeApiError(res.status, errBody);
  }

  const data = await res.json();
  const blocks = (Array.isArray(data?.content) ? data.content : []) as ClaudeBlock[];
  const text = blocks.filter(b => b.type === 'text').map(b => b.text ?? '').join('');
  const inputTokens = Number(data?.usage?.input_tokens ?? 0);
  const outputTokens = Number(data?.usage?.output_tokens ?? 0);
  const webSearches = Number(data?.usage?.server_tool_use?.web_search_requests ?? 0);
  const stopReason = String(data?.stop_reason ?? 'unknown');
  console.log(`[${call.label ?? call.sourceFile}] ${call.model} stop_reason: ${stopReason}; blocks: ${blocks.map(b => `${b.type}:${String((b as { text?: string; thinking?: string }).text ?? (b as { thinking?: string }).thinking ?? '').length}`).join(', ')}`);

  await recordUsage({ sourceFile: call.sourceFile, model: call.model, inputTokens, outputTokens, durationMs: Date.now() - startedAt, webSearches }).catch(() => {});

  return { text, blocks, stopReason, inputTokens, outputTokens, webSearches };
}

// The common case: one prompt in, the written text out.
export async function askClaude(sourceFile: string, prompt: string, maxTokens: number, model: string, effort?: 'low' | 'medium' | 'high'): Promise<string> {
  const r = await callClaude({ sourceFile, model, maxTokens, effort, messages: [{ role: 'user', content: prompt }] });
  return r.text;
}
