/**
 * Precompute showcase analyses into data/examples/*.json.
 * They're served instantly on the homepage and cost no API calls in production.
 *
 *   npm run precompute -- pallets/flask expressjs/express
 *
 * Uses whatever provider your env configures (.env.local is loaded automatically).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Minimal .env.local loader (no dependency).
try {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {
  /* no .env.local */
}

const { analyze } = await import('../lib/analyze');
const { exampleSlug } = await import('../lib/cache');

const repos = process.argv.slice(2);
if (!repos.length) {
  console.error('usage: npm run precompute -- owner/repo [owner/repo ...]');
  process.exit(1);
}

for (const repo of repos) {
  const t = Date.now();
  process.stdout.write(`${repo} … `);
  try {
    const a = await analyze(repo, (p) => process.stdout.write(`\n  ${p.detail}`));
    const file = path.join('data', 'examples', `${exampleSlug(a.repo.owner, a.repo.name)}.json`);
    writeFileSync(file, JSON.stringify(a));
    console.log(`\n  ✓ ${a.modules.length} modules, ${a.edges.length} edges, ${a.tour.length} tour steps → ${file} (${((Date.now() - t) / 1000).toFixed(0)}s)`);
  } catch (e) {
    console.log(`\n  ✗ ${e instanceof Error ? e.message : e}`);
  }
}
