'use client';
import { useEffect, useState } from 'react';
import type { Analysis } from '@/lib/types';
import { blobUrl, Markdown, rawUrl } from './shared';

const code = new Map<string, string>();

export function Tour({ a }: { a: Analysis }) {
  const [i, setI] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  const step = a.tour[i];

  useEffect(() => {
    if (!step) return;
    const url = rawUrl(a, step.path);
    if (code.has(url)) return setSrc(code.get(url)!);
    setSrc(null);
    let alive = true;
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject()))
      .then((t) => {
        code.set(url, t);
        if (alive) setSrc(t);
      })
      .catch(() => alive && setSrc(''));
    return () => {
      alive = false;
    };
  }, [a, step]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowRight' || e.key === 'j') setI((x) => Math.min(a.tour.length - 1, x + 1));
      if (e.key === 'ArrowLeft' || e.key === 'k') setI((x) => Math.max(0, x - 1));
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [a.tour.length]);

  if (!step) return <div className="card muted">No tour was generated for this repo.</div>;
  const lines = (src ?? '').split('\n');

  return (
    <div className="tour">
      <ol className="card tour-list">
        {a.tour.map((t, j) => (
          <li key={t.path} className={j === i ? 'on' : j < i ? 'seen' : ''}>
            <button onClick={() => setI(j)}>
              <span className="n">{j + 1}</span>
              <span>
                <b>{t.title}</b>
                <span className="mono tiny muted">{t.path}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
      <section className="card tour-step">
        <div className="row between">
          <span className="muted small">Step {i + 1} of {a.tour.length}</span>
          <div className="row gap">
            <button className="btn ghost sm" disabled={i === 0} onClick={() => setI(i - 1)}>← Prev</button>
            <button className="btn primary sm" disabled={i === a.tour.length - 1} onClick={() => setI(i + 1)}>Next →</button>
          </div>
        </div>
        <h2>{step.title}</h2>
        <a className="mono small file-link" href={blobUrl(a, step.path)} target="_blank" rel="noreferrer">{step.path} ↗</a>
        <Markdown text={step.why} a={a} />
        <div className="code">
          {src === null ? (
            <div className="muted small pad">Loading…</div>
          ) : src === '' ? (
            <div className="muted small pad">Couldn&apos;t load the file preview.</div>
          ) : (
            <pre>
              {lines.slice(0, 160).map((l, n) => (
                <div key={n} className="ln">
                  <span className="lnum">{n + 1}</span>
                  <span>{l || ' '}</span>
                </div>
              ))}
              {lines.length > 160 && <div className="muted small pad">… {lines.length - 160} more lines on GitHub</div>}
            </pre>
          )}
        </div>
      </section>
    </div>
  );
}
