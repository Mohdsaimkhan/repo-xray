export const LANGS: Record<string, { name: string; color: string; code: boolean }> = {
  ts: { name: 'TypeScript', color: '#3178c6', code: true },
  tsx: { name: 'TypeScript', color: '#3178c6', code: true },
  mts: { name: 'TypeScript', color: '#3178c6', code: true },
  cts: { name: 'TypeScript', color: '#3178c6', code: true },
  js: { name: 'JavaScript', color: '#f1e05a', code: true },
  jsx: { name: 'JavaScript', color: '#f1e05a', code: true },
  mjs: { name: 'JavaScript', color: '#f1e05a', code: true },
  cjs: { name: 'JavaScript', color: '#f1e05a', code: true },
  vue: { name: 'Vue', color: '#41b883', code: true },
  svelte: { name: 'Svelte', color: '#ff3e00', code: true },
  py: { name: 'Python', color: '#3572a5', code: true },
  go: { name: 'Go', color: '#00add8', code: true },
  rs: { name: 'Rust', color: '#dea584', code: true },
  java: { name: 'Java', color: '#b07219', code: true },
  kt: { name: 'Kotlin', color: '#a97bff', code: true },
  scala: { name: 'Scala', color: '#c22d40', code: true },
  swift: { name: 'Swift', color: '#f05138', code: true },
  rb: { name: 'Ruby', color: '#701516', code: true },
  php: { name: 'PHP', color: '#4f5d95', code: true },
  cs: { name: 'C#', color: '#178600', code: true },
  c: { name: 'C', color: '#555555', code: true },
  h: { name: 'C', color: '#555555', code: true },
  cc: { name: 'C++', color: '#f34b7d', code: true },
  cpp: { name: 'C++', color: '#f34b7d', code: true },
  hpp: { name: 'C++', color: '#f34b7d', code: true },
  dart: { name: 'Dart', color: '#00b4ab', code: true },
  ex: { name: 'Elixir', color: '#6e4a7e', code: true },
  exs: { name: 'Elixir', color: '#6e4a7e', code: true },
  lua: { name: 'Lua', color: '#000080', code: true },
  zig: { name: 'Zig', color: '#ec915c', code: true },
  sh: { name: 'Shell', color: '#89e051', code: true },
  sql: { name: 'SQL', color: '#e38c00', code: true },
  css: { name: 'CSS', color: '#663399', code: false },
  scss: { name: 'SCSS', color: '#c6538c', code: false },
  html: { name: 'HTML', color: '#e34c26', code: false },
  md: { name: 'Markdown', color: '#083fa1', code: false },
  mdx: { name: 'MDX', color: '#fcb32c', code: false },
  rst: { name: 'reStructuredText', color: '#141414', code: false },
  json: { name: 'JSON', color: '#292929', code: false },
  yaml: { name: 'YAML', color: '#cb171e', code: false },
  yml: { name: 'YAML', color: '#cb171e', code: false },
  toml: { name: 'TOML', color: '#9c4221', code: false },
  proto: { name: 'Protobuf', color: '#2b6cb0', code: false },
  graphql: { name: 'GraphQL', color: '#e10098', code: false },
  prisma: { name: 'Prisma', color: '#0c344b', code: false },
};

const SPECIAL = new Set([
  'Dockerfile', 'Makefile', 'Procfile', 'Gemfile', 'Rakefile', 'go.mod', 'Cargo.toml', 'pyproject.toml',
  'requirements.txt', 'setup.py', 'setup.cfg', 'package.json', 'tsconfig.json', 'README', 'LICENSE',
]);

const IGNORED_DIR = /(^|\/)(node_modules|vendor|dist|build|out|\.next|\.nuxt|target|__pycache__|\.git|coverage|\.venv|venv|env|third_party|bower_components|Pods|\.gradle|\.idea|\.yarn|\.cache|site-packages|__snapshots__|testdata|fixtures?)\//;
const IGNORED_FILE = /(\.min\.(js|css)|\.map|\.lock|-lock\.json|-lock\.yaml|\.snap|\.d\.ts|\.pb\.go|_pb2\.py|\.generated\.\w+)$/;

export function ext(path: string) {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}

export function langOf(path: string) {
  return LANGS[ext(path)];
}

export function isWanted(path: string) {
  if (IGNORED_DIR.test(path) || IGNORED_FILE.test(path)) return false;
  const base = path.slice(path.lastIndexOf('/') + 1);
  if (SPECIAL.has(base) || /^README/i.test(base)) return true;
  return !!LANGS[ext(path)];
}

export function isCode(path: string) {
  return !!langOf(path)?.code;
}

export function isTest(path: string) {
  return (
    /(^|\/)(tests?|__tests__|specs?|e2e|cypress|playwright)\//i.test(path) ||
    /[._-](test|spec)\.\w+$/i.test(path) ||
    /_test\.go$/.test(path) ||
    /(^|\/)test_[^/]+\.py$/.test(path) ||
    /(^|\/)conftest\.py$/.test(path)
  );
}

/** Folders that are usually not the "real" architecture. */
export function isPeripheral(path: string) {
  return /(^|\/)(examples?|samples?|demos?|docs?|docs_src|tutorials?|cookbook|benchmarks?|bench|website|playground|\.github|\.devcontainer|_?examples?|\.storybook|stories|scripts)\//i.test(path);
}
