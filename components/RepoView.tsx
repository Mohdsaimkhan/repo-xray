'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Analysis, Progress, StreamEvent } from '@/lib/types';
import { ArchMap } from './ArchMap';
import { Ask } from './Ask';
import { Overview } from './Overview';
import { Tour } from './Tour';

type Tab = 'overview' | 'map' | 'tour' | 'ask';
const STEPS: { key: Progress['step']; label: string }[] = [
  { key: 'fetch', label: 'Download repository' },
  { key: 'parse', label: 'Parse files & resolve imports' },
  { key: 'llm', label: 'Explain architecture' },
];

export function RepoView({ owner, repo }: { owner: string; repo: string }) {
  const [data, setData] = useState<Analysis | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [focus, setFocus] = useState<string | null>(null);
  const started = useRef(Date.now());
  const [, tick] = useState(0);

  const run = useCallback(
    async (fresh = false) => {
      setError('');
      setData(null);
      setProgress([]);
      started.current = Date.now();
      try {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repo: `${owner}/${repo}`, fresh }),
        });
        const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          const lines = buf.split('\n');
          buf = lines.pop()!;
          for (const l of lines) {
            if (!l.trim()) continue;
            const ev = JSON.parse(l) as StreamEvent;
            if (ev.type === 'progress') setProgress((p) => [...p, ev]);
            else if (ev.type === 'result') setData(ev.data);
            else setError(ev.message);
          }
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [owner, repo],
  );

  useEffect(() => {
    void run();
  }, [run]);

  useEffect(() => {
    if (data || error) return;
    const t = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [data, error]);

  const openInMap = (moduleId: string) => {
    setFocus(moduleId);
    setTab('map');
  };

  if (error) {
    return (
      <main className="page">
        <div className="card error-card">
          <h2>Couldn&apos;t X-ray {owner}/{repo}</h2>
          <p>{error}</p>
          <button className="btn" onClick={() => void run()}>Try again</button>
        </div>
      </main>
    );
  }

  if (!data) {
    const current = progress.at(-1)?.step;
    const idx = STEPS.findIndex((s) => s.key === current);
    return (
      <main className="page">
        <div className="card scanning">
          <div className="scanner" aria-hidden />
          <h2>
            X-raying <span className="mono">{owner}/{repo}</span>
          </h2>
          <ol className="steps">
            {STEPS.map((s, i) => (
              <li key={s.key} className={i < idx ? 'done' : i === idx ? 'active' : ''}>
                <span className="dot" />
                <div>
                  <b>{s.label}</b>
                  {i === idx && <div className="muted small">{progress.at(-1)?.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
          <p className="muted small">{((Date.now() - started.current) / 1000).toFixed(0)}s · large repos take up to a minute</p>
        </div>
      </main>
    );
  }

  const r = data.repo;
  return (
    <main className="page wide">
      <header className="repo-head">
        <div>
          <h1>
            <a href={r.url} target="_blank" rel="noreferrer">
              <span className="muted">{r.owner}/</span>
              {r.name}
            </a>
          </h1>
          {r.description && <p className="muted">{r.description}</p>}
          <div className="meta">
            {r.stars != null && <span>★ {r.stars.toLocaleString()}</span>}
            <span>{data.stats.sourceFiles.toLocaleString()} source files</span>
            <span>{data.stats.loc.toLocaleString()} lines</span>
            <span>{data.modules.length} modules</span>
            <span title={new Date(data.generatedAt).toLocaleString()}>
              analyzed by {data.model}
              {data.ms ? ` in ${(data.ms / 1000).toFixed(0)}s` : ''}
            </span>
          </div>
        </div>
        <div className="head-actions">
          <button className="btn ghost sm" onClick={() => navigator.clipboard.writeText(location.href)}>Copy link</button>
          <button className="btn ghost sm" onClick={() => void run(true)} title="Re-run the analysis on the latest commit">Re-analyze</button>
        </div>
      </header>

      <nav className="tabs">
        {(
          [
            ['overview', 'Overview'],
            ['map', 'Architecture map'],
            ['tour', `Guided tour · ${data.tour.length}`],
            ['ask', 'Ask the code'],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </nav>

      {tab === 'overview' && <Overview a={data} onModule={openInMap} onTour={() => setTab('tour')} />}
      {tab === 'map' && <ArchMap a={data} focus={focus} onFocus={setFocus} />}
      {tab === 'tour' && <Tour a={data} />}
      {tab === 'ask' && <Ask a={data} />}
    </main>
  );
}
