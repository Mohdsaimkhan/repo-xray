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
  model: string;
  /** Rough prompt budget in characters (≈ 4 chars/token). */
  budget: number;
}

export function provider(): Provider {
  const env = process.env;
  if (env.LLM_BASE_URL) {
    return { kind: 'openai', name: 'custom', baseUrl: env.LLM_BASE_URL, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL ?? 'gpt-4o-mini', budget: Number(env.LLM_BUDGET ?? 60000) };
  }
  if (env.GEMINI_API_KEY) {
    return { kind: 'openai', name: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', apiKey: env.GEMINI_API_KEY, model: env.LLM_MODEL ?? 'gemini-2.5-flash', budget: Number(env.LLM_BUDGET ?? 120000) };
  }
  if (env.GROQ_API_KEY) {
    return { kind: 'openai', name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: env.GROQ_API_KEY, model: env.LLM_MODEL ?? 'llama-3.3-70b-versatile', budget: Number(env.LLM_BUDGET ?? 24000) };
  }
  return { kind: 'ollama', name: 'ollama', baseUrl: env.OLLAMA_URL ?? 'http://localhost:11434', model: env.LLM_MODEL ?? 'qwen2.5-coder:7b', budget: Number(env.LLM_BUDGET ?? 36000) };
}

export const modelLabel = () => {
  const p = provider();
  return p.name === 'ollama' ? `${p.model} (local)` : p.model;
};

interface Opts {
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

function request(p: Provider, messages: Msg[], o: Opts, stream: boolean) {
  if (p.kind === 'ollama') {
    return fetch(`${p.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: p.model,
        messages,
        stream,
        ...(o.json ? { format: 'json' } : {}),
        options: { num_ctx: 16384, temperature: o.temperature ?? 0.2, num_predict: o.maxTokens ?? 2048 },
      }),
    });
  }
  return fetch(`${p.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}` },
    body: JSON.stringify({
      model: p.model,
      messages,
      stream,
      temperature: o.temperature ?? 0.2,
      max_tokens: o.maxTokens ?? 4096,
      ...(o.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });
}

async function check(res: Response, p: Provider) {
  if (res.ok) return;
  const body = await res.text().catch(() => '');
  if (res.status === 429) throw new Error(`The AI provider (${p.name}) is rate-limiting requests. Try again in a minute.`);
  if (p.kind === 'ollama' && res.status === 404) throw new Error(`Ollama model "${p.model}" not found. Run: ollama pull ${p.model}`);
  throw new Error(`${p.name} API error ${res.status}: ${body.slice(0, 300)}`);
}

export async function chat(messages: Msg[], o: Opts = {}): Promise<string> {
  const p = provider();
  let res: Response;
  try {
    res = await request(p, messages, o, false);
  } catch {
    throw new Error(p.kind === 'ollama' ? 'No AI provider configured: set GEMINI_API_KEY (free) or start Ollama.' : `Couldn't reach ${p.name}.`);
  }
  await check(res, p);
  const j = await res.json();
  return p.kind === 'ollama' ? j.message?.content ?? '' : j.choices?.[0]?.message?.content ?? '';
}

export async function* chatStream(messages: Msg[], o: Opts = {}): AsyncGenerator<string> {
  const p = provider();
  const res = await request(p, messages, o, true);
  await check(res, p);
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
