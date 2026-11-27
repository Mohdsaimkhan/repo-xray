/**
 * One tiny client for several free LLM backends:
 *   - Gemini / Groq / any OpenAI-compatible API (chat/completions)
 *   - Ollama (native API, so we can raise the context window)
 */
export interface Msg {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface Provider {
  kind: 'openai' | 'ollama';
  name: string;
  baseUrl: string;
  apiKey?: string;
  /** Tried in order; on overload/rate-limit/timeout we fall through to the next. LLM_MODEL may be a comma list. */
  models: string[];
  /** Rough prompt budget in characters (≈ 4 chars/token). */
  budget: number;
}

const list = (v: string | undefined, dflt: string) => (v ?? dflt).split(',').map((m) => m.trim()).filter(Boolean);

// "-latest" aliases track Google's current Flash models, so the app keeps working as versions are retired.
const GEMINI_CHAIN = 'gemini-flash-lite-latest,gemini-flash-latest,gemini-3.5-flash';

export function provider(): Provider {
  const env = process.env;
  if (env.LLM_BASE_URL) {
    return { kind: 'openai', name: 'custom', baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, models: list(env.LLM_MODEL, 'gpt-4o-mini'), budget: Number(env.LLM_BUDGET ?? 60000) };
  }
  if (env.GEMINI_API_KEY) {
    return { kind: 'openai', name: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: env.GEMINI_API_KEY, models: list(env.LLM_MODEL, GEMINI_CHAIN), budget: Number(env.LLM_BUDGET ?? 120000) };
  }
  if (env.GROQ_API_KEY) {
    return { kind: 'openai', name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: env.GROQ_API_KEY, models: list(env.LLM_MODEL, 'llama-3.3-70b-versatile'), budget: Number(env.LLM_BUDGET ?? 24000) };
  }
  return { kind: 'ollama', name: 'ollama', baseUrl: env.OLLAMA_URL ?? 'http://localhost:11434', models: list(env.LLM_MODEL, 'qwen2.5-coder:7b'), budget: Number(env.LLM_BUDGET ?? 36000) };
}

let lastModel: string | undefined;

/** The model that actually answered most recently (falls back to the first in the chain). */
export const modelLabel = () => {
  const p = provider();
  const m = lastModel && p.models.includes(lastModel) ? lastModel : p.models[0];
  return p.name === 'ollama' ? `${m} (local)` : m;
};

interface Opts {
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

function request(p: Provider, model: string, messages: Msg[], o: Opts, stream: boolean, signal?: AbortSignal) {
  if (p.kind === 'ollama') {
    return fetch(`${p.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model,
        messages,
        stream,
        ...(o.json ? { format: 'json' } : {}),
        options: { num_ctx: 16384, temperature: o.temperature ?? 0.2, num_predict: o.maxTokens ?? 2048 },
      }),
    });
  }
  return fetch(`${p.baseUrl}/chat/completions`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}` },
    body: JSON.stringify({
      model,
      messages,
      stream,
      temperature: o.temperature ?? 0.2,
      max_tokens: o.maxTokens ?? 4096,
      ...(o.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });
}

/** Statuses worth retrying on a different model: overloaded, rate-limited, or retired for this key. */
const FALLTHROUGH = new Set([404, 429, 500, 502, 503, 504]);

async function errorFor(res: Response, p: Provider, model: string) {
  const body = await res.text().catch(() => '');
  if (res.status === 429) return new Error(`The AI provider (${p.name}) is rate-limiting requests. Try again in a minute.`);
  if (res.status === 503) return new Error(`${p.name} is overloaded right now. Try again in a minute.`);
  if (p.kind === 'ollama' && res.status === 404) return new Error(`Ollama model "${model}" not found. Run: ollama pull ${model}`);
  return new Error(`${p.name} API error ${res.status}: ${body.slice(0, 300)}`);
}

/**
 * Send the request to each model in the chain until one accepts it.
 * `timeoutMs` bounds the wait for response headers (for streams that's time-to-first-token;
 * for plain requests it's the whole generation).
 */
async function open(messages: Msg[], o: Opts, stream: boolean, timeoutMs: number) {
  const p = provider();
  let lastErr: Error | undefined;
  for (const [i, model] of p.models.entries()) {
    const isLast = i === p.models.length - 1;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), isLast ? timeoutMs * 2 : timeoutMs);
    try {
      const res = await request(p, model, messages, o, stream, ctl.signal);
      if (res.ok) {
        lastModel = model;
        return { p, res, done: () => clearTimeout(timer) };
      }
      clearTimeout(timer);
      lastErr = await errorFor(res, p, model);
      if (!FALLTHROUGH.has(res.status)) throw lastErr;
      console.warn(`[llm] ${model} → ${res.status}, trying next model`);
    } catch (e) {
      clearTimeout(timer);
      if (e === lastErr) throw e;
      lastErr = ctl.signal.aborted
        ? new Error(`${p.name} took too long to respond. Try again in a minute.`)
        : new Error(p.kind === 'ollama' ? 'No AI provider configured: set GEMINI_API_KEY (free) or start Ollama.' : `Couldn't reach ${p.name}.`);
      console.warn(`[llm] ${model} → ${ctl.signal.aborted ? 'timeout' : 'network error'}, trying next model`);
    }
  }
  throw lastErr ?? new Error('No model available.');
}

export async function chat(messages: Msg[], o: Opts = {}): Promise<string> {
  const { p, res, done } = await open(messages, o, false, 60_000);
  try {
    const j = await res.json();
    return p.kind === 'ollama' ? j.message?.content ?? '' : j.choices?.[0]?.message?.content ?? '';
  } finally {
    done();
  }
}

export async function* chatStream(messages: Msg[], o: Opts = {}): AsyncGenerator<string> {
  const { p, res, done } = await open(messages, o, true, 25_000);
  done(); // headers arrived; let the stream run as long as it needs
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    const lines = buf.split('\n');
    buf = lines.pop()!;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (p.kind === 'ollama') {
        const j = JSON.parse(line);
        if (j.message?.content) yield j.message.content;
      } else if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        const t = JSON.parse(data).choices?.[0]?.delta?.content;
        if (t) yield t;
      }
    }
  }
}

/** Ask for JSON, parse leniently, retry once. */
export async function chatJSON<T>(messages: Msg[], o: Opts = {}): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await chat(messages, { ...o, json: true });
    const parsed = parseLoose(raw);
    if (parsed) return parsed as T;
  }
  throw new Error('The AI returned malformed output. Please try again.');
}

function parseLoose(raw: string): unknown {
  const s = raw.replace(/^```(?:json)?\s*|\s*```$/g, '');
  for (const cand of [s, s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)]) {
    try {
      return JSON.parse(cand);
    } catch {
      /* next */
    }
  }
  return null;
}
