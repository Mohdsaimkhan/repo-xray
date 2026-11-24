import { downloadRepo, fetchMeta, parseRepoInput } from './github';
import { analyzeStructure, type FileNode } from './graph';
import { chatJSON, modelLabel, provider } from './llm';
import { cacheGet, cacheSet, rememberFiles } from './cache';
import type { Analysis, Module, ModuleKind, Progress, RepoFile, TourStep } from './types';

const KINDS: ModuleKind[] = ['entry', 'core', 'api', 'ui', 'data', 'cli', 'util', 'config', 'infra', 'other'];

const SYSTEM = `You are a principal engineer who explains unfamiliar codebases to new team members.
You are given the output of a static analysis of a repository (module map, import edges, key files, exported symbols) plus the README.
Be concrete and accurate: name real files, functions and concepts from the input. Never invent files or modules.
Write for a smart developer who has never seen this repo. Plain, direct sentences. No marketing language.`;

export async function analyze(input: string, onProgress: (p: Progress) => void): Promise<Analysis> {
  const t0 = Date.now();
  const ref = parseRepoInput(input);
  onProgress({ type: 'progress', step: 'fetch', detail: `Looking up ${ref.owner}/${ref.name}` });
  const meta = await fetchMeta(ref);
  const owner = meta?.owner ?? ref.owner;
  const name = meta?.name ?? ref.name;
  const branch = ref.ref ?? meta?.branch ?? 'HEAD';

  const cacheKey = `${owner}/${name}@${branch}`.toLowerCase();
  const cached = await cacheGet<Analysis>(cacheKey);
  if (cached) return cached;

  onProgress({ type: 'progress', step: 'fetch', detail: `Downloading ${owner}/${name}${meta?.sizeKb ? ` (${(meta.sizeKb / 1024).toFixed(1)} MB)` : ''}` });
  const dl = await downloadRepo({ owner, name }, branch);
  if (!dl.files.length) throw new Error('No readable source files found in this repository.');
  rememberFiles(`${owner}/${name}@${dl.sha || branch}`, dl.files);

  onProgress({ type: 'progress', step: 'parse', detail: `Parsing ${dl.files.length.toLocaleString()} files and resolving imports` });
  const s = analyzeStructure(dl.files);
  if (!s.modules.length) throw new Error("Couldn't find any source code to map in this repository.");

  const p = provider();
  const material = buildMaterial(dl.files, s, p.budget);

  onProgress({ type: 'progress', step: 'llm', detail: `Reading the architecture with ${modelLabel()}` });
  const a = await chatJSON<{
    summary?: string;
    stack?: string[];
    modules?: { id: string; name: string; role: string; kind: string }[];
  }>(
    [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: `${material}

Return JSON:
{
  "summary": "2 short paragraphs: what this project is and does, then how it is built (main pieces and how they fit together)",
  "stack": ["key languages, frameworks and libraries, max 10"],
  "modules": [{"id": "<exact module id from the MODULES list>", "name": "short human name, 1-3 words", "role": "1-2 sentences: what this module is responsible for, naming key files or symbols", "kind": "one of: ${KINDS.join(', ')}"}]
}
Include every module id from the MODULES list exactly once.`,
      },
    ],
    { maxTokens: 4096 },
  );

  const moduleText = (a.modules ?? []).map((m) => `- ${m.id}: ${m.name} — ${m.role}`).join('\n');
  onProgress({ type: 'progress', step: 'llm', detail: 'Planning a guided tour through the code' });
  const b = await chatJSON<{ data_flow?: string; tour?: { path: string; title: string; why: string }[] }>(
    [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: `${material}

Module roles:
${moduleText}

Return JSON:
{
  "data_flow": "one paragraph tracing what happens at runtime for the main use case (e.g. a request, a command, a render), naming the files involved in order",
  "tour": [{"path": "<exact file path from the input>", "title": "short step title", "why": "2-3 sentences: what to look for in this file and how it connects to the previous step"}]
}
The tour is the reading order you would give a new engineer: 6-8 files, starting from the entry point and following the main flow into the core. Use only file paths that appear in the input.`,
      },
    ],
    { maxTokens: 3000 },
  );

  const known = new Set(s.nodes.keys());
  const allPaths = new Set(dl.files.map((f) => f.path));
  const fixPath = (path: string) => {
    const clean = path.replace(/^\.?\//, '').trim();
    if (allPaths.has(clean)) return clean;
    return [...known].find((k) => k.endsWith('/' + clean)) ?? null;
  };

  const byId = new Map((a.modules ?? []).map((m) => [m.id, m]));
  const modules: Module[] = s.modules.map((m) => {
    const l = byId.get(m.id);
    return {
      ...m,
      name: l?.name?.trim() || prettyId(m.id),
      role: l?.role?.trim() || '',
      kind: KINDS.includes(l?.kind as ModuleKind) ? (l!.kind as ModuleKind) : 'other',
    };
  });

  const tour: TourStep[] = [];
  for (const t of b.tour ?? []) {
    const path = t.path && fixPath(t.path);
    if (path && !tour.some((x) => x.path === path)) tour.push({ path, title: t.title?.trim() || path, why: t.why?.trim() || '' });
  }

  const result: Analysis = {
    repo: {
      owner,
      name,
      branch: branch === 'HEAD' ? 'default branch' : branch,
      sha: dl.sha,
      description: meta?.description ?? '',
      stars: meta?.stars ?? null,
      url: `https://github.com/${owner}/${name}`,
    },
    stats: {
      files: dl.paths.length,
      sourceFiles: s.nodes.size,
      loc: s.loc,
      languages: s.languages.slice(0, 8),
      truncated: dl.truncated,
    },
    summary: a.summary?.trim() ?? '',
    dataFlow: b.data_flow?.trim() ?? '',
    stack: (a.stack ?? []).map(String).slice(0, 12),
    modules,
    edges: s.edges,
    tour: tour.slice(0, 10),
    entrypoints: s.entrypoints,
    hotspots: s.hotspots,
    model: modelLabel(),
    generatedAt: Date.now(),
    ms: Date.now() - t0,
  };
  await cacheSet(cacheKey, result);
  return result;
}

const prettyId = (id: string) => (id.startsWith('(') ? id : id.split('/').pop()!);

/** Pack the most informative facts about the repo into the model's budget. */
function buildMaterial(files: RepoFile[], s: ReturnType<typeof analyzeStructure>, budget: number) {
  const parts: string[] = [];
  const readme = files.find((f) => /^readme(\.\w+)?$/i.test(f.path));
  const manifests = files.filter((f) => /^(package\.json|pyproject\.toml|go\.mod|Cargo\.toml|requirements\.txt|setup\.py|Gemfile|pom\.xml|build\.gradle(\.kts)?|composer\.json)$/.test(f.path));

  parts.push(`REPOSITORY STATS: ${s.nodes.size} source files, ${s.loc.toLocaleString()} lines of code. Languages: ${s.languages.slice(0, 5).map((l) => `${l.name} ${l.loc}`).join(', ')}`);
  if (s.entrypoints.length) parts.push(`LIKELY ENTRY POINTS: ${s.entrypoints.join(', ')}`);
  if (s.hotspots.length) parts.push(`MOST IMPORTED FILES (importer count): ${s.hotspots.map((h) => `${h.path} (${h.inDegree})`).join(', ')}`);

  parts.push(
    'MODULES (id | files | lines | key files with exported symbols):\n' +
      s.modules
        .map((m) => {
          const key = m.files.slice(0, 4).map((f) => {
            const sym = s.nodes.get(f.path)?.symbols.slice(0, 6).join(', ');
            return `${f.path}${sym ? ` [${sym}]` : ''}`;
          });
          return `- ${m.id} | ${m.files.length} | ${m.loc} | ${key.join('; ')}`;
        })
        .join('\n'),
  );
  parts.push('MODULE IMPORTS (from -> to, count):\n' + s.edges.sort((a, b) => b.weight - a.weight).slice(0, 60).map((e) => `${e.from} -> ${e.to} (${e.weight})`).join('\n'));

  for (const m of manifests) parts.push(`FILE ${m.path}:\n${trimManifest(m.content)}`);
  if (readme) parts.push(`README (excerpt):\n${readme.content.replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').slice(0, 5000)}`);

  // Spend what's left of the budget on the heads of the most important files.
  let used = parts.join('\n\n').length;
  const important = rankFiles(s);
  const snippets: string[] = [];
  const per = Math.max(1200, Math.min(4000, Math.floor((budget - used) / 10)));
  for (const n of important) {
    const head = n.content.split('\n').slice(0, 120).join('\n').slice(0, per);
    if (used + head.length > budget) break;
    snippets.push(`FILE ${n.path} (${n.loc} lines):\n${head}`);
    used += head.length + 20;
  }
  parts.push(...snippets);
  return parts.join('\n\n');
}

function rankFiles(s: ReturnType<typeof analyzeStructure>): FileNode[] {
  const seen = new Set<string>();
  const out: FileNode[] = [];
  const push = (p: string) => {
    const n = s.nodes.get(p);
    if (n && !seen.has(p)) (seen.add(p), out.push(n));
  };
  s.entrypoints.forEach(push);
  s.hotspots.forEach((h) => push(h.path));
  for (const m of [...s.modules].sort((a, b) => b.loc - a.loc)) m.files.slice(0, 2).forEach((f) => push(f.path));
  return out;
}

function trimManifest(c: string) {
  try {
    const j = JSON.parse(c);
    return JSON.stringify({ name: j.name, description: j.description, main: j.main, bin: j.bin, scripts: j.scripts, dependencies: j.dependencies, devDependencies: j.devDependencies && Object.keys(j.devDependencies) }, null, 1).slice(0, 2500);
  } catch {
    return c.slice(0, 2000);
  }
}
