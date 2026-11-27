import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import Link from 'next/link';
import { RepoInput } from '@/components/RepoInput';
import type { Analysis } from '@/lib/types';

async function examples() {
  const dir = path.join(process.cwd(), 'data', 'examples');
  try {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
    const all = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), 'utf8')) as Analysis));
    return all.sort((a, b) => (b.repo.stars ?? 0) - (a.repo.stars ?? 0));
  } catch {
    return [];
  }
}

const compact = (n: number) => Intl.NumberFormat('en', { notation: 'compact' }).format(n);

export default async function Home() {
  const ex = await examples();
  // Fig. 1 should read at a glance: prefer a small, well-connected graph over the most-starred repo.
  const fig = ex.find((a) => a.repo.owner === 'expressjs') ?? [...ex].sort((x, y) => Math.abs(x.modules.length - 7) - Math.abs(y.modules.length - 7))[0];
  return (
    <main className="home">
      <section className="hero">
        <div className="hero-text">
          <p className="label">Plate I · Code reading instrument</p>
          <h1>
            Read an unfamiliar codebase <em>like a radiograph.</em>
          </h1>
          <p className="lede">
            Give it a public GitHub repository. It parses every import to draw the real architecture, has a language
            model annotate what each part is for, then hands you a reading order and answers questions cited to the line.
          </p>
          <RepoInput />
        </div>
        {fig && <Figure a={fig} />}
      </section>

      {ex.length > 0 && (
        <section className="block">
          <header className="block-head">
            <span className="label">§1 Specimens on file</span>
            <span className="label muted">Precomputed · open instantly</span>
          </header>
          <table className="specimens">
            <thead>
              <tr>
                <th>Repository</th>
                <th className="hide-sm">Description</th>
                <th>Language</th>
                <th className="num">Modules</th>
                <th className="num hide-sm">Lines</th>
                <th className="num hide-sm">Stars</th>
                <th aria-label="open" />
              </tr>
            </thead>
            <tbody>
              {ex.map((a) => (
                <tr key={a.repo.url}>
                  <td>
                    <Link href={`/r/${a.repo.owner}/${a.repo.name}`} className="row-link">
                      <span className="muted">{a.repo.owner}/</span>
                      {a.repo.name}
                    </Link>
                  </td>
                  <td className="hide-sm desc"><span>{a.repo.description}</span></td>
                  <td>{a.stats.languages[0]?.name}</td>
                  <td className="num">{a.modules.length}</td>
                  <td className="num hide-sm">{compact(a.stats.loc)}</td>
                  <td className="num hide-sm">{a.repo.stars != null ? compact(a.repo.stars) : '—'}</td>
                  <td className="num arrow">→</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="block">
        <header className="block-head">
          <span className="label">§2 Method</span>
        </header>
        <div className="method">
          <div>
            <h3>The map is computed.</h3>
            <p>
              The repository is downloaded as one archive and parsed in memory. Imports are resolved across JS/TS, Python,
              Go, Rust, Java, Ruby, PHP and C, then folded into modules. Every arrow you see is a real import.
            </p>
          </div>
          <div>
            <h3>The labels are written.</h3>
            <p>
              A language model reads the module table, exported symbols and key files, then names each module, explains
              its job, and plans a reading order from the entry point inward.
            </p>
          </div>
          <div>
            <h3>The answers are cited.</h3>
            <p>
              Questions are answered from source excerpts retrieved with BM25. Every claim links to a file and line, so a
              wrong answer is a click away from being caught.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}

/** A real, tiny rendering of one example's module graph: the hero illustration is the product itself. */
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

function Figure({ a }: { a: Analysis }) {
  const mods = [...a.modules].sort((x, y) => y.loc - x.loc).slice(0, 7);
  const ids = new Set(mods.map((m) => m.id));
  const edges = a.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  // Rank by depth from entry-ish modules so arrows mostly flow left → right.
  const depth = new Map<string, number>(mods.map((m) => [m.id, 0]));
  for (let i = 0; i < mods.length; i++) for (const e of edges) depth.set(e.to, Math.max(depth.get(e.to)!, depth.get(e.from)! + 1));
  const cols = new Map<number, string[]>();
  mods.forEach((m) => {
    const d = Math.min(depth.get(m.id)!, 3);
    cols.set(d, [...(cols.get(d) ?? []), m.id]);
  });
  const BW = 136; // box width
  const BH = 28;
  const GAP_X = 40;
  const ncol = Math.max(...cols.keys()) + 1;
  const nrow = Math.max(...[...cols.values()].map((l) => l.length));
  const W = 40 + ncol * BW + (ncol - 1) * GAP_X;
  const H = Math.max(220, 40 + nrow * (BH + 26));
  const pos = new Map<string, { x: number; y: number }>();
  cols.forEach((list, c) =>
    list.forEach((id, r) => pos.set(id, { x: 20 + c * (BW + GAP_X), y: (H - list.length * (BH + 26) + 26) / 2 + r * (BH + 26) })),
  );
  const name = (id: string) => a.modules.find((m) => m.id === id)!.name;

  return (
    <figure className="figure">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Module graph of ${a.repo.owner}/${a.repo.name}`}>
        <defs>
          <marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 8 4 0 8z" fill="currentColor" />
          </marker>
        </defs>
        {edges.map((e) => {
          const p = pos.get(e.from)!;
          const q = pos.get(e.to)!;
          return <path key={e.from + e.to} d={`M${p.x + BW} ${p.y + BH / 2} C ${p.x + BW + GAP_X / 2} ${p.y + BH / 2}, ${q.x - GAP_X / 2} ${q.y + BH / 2}, ${q.x - 2} ${q.y + BH / 2}`} fill="none" stroke="currentColor" strokeWidth="0.8" markerEnd="url(#ah)" />;
        })}
        {mods.map((m, i) => {
          const p = pos.get(m.id)!;
          return (
            <g key={m.id} transform={`translate(${p.x} ${p.y})`}>
              <rect width={BW} height={BH} fill={i === 0 ? 'var(--ink)' : 'var(--paper)'} stroke="currentColor" />
              <text x="8" y="18" className="fig-t" fill={i === 0 ? 'var(--paper)' : 'currentColor'}>
                {clip(name(m.id), 18)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span>Fig. 1</span> Module graph of{' '}
        <Link href={`/r/${a.repo.owner}/${a.repo.name}`}>
          {a.repo.owner}/{a.repo.name}
        </Link>
        , as computed from {a.edges.reduce((s, e) => s + e.weight, 0)} imports.
      </figcaption>
    </figure>
  );
}
