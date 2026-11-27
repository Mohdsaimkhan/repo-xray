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
  const [progress, setProgress] = useState<(Progress & { t: number })[]>([]);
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
            if (ev.type === 'progress') setProgress((p) => [...p, { ...ev, t: Date.now() - started.current }]);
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

  const stamp = (ms: number) => {
    const sec = Math.floor(ms / 1000);
    return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  };

  if (error) {
    return (
      <main className="page">
        <div className="sheet error-sheet">
          <p className="label signal">Exposure failed</p>
          <h1 className="title">
            {owner}/{repo}
          </h1>
          <p>{error}</p>
          <button className="btn" onClick={() => void run()}>Retry</button>
        </div>
      </main>
    );
  }

  if (!data) {
    const elapsed = Date.now() - started.current;
    return (
      <main className="page">
        <div className="sheet scan">
          <p className="label">Exposing · {STEPS.find((s) => s.key === progress.at(-1)?.step)?.label ?? 'Connecting'}</p>
          <h1 className="title">
            {owner}/<b>{repo}</b>
          </h1>
          <div className="plate" aria-hidden>
            <div className="beam" />
          </div>
          <ol className="log">
            {progress.map((p, i) => (
              <li key={i} className={i === progress.length - 1 ? 'now' : ''}>
                <span className="ts">{stamp(p.t)}</span>
                {p.detail}
              </li>
            ))}
            <li className="cursor">
              <span className="ts">{stamp(elapsed)}</span>
              <span className="blink">▍</span>
            </li>
          </ol>
          <p className="label muted">Large repositories take up to a minute</p>
        </div>
      </main>
    );
  }

  const r = data.repo;
  const facts: [string, React.ReactNode][] = [
    ['Commit', <span key="c" className="mono">{r.sha ? r.sha.slice(0, 7) : r.branch}</span>],
    ['Stars', r.stars != null ? r.stars.toLocaleString() : '—'],
    ['Source files', data.stats.sourceFiles.toLocaleString()],
    ['Lines', data.stats.loc.toLocaleString()],
    ['Modules', data.modules.length],
    ['Imports mapped', data.edges.reduce((s, e) => s + e.weight, 0).toLocaleString()],
    ['Annotated by', data.model],
    ['Exposure', data.ms ? `${(data.ms / 1000).toFixed(0)} s` : '—'],
  ];
  return (
    <main className="page wide">
      <header className="repo-head">
        <div className="rh-main">
          <p className="label">Specimen</p>
          <h1 className="title">
            <a href={r.url} target="_blank" rel="noreferrer">
              <span className="muted">{r.owner}/</span>
              {r.name}
            </a>
          </h1>
          {r.description && <p className="desc">{r.description}</p>}
          <div className="head-actions">
            <button className="btn" onClick={() => navigator.clipboard.writeText(location.href)}>Copy link</button>
            <button className="btn" onClick={() => void run(true)} title="Re-run the analysis on the latest commit">Re-expose</button>
          </div>
        </div>
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </header>

      <nav className="tabs">
        {(
          [
            ['overview', 'A', 'Findings'],
            ['map', 'B', 'Architecture'],
            ['tour', 'C', `Reading order (${data.tour.length})`],
            ['ask', 'D', 'Questions'],
          ] as [Tab, string, string][]
        ).map(([k, n, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            <span className="tab-n">{n}</span>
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
