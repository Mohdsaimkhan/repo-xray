'use client';
import { Fragment, type ReactNode } from 'react';
import type { Analysis, ModuleKind } from '@/lib/types';

export const KIND_COLORS: Record<ModuleKind, string> = {
  entry: '#f5b041',
  core: '#2fd3e8',
  api: '#a78bfa',
  ui: '#f472b6',
  data: '#34d399',
  cli: '#fb923c',
  util: '#94a3b8',
  config: '#64748b',
  infra: '#60a5fa',
  other: '#6b7280',
};

export const blobUrl = (a: Analysis, path: string, line?: number, end?: number) =>
  `${a.repo.url}/blob/${a.repo.sha || 'HEAD'}/${path}${line ? `#L${line}${end ? `-L${end}` : ''}` : ''}`;

export const rawUrl = (a: Analysis, path: string) =>
  `https://raw.githubusercontent.com/${a.repo.owner}/${a.repo.name}/${a.repo.sha || 'HEAD'}/${path}`;

export function FileLink({ a, path, line, children }: { a: Analysis; path: string; line?: number; children?: ReactNode }) {
  return (
    <a className="file-link" href={blobUrl(a, path, line)} target="_blank" rel="noreferrer">
      {children ?? path}
    </a>
  );
}

/** Tiny markdown: paragraphs, lists, code fences, `code`, **bold**, and path:line links. */
export function Markdown({ text, a }: { text: string; a: Analysis }) {
  const blocks = text.split(/(```[\s\S]*?(?:```|$))/g);
  return (
    <div className="md">
      {blocks.map((b, i) => {
        if (b.startsWith('```')) {
          const body = b.replace(/^```[\w+-]*\n?/, '').replace(/```$/, '');
          return <pre key={i}><code>{body}</code></pre>;
        }
        return b
          .split(/\n{2,}/)
          .filter((p) => p.trim())
          .map((p, j) => {
            const lines = p.split('\n');
            if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l))) {
              return (
                <ul key={`${i}-${j}`}>
                  {lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ''), a)}</li>)}
                </ul>
              );
            }
            if (/^#{1,4}\s/.test(p)) return <h4 key={`${i}-${j}`}>{inline(p.replace(/^#+\s/, ''), a)}</h4>;
            return <p key={`${i}-${j}`}>{lines.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l, a)}</Fragment>)}</p>;
          });
      })}
    </div>
  );
}

// path:12, path:12-20, "path at line 12", "path (line 12)", or a bare path we know exists.
const CITE = /((?:[\w@.-]+\/)*[\w@.-]+\.[a-zA-Z]{1,5})(?::(\d+)(?:-(\d+))?|,? (?:at |on )?lines? (\d+)(?:\s*[-–]\s*(\d+))?| \(lines? (\d+)(?:\s*[-–]\s*(\d+))?\))?/g;

const knownCache = new WeakMap<Analysis, Set<string>>();
function known(a: Analysis) {
  let k = knownCache.get(a);
  if (!k) {
    k = new Set([...a.modules.flatMap((m) => m.files.map((f) => f.path)), ...a.tour.map((t) => t.path), ...a.entrypoints, ...a.hotspots.map((h) => h.path)]);
    knownCache.set(a, k);
  }
  return k;
}

function citeLinks(text: string, a: Analysis, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(CITE)) {
    const path = m[1];
    const line = m[2] ?? m[4] ?? m[6];
    const end = m[3] ?? m[5] ?? m[7];
    if (!line && !known(a).has(path)) continue;
    if (!line && !path.includes('/') && !known(a).has(path)) continue;
    out.push(text.slice(last, m.index));
    out.push(
      <a key={`${keyBase}-${m.index}`} className="cite" href={blobUrl(a, path, line ? +line : undefined, end ? +end : undefined)} target="_blank" rel="noreferrer">
        {m[0]}
      </a>,
    );
    last = m.index! + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

function inline(s: string, a: Analysis): ReactNode[] {
  const out: ReactNode[] = [];
  s.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).forEach((part, i) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const inner = part.slice(1, -1);
      const linked = citeLinks(inner, a, `c${i}`);
      out.push(linked.length > 1 ? <Fragment key={i}>{linked}</Fragment> : <code key={i}>{inner}</code>);
    } else if (part.startsWith('**') && part.endsWith('**')) {
      out.push(<b key={i}>{citeLinks(part.slice(2, -2), a, `b${i}`)}</b>);
    } else {
      out.push(<Fragment key={i}>{citeLinks(part, a, `t${i}`)}</Fragment>);
    }
  });
  return out;
}
