'use client';
import { useEffect, useRef, useState } from 'react';
import type { Analysis } from '@/lib/types';
import { Markdown } from './shared';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
}

const history = new Map<string, Msg[]>();

export function Ask({ a }: { a: Analysis }) {
  const key = a.repo.url;
  const [msgs, setMsgs] = useState<Msg[]>(() => history.get(key) ?? []);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    history.set(key, msgs);
    void end.current?.scrollIntoView({ block: 'nearest' });
  }, [key, msgs]);

  const suggestions = [
    `Where does execution start, and what happens next?`,
    `How would I add a new ${a.modules.find((m) => m.kind === 'api') ? 'API endpoint' : 'feature'}?`,
    `What are the core data structures?`,
    `How is error handling done?`,
  ];

  const context = [
    a.summary,
    a.dataFlow && `Runtime flow: ${a.dataFlow}`,
    'Modules:',
    ...a.modules.map((m) => `- ${m.id} (${m.name}): ${m.role}`),
  ]
    .filter(Boolean)
    .join('\n');

  const ask = async (q: string) => {
    if (!q.trim() || busy) return;
    const prior = msgs;
    const next: Msg[] = [...prior, { role: 'user', content: q }, { role: 'assistant', content: '' }];
    setMsgs(next);
    setInput('');
    setBusy(true);
    abort.current = new AbortController();
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.current.signal,
        body: JSON.stringify({ owner: a.repo.owner, name: a.repo.name, sha: a.repo.sha, question: q, context, history: prior }),
      });
      if (!res.ok) throw new Error(await res.text());
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += value;
        setMsgs([...next.slice(0, -1), { role: 'assistant', content: text }]);
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsgs([...next.slice(0, -1), { role: 'assistant', content: `⚠️ ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card ask">
      <div className="chat">
        {msgs.length === 0 && (
          <div className="ask-empty">
            <h3>Ask anything about {a.repo.name}</h3>
            <p className="muted small">Answers are grounded in retrieved source excerpts and cite file:line.</p>
            <div className="suggest">
              {suggestions.map((s) => <button key={s} className="chip btnish" onClick={() => ask(s)}>{s}</button>)}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === 'assistant' ? (m.content ? <Markdown text={m.content} a={a} /> : <span className="typing"><i /><i /><i /></span>) : m.content}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="composer" onSubmit={(e) => (e.preventDefault(), void ask(input))}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={`e.g. How does ${a.repo.name} handle configuration?`} />
        {busy ? (
          <button type="button" className="btn" onClick={() => abort.current?.abort()}>Stop</button>
        ) : (
          <button className="btn primary" disabled={!input.trim()}>Ask</button>
        )}
      </form>
    </div>
  );
}
