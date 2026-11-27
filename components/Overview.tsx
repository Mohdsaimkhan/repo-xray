'use client';
import type { Analysis } from '@/lib/types';
import { FileLink, KIND_COLORS, Markdown } from './shared';

export function Overview({ a, onModule, onTour }: { a: Analysis; onModule: (id: string) => void; onTour: () => void }) {
  const total = a.stats.languages.reduce((s, l) => s + l.loc, 0) || 1;
  const modules = [...a.modules].sort((x, y) => y.loc - x.loc);
  return (
    <div className="overview">
      <div className="ov-main">
        <section className="sheet">
          <h3>What this is</h3>
          <Markdown text={a.summary || '_No summary._'} a={a} />
          {a.stack.length > 0 && (
            <div className="chips">
              {a.stack.map((s) => <span key={s} className="chip">{s}</span>)}
            </div>
          )}
        </section>
        {a.dataFlow && (
          <section className="sheet">
            <h3>How it runs</h3>
            <Markdown text={a.dataFlow} a={a} />
            <button className="btn sm" onClick={onTour}>Follow the guided tour →</button>
          </section>
        )}
        <section className="sheet">
          <h3>Modules</h3>
          <ul className="mod-list">
            {modules.map((m) => (
              <li key={m.id}>
                <button onClick={() => onModule(m.id)}>
                  <span className="kind-dot" style={{ background: KIND_COLORS[m.kind] }} />
                  <span className="mod-name">{m.name}</span>
                  <span className="mono muted tiny">{m.id}</span>
                  <span className="muted tiny right">{m.loc.toLocaleString()} lines</span>
                </button>
                {m.role && <p className="muted small">{m.role}</p>}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <aside className="ov-side">
        <section className="sheet">
          <h3>Languages</h3>
          <div className="langbar big">
            {a.stats.languages.map((l) => <span key={l.name} style={{ flex: l.loc, background: l.color }} />)}
          </div>
          <ul className="legend">
            {a.stats.languages.map((l) => (
              <li key={l.name}>
                <i style={{ background: l.color }} /> {l.name} <span className="muted">{((l.loc / total) * 100).toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </section>
        {a.entrypoints.length > 0 && (
          <section className="sheet">
            <h3>Entry points</h3>
            <ul className="plain">
              {a.entrypoints.map((p) => <li key={p}><FileLink a={a} path={p} /></li>)}
            </ul>
          </section>
        )}
        {a.hotspots.length > 0 && (
          <section className="sheet">
            <h3>Most depended-on files</h3>
            <ul className="plain hot">
              {a.hotspots.map((h) => (
                <li key={h.path}>
                  <FileLink a={a} path={h.path} />
                  <span className="muted tiny">{h.inDegree} importers · {h.loc} lines</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {a.stats.truncated && <p className="muted small">Very large repo: only part of the source was analyzed.</p>}
      </aside>
    </div>
  );
}
