import { isCode, isPeripheral, isTest } from './languages';
import type { RepoFile } from './types';

/** BM25 over ~60-line chunks, with file path tokens boosted. Good enough to ground Q&A in real code. */
const STOP = new Set('the a an and or of to in on for with is are be it this that how what where why does do which file code repo'.split(' '));
const tok = (s: string) =>
  (s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .match(/[a-z0-9_]{2,}/g) ?? []
  )
    .flatMap((w) => (w.includes('_') ? [w, ...w.split('_').filter(Boolean)] : [w]))
    .filter((w) => !STOP.has(w))
    .map(stem);

/** Crude suffix stemmer: routing/routes/router/routed -> rout. */
function stem(w: string) {
  if (w.length <= 4) return w;
  return w.replace(/(ations?|ings?|ers?|ed|es|s)$/, '').replace(/e$/, '') || w;
}

interface Chunk {
  path: string;
  start: number;
  text: string;
  tf: Map<string, number>;
  len: number;
}

export function chunkFiles(files: RepoFile[], lines = 60): Chunk[] {
  const out: Chunk[] = [];
  // Tests and examples mention every concept constantly and drown out the implementation.
  const main = files.filter((f) => !isTest(f.path) && !isPeripheral(f.path) && isCode(f.path));
  const pool = main.length >= 5 ? [...main, ...files.filter((f) => /^readme/i.test(f.path))] : files;
  for (const f of pool) {
    if (!isCode(f.path) && !/readme|\.md$/i.test(f.path)) continue;
    const ls = f.content.split('\n');
    for (let i = 0; i < ls.length; i += lines) {
      const text = ls.slice(i, i + lines).join('\n');
      if (!text.trim()) continue;
      const toks = [...tok(text), ...tok(f.path), ...tok(f.path)];
      const tf = new Map<string, number>();
      toks.forEach((t) => tf.set(t, (tf.get(t) ?? 0) + 1));
      out.push({ path: f.path, start: i + 1, text, tf, len: toks.length });
    }
  }
  return out;
}

export function search(chunks: Chunk[], query: string, budgetChars: number) {
  const q = [...new Set(tok(query))];
  const N = chunks.length || 1;
  const avg = chunks.reduce((a, c) => a + c.len, 0) / N || 1;
  const df = new Map(q.map((t) => [t, chunks.reduce((a, c) => a + (c.tf.has(t) ? 1 : 0), 0)]));
  const scored = chunks
    .map((c) => {
      let s = 0;
      for (const t of q) {
        const f = c.tf.get(t);
        if (!f) continue;
        const d = df.get(t)!;
        s += Math.log(1 + (N - d + 0.5) / (d + 0.5)) * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (c.len / avg))));
      }
      return { c, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);

  const picked: Chunk[] = [];
  let used = 0;
  for (const { c } of scored) {
    if (used + c.text.length > budgetChars) continue;
    picked.push(c);
    used += c.text.length + 40;
    if (picked.length >= 14) break;
  }
  return picked.map((c) => {
    const numbered = c.text.split('\n').map((l, i) => `${c.start + i}| ${l}`).join('\n');
    return `--- ${c.path} (lines ${c.start}-${c.start + c.text.split('\n').length - 1})\n${numbered}`;
  });
}
