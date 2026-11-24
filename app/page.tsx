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

export default async function Home() {
  const ex = await examples();
  return (
    <main className="home">
      <section className="hero">
        <div className="eyebrow">For the first day on any codebase</div>
        <h1>
          See inside any repo <span className="grad">in about a minute.</span>
        </h1>
        <p className="lede">
          Paste a public GitHub repository. Repo X-Ray maps its architecture from the <b>real import graph</b>, writes a
          guided reading tour, and answers questions with citations to exact lines.
        </p>
        <RepoInput />
      </section>

      {ex.length > 0 && (
        <section className="examples">
          <h2 className="h-xs">Explore an example — instant</h2>
          <div className="ex-grid">
            {ex.map((a) => (
              <Link key={a.repo.url} href={`/r/${a.repo.owner}/${a.repo.name}`} className="ex-card">
                <div className="row between">
                  <b>
                    {a.repo.owner}/<span>{a.repo.name}</span>
                  </b>
                  {a.repo.stars != null && <span className="muted small">★ {Intl.NumberFormat('en', { notation: 'compact' }).format(a.repo.stars)}</span>}
                </div>
                <p className="muted small clamp">{a.repo.description}</p>
                <div className="langbar">
                  {a.stats.languages.map((l) => (
                    <span key={l.name} style={{ flex: l.loc, background: l.color }} title={l.name} />
                  ))}
                </div>
                <div className="muted tiny">
                  {a.modules.length} modules · {a.stats.loc.toLocaleString()} lines · {a.stats.languages[0]?.name}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="how">
        <div>
          <span className="num">01</span>
          <b>Static analysis, not guesswork</b>
          <p>The repo is downloaded and parsed. Imports are resolved across JS/TS, Python, Go, Rust, Java, Ruby and more to build the dependency graph.</p>
        </div>
        <div>
          <span className="num">02</span>
          <b>An LLM labels the structure</b>
          <p>The model names each module and explains its role, then plans a reading order from entry point to core.</p>
        </div>
        <div>
          <span className="num">03</span>
          <b>Grounded answers</b>
          <p>Questions are answered from retrieved source excerpts, with clickable file:line citations.</p>
        </div>
      </section>
    </main>
  );
}
