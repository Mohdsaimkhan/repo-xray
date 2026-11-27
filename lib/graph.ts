/**
 * Deterministic static analysis: import graph, module partitioning, symbols, entry points.
 * The LLM only *labels* this structure — the map itself is never hallucinated.
 */
import { ext, isCode, isPeripheral, isTest, langOf } from './languages';
import type { Edge, ModuleFile, RepoFile } from './types';

export interface FileNode {
  path: string;
  lang: string;
  loc: number;
  content: string;
  imports: Set<string>; // resolved repo paths
  importedBy: Set<string>;
  symbols: string[];
}

const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const countLines = (s: string) => s.split('\n').filter((l) => l.trim()).length;

function normalize(parts: string[]) {
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

// ---------------------------------------------------------------- import extraction

const JS_IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const PY_FROM = /^\s*from\s+(\.*[\w.]*)\s+import\s+([\w*, ()\n\\]+)/gm;
const PY_IMPORT = /^\s*import\s+([\w., ]+)/gm;
const GO_IMPORT_BLOCK = /import\s*\(([\s\S]*?)\)|import\s+(?:\w+\s+)?"([^"]+)"/g;
const RS_USE = /^\s*(?:pub\s+)?use\s+(crate|super|self)::([\w:]+)/gm;
const RS_MOD = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm;
const JVM_IMPORT = /^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?/gm;
const RB_REQUIRE = /require_relative\s+['"]([^'"]+)['"]/g;
const PHP_USE = /^\s*use\s+([\w\\]+)/gm;
const C_INCLUDE = /#include\s+"([^"]+)"/g;

const JS_EXTS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.vue', '.svelte', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs'];

export function buildGraph(all: RepoFile[]) {
  const nodes = new Map<string, FileNode>();
  for (const f of all) {
    if (!isCode(f.path)) continue;
    nodes.set(f.path, {
      path: f.path,
      lang: langOf(f.path)!.name,
      loc: countLines(f.content),
      content: f.content,
      imports: new Set(),
      importedBy: new Set(),
      symbols: extractSymbols(f.path, f.content),
    });
  }
  const has = (p: string) => nodes.has(p);

  // Python: dotted module name -> file, for every plausible source root.
  const pyIndex = new Map<string, string>();
  // JVM/PHP: fully-qualified-ish suffix -> file
  const suffixIndex = new Map<string, string>();
  for (const p of nodes.keys()) {
    const e = ext(p);
    if (e === 'py') {
      const parts = p.replace(/\.py$/, '').replace(/\/__init__$/, '').split('/');
      for (let i = 0; i < parts.length; i++) {
        const key = parts.slice(i).join('.');
        if (!pyIndex.has(key)) pyIndex.set(key, p);
      }
    }
    if (['java', 'kt', 'scala', 'php', 'cs'].includes(e)) {
      const parts = p.replace(/\.\w+$/, '').split('/');
      for (let i = 0; i < parts.length; i++) {
        const key = parts.slice(i).join('/');
        if (!suffixIndex.has(key)) suffixIndex.set(key, p);
      }
    }
  }

  // Go: module path from go.mod
  const goMods = all
    .filter((f) => f.path.endsWith('go.mod'))
    .map((f) => ({ dir: dirname(f.path), mod: f.content.match(/^module\s+(\S+)/m)?.[1] }))
    .filter((g) => g.mod);
  const goDirs = new Map<string, string>(); // dir -> first file
  // dir -> identifier -> defining file (package-level funcs/types/vars/consts; methods excluded: too ambiguous)
  const goDefs = new Map<string, Map<string, string>>();
  for (const n of nodes.values()) {
    if (!n.path.endsWith('.go')) continue;
    const d = dirname(n.path);
    if (!goDirs.has(d) || n.path.endsWith('_test.go')) goDirs.set(d, goDirs.get(d) && !goDirs.get(d)!.endsWith('_test.go') ? goDirs.get(d)! : n.path);
    if (n.path.endsWith('_test.go')) continue;
    const defs = goDefs.get(d) ?? new Map<string, string>();
    for (const m of n.content.matchAll(/^(?:func\s+|type\s+|var\s+|const\s+)(\w+)/gm)) if (!defs.has(m[1])) defs.set(m[1], n.path);
    for (const m of n.content.matchAll(/^(?:type|var|const)\s*\(([\s\S]*?)^\)/gm))
      for (const l of m[1].matchAll(/^\s+(\w+)/gm)) if (!defs.has(l[1])) defs.set(l[1], n.path);
    goDefs.set(d, defs);
  }

  // TS path aliases (very common: "@/*" -> "./src/*")
  const aliases: [string, string][] = [];
  for (const f of all) {
    if (!/(^|\/)(tsconfig|jsconfig)\.json$/.test(f.path)) continue;
    const m = f.content.match(/"paths"\s*:\s*\{([\s\S]*?)\}/);
    if (!m) continue;
    for (const [, k, v] of m[1].matchAll(/"([^"]+)\/\*"\s*:\s*\[\s*"([^"]+)\/\*"/g)) {
      aliases.push([k + '/', normalize([...dirname(f.path).split('/'), ...v.split('/')]) + '/']);
    }
  }
  if (!aliases.length) aliases.push(['@/', 'src/'], ['~/', 'src/'], ['@/', '']);

  const resolveJs = (from: string, spec: string) => {
    let base: string | null = null;
    if (spec.startsWith('.')) base = normalize([...dirname(from).split('/'), ...spec.split('/')]);
    else {
      for (const [a, target] of aliases) if (spec.startsWith(a)) {
        const cand = target + spec.slice(a.length);
        const hit = JS_EXTS.map((e) => cand + e).find(has) ?? JS_EXTS.map((e) => cand.replace(/\.(m|c)?js$/, '') + e).find(has);
        if (hit) return hit;
      }
      return null;
    }
    return JS_EXTS.map((e) => base + e).find(has) ?? JS_EXTS.map((e) => base!.replace(/\.(m|c)?jsx?$/, '') + e).find(has) ?? null;
  };

  const resolvePy = (from: string, mod: string) => {
    if (mod.startsWith('.')) {
      const dots = mod.match(/^\.+/)![0].length;
      const dir = dirname(from).split('/').filter(Boolean);
      const baseParts = dir.slice(0, dir.length - (dots - 1));
      const rest = mod.slice(dots);
      const p = [...baseParts, ...rest.split('.').filter(Boolean)].join('/');
      return [p + '.py', p + '/__init__.py'].find(has) ?? null;
    }
    return pyIndex.get(mod) ?? null;
  };

  const link = (from: string, to: string | null | undefined) => {
    if (!to || to === from || !nodes.has(to)) return;
    nodes.get(from)!.imports.add(to);
    nodes.get(to)!.importedBy.add(from);
  };

  for (const n of nodes.values()) {
    const e = ext(n.path);
    const src = n.content;
    if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte'].includes(e)) {
      for (const m of src.matchAll(JS_IMPORT)) link(n.path, resolveJs(n.path, m[1] ?? m[2] ?? m[3] ?? m[4]));
    } else if (e === 'py') {
      for (const m of src.matchAll(PY_FROM)) {
        const mod = m[1];
        const names = m[2].replace(/[()\\\n]/g, ' ').split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
        let hit = false;
        // "from pkg import submodule" — link to submodules when they exist
        for (const name of names) {
          const sub = mod.endsWith('.') || mod === '' ? `${mod}${name}` : `${mod}.${name}`;
          const r = resolvePy(n.path, sub);
          if (r) (link(n.path, r), (hit = true));
        }
        if (!hit) link(n.path, resolvePy(n.path, mod));
      }
      for (const m of src.matchAll(PY_IMPORT)) for (const mod of m[1].split(',')) link(n.path, resolvePy(n.path, mod.trim().split(/\s+/)[0]));
    } else if (e === 'go') {
      const idents = new Set(src.match(/\b[A-Za-z_]\w*\b/g) ?? []);
      // same package: files reference each other's identifiers without imports
      const own = goDefs.get(dirname(n.path));
      if (own) for (const id of idents) {
        const def = own.get(id);
        if (def && def !== n.path && id.length > 2) link(n.path, def);
      }
      for (const m of src.matchAll(GO_IMPORT_BLOCK)) {
        const specs = m[1]
          ? [...m[1].matchAll(/^\s*(?:([\w.]+)\s+)?"([^"]+)"/gm)].map((x) => ({ alias: x[1], spec: x[2] }))
          : [{ alias: m[0].match(/import\s+(\w+)\s+"/)?.[1], spec: m[2] }];
        for (const { alias, spec } of specs) for (const g of goMods) if (spec === g.mod || spec.startsWith(g.mod! + '/')) {
          const dir = normalize([...g.dir.split('/'), ...spec.slice(g.mod!.length).split('/')]);
          const segs = spec.split('/');
          const name = alias && alias !== '_' && alias !== '.' ? alias : /^v\d+$/.test(segs.at(-1)!) ? segs.at(-2)! : segs.at(-1)!;
          const defs = goDefs.get(dir);
          let hit = false;
          if (defs) for (const u of src.matchAll(new RegExp(`\\b${name.replace(/[^\w]/g, '')}\\.([A-Z]\\w*)`, 'g'))) {
            const def = defs.get(u[1]);
            if (def) (link(n.path, def), (hit = true));
          }
          if (!hit) link(n.path, goDirs.get(dir));
        }
      }
    } else if (e === 'rs') {
      const crateRoot = n.path.includes('src/') ? n.path.slice(0, n.path.indexOf('src/') + 4) : '';
      for (const m of src.matchAll(RS_MOD)) {
        const dir = /(^|\/)(main|lib|mod)\.rs$/.test(n.path) ? dirname(n.path) : n.path.replace(/\.rs$/, '');
        link(n.path, [`${dir}/${m[1]}.rs`, `${dir}/${m[1]}/mod.rs`].map((p) => p.replace(/^\//, '')).find(has));
      }
      for (const m of src.matchAll(RS_USE)) {
        const segs = m[2].split('::');
        const base = m[1] === 'crate' ? crateRoot : dirname(n.path) + '/';
        for (let i = segs.length; i > 0; i--) {
          const p = base + segs.slice(0, i).join('/');
          const hit = [`${p}.rs`, `${p}/mod.rs`].find(has);
          if (hit) {
            link(n.path, hit);
            break;
          }
        }
      }
    } else if (['java', 'kt', 'scala'].includes(e)) {
      for (const m of src.matchAll(JVM_IMPORT)) link(n.path, suffixIndex.get(m[1].replace(/\./g, '/')));
    } else if (e === 'php') {
      for (const m of src.matchAll(PHP_USE)) link(n.path, suffixIndex.get(m[1].replace(/\\/g, '/')));
    } else if (e === 'rb') {
      for (const m of src.matchAll(RB_REQUIRE)) {
        const p = normalize([...dirname(n.path).split('/'), ...m[1].split('/')]);
        link(n.path, [p, p + '.rb'].find(has));
      }
    } else if (['c', 'h', 'cc', 'cpp', 'hpp'].includes(e)) {
      for (const m of src.matchAll(C_INCLUDE)) link(n.path, normalize([...dirname(n.path).split('/'), ...m[1].split('/')]));
    }
  }
  return nodes;
}

// ---------------------------------------------------------------- symbols

const SYMBOL_RES: Record<string, RegExp[]> = {
  js: [/export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g, /module\.exports\s*=\s*([A-Za-z_$][\w$]*)/g],
  py: [/^(?:async\s+)?def\s+([A-Za-z]\w*)/gm, /^class\s+([A-Za-z]\w*)/gm],
  go: [/^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm, /^type\s+([A-Z]\w*)/gm],
  rs: [/^\s*pub\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+(\w+)/gm],
  jvm: [/(?:public\s+|internal\s+)?(?:abstract\s+|final\s+|data\s+|sealed\s+)?(?:class|interface|enum|record|object)\s+([A-Z]\w*)/g],
  rb: [/^\s*(?:class|module)\s+([A-Z][\w:]*)/gm],
  php: [/^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+(\w+)/gm],
};

function extractSymbols(path: string, src: string) {
  const e = ext(path);
  const key = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'vue', 'svelte'].includes(e)
    ? 'js'
    : ['java', 'kt', 'scala', 'cs', 'swift', 'dart'].includes(e)
      ? 'jvm'
      : e;
  const res = SYMBOL_RES[key];
  if (!res) return [];
  const out = new Set<string>();
  for (const re of res) for (const m of src.matchAll(re)) if (m[1]) out.add(m[1]);
  return [...out].slice(0, 12);
}

// ---------------------------------------------------------------- modules

const MAX_MODULES = 16;

/** Groups files by directory, splitting the biggest groups until the map has a useful number of boxes. */
export function partition(paths: string[]) {
  const depth = new Map<string, number>(); // group key -> prefix depth
  const keyOf = (p: string, d: number) => {
    const parts = p.split('/');
    return parts.length - 1 <= d - 1 ? parts.slice(0, parts.length - 1).join('/') || '(root)' : parts.slice(0, d).join('/');
  };
  const groups = new Map<string, string[]>();
  for (const p of paths) {
    const k = keyOf(p, 1);
    groups.set(k, [...(groups.get(k) ?? []), p]);
    depth.set(k, 1);
  }
  for (let iter = 0; iter < 40 && groups.size < MAX_MODULES; iter++) {
    const splittable = [...groups]
      .filter(([k, fs]) => k !== '(root)' && fs.length >= 6 && fs.some((f) => f.split('/').length > (depth.get(k) ?? 1) + 1))
      .sort((a, b) => b[1].length - a[1].length);
    const target = splittable[0];
    if (!target || target[1].length < paths.length * 0.18) break;
    const [k, fs] = target;
    const d = (depth.get(k) ?? 1) + 1;
    const sub = new Map<string, string[]>();
    for (const f of fs) {
      const parts = f.split('/');
      const sk = parts.length > d ? parts.slice(0, d).join('/') : k;
      sub.set(sk, [...(sub.get(sk) ?? []), f]);
    }
    if (sub.size === 1) {
      // single child dir: descend without changing the box count
      depth.set(k, d);
      const only = [...sub.keys()][0];
      if (only !== k) {
        groups.delete(k);
        groups.set(only, fs);
        depth.set(only, d);
      }
      continue;
    }
    if (groups.size - 1 + sub.size > MAX_MODULES + 4) break;
    groups.delete(k);
    for (const [sk, sfs] of sub) {
      groups.set(sk, sfs);
      depth.set(sk, d);
    }
  }
  return capGroups(groups);
}

/** Fold the smallest groups into "(other)" so the map never exceeds MAX_MODULES boxes. */
function capGroups(groups: Map<string, string[]>) {
  if (groups.size <= MAX_MODULES) return groups;
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length);
  const out = new Map(sorted.slice(0, MAX_MODULES - 1));
  out.set('(other)', sorted.slice(MAX_MODULES - 1).flatMap(([, f]) => f));
  return out;
}

const FILE_LEVEL_MAX = 18;

/** "tty_windows.go" → "tty", "cursed_renderer.go" → "cursed", "key.go"/"keyboard.go" share a prefix family. */
function stemOf(path: string) {
  const base = path.split('/').pop()!.replace(/\.[^.]+$/, '');
  if (base.startsWith('__')) return base;
  return base.split(/[_.-]/)[0].toLowerCase() || base;
}

/**
 * Decide the boxes on the map:
 *  - tiny codebases: one box per file;
 *  - otherwise directory partitioning, and any big *flat* directory (common in Go and Python packages)
 *    is split into filename families instead of becoming one giant box.
 */
export function groupModules(paths: string[]) {
  if (paths.length <= FILE_LEVEL_MAX) return new Map(paths.map((p) => [p, [p]]));
  const groups = partition(paths);
  const out = new Map<string, string[]>();
  for (const [k, fs] of groups) {
    const dir = k === '(root)' ? '' : k;
    const flat = fs.filter((f) => f.slice(0, f.lastIndexOf('/') + 1) === (dir ? dir + '/' : ''));
    if (fs.length <= 12 || fs.length < paths.length * 0.5 || flat.length < fs.length * 0.7 || groups.size >= MAX_MODULES) {
      out.set(k, fs);
      continue;
    }
    const fam = new Map<string, string[]>();
    // shortest stems first so "key" exists before "keyboard" looks for a parent
    for (const f of [...fs].sort((x, y) => stemOf(x).length - stemOf(y).length)) {
      // merge prefix families: "key" absorbs "keyboard", "keys"
      let st = stemOf(f);
      const parent = [...fam.keys()].find((x) => x.length >= 3 && st.startsWith(x));
      if (parent) st = parent;
      fam.set(st, [...(fam.get(st) ?? []), f]);
    }
    for (const [st, ffs] of fam) out.set(`${dir ? dir + '/' : ''}${st}${ffs.length > 1 ? '*' : ''}`, ffs);
  }
  return capGroups(out);
}

export function analyzeStructure(files: RepoFile[]) {
  const nodes = buildGraph(files);
  const code = [...nodes.values()];
  const nonTest = code.filter((n) => !isTest(n.path));
  let core = nonTest.filter((n) => !isPeripheral(n.path));
  if (core.length < 3) core = nonTest.length >= 3 ? nonTest : code;

  const coreSet = new Set(core.map((n) => n.path));
  const inDeg = (n: FileNode) => [...n.importedBy].filter((p) => coreSet.has(p)).length;
  const groups = groupModules(core.map((n) => n.path));
  const moduleOf = new Map<string, string>();
  for (const [k, fs] of groups) for (const f of fs) moduleOf.set(f, k);

  const modules = [...groups].map(([id, fs]) => {
    const files: ModuleFile[] = fs
      .map((p) => nodes.get(p)!)
      .map((n) => ({ path: n.path, loc: n.loc, inDegree: inDeg(n) }))
      .sort((a, b) => b.inDegree - a.inDegree || b.loc - a.loc);
    const languages: Record<string, number> = {};
    for (const f of files) {
      const l = nodes.get(f.path)!.lang;
      languages[l] = (languages[l] ?? 0) + f.loc;
    }
    return { id, files, loc: files.reduce((a, f) => a + f.loc, 0), languages };
  });

  const edgeMap = new Map<string, number>();
  for (const n of core) {
    const a = moduleOf.get(n.path)!;
    for (const t of n.imports) {
      const b = moduleOf.get(t);
      if (!b || a === b) continue;
      const k = `${a}\u0000${b}`;
      edgeMap.set(k, (edgeMap.get(k) ?? 0) + 1);
    }
  }
  const edges: Edge[] = [...edgeMap].map(([k, weight]) => {
    const [from, to] = k.split('\u0000');
    return { from, to, weight };
  });

  const hotspots = core
    .map((n) => ({ path: n.path, inDegree: inDeg(n), loc: n.loc }))
    .filter((n) => n.inDegree > 0)
    .sort((a, b) => b.inDegree - a.inDegree || b.loc - a.loc)
    .slice(0, 8);

  const entrypoints = findEntrypoints(files, nodes);

  const langTotals = new Map<string, { loc: number; color: string }>();
  for (const n of code) {
    const l = langOf(n.path)!;
    const cur = langTotals.get(l.name) ?? { loc: 0, color: l.color };
    cur.loc += n.loc;
    langTotals.set(l.name, cur);
  }
  const languages = [...langTotals].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.loc - a.loc);

  return { nodes, modules, edges, hotspots, entrypoints, languages, loc: code.reduce((a, n) => a + n.loc, 0) };
}

function findEntrypoints(files: RepoFile[], nodes: Map<string, FileNode>) {
  const out: string[] = [];
  const add = (p?: string | null) => p && nodes.has(p) && !out.includes(p) && out.push(p);
  const pkg = files.find((f) => f.path === 'package.json');
  if (pkg) {
    try {
      const j = JSON.parse(pkg.content);
      const cands = [j.main, j.module, typeof j.bin === 'string' ? j.bin : Object.values(j.bin ?? {})[0], typeof j.exports === 'string' ? j.exports : j.exports?.['.']?.import ?? j.exports?.['.']?.default];
      for (const c of cands) if (typeof c === 'string') {
        const p = c.replace(/^\.\//, '');
        add([p, p.replace(/^dist\//, 'src/').replace(/\.js$/, '.ts'), p.replace(/^(dist|lib)\//, 'src/').replace(/\.c?js$/, '.ts')].find((x) => nodes.has(x)));
      }
    } catch {
      /* ignore */
    }
  }
  const patterns = [
    /^(src\/)?(main|index|app|server|cli)\.(ts|tsx|js|mjs|py|go|rs)$/,
    /^src\/(lib|main)\.rs$/,
    /^cmd\/[^/]+\/main\.go$/,
    /^main\.go$/,
    /(^|\/)__main__\.py$/,
    /^manage\.py$/,
    /^app\/(page|layout)\.(tsx|jsx)$/,
    /^src\/app\/(page|layout)\.(tsx|jsx)$/,
    /^[\w-]+\/__init__\.py$/,
    /^src\/[\w-]+\/__init__\.py$/,
    /(^|\/)Application\.(java|kt)$/,
  ];
  for (const p of nodes.keys()) if (patterns.some((re) => re.test(p))) add(p);
  return out.slice(0, 6);
}
