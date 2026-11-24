export interface RepoRef {
  owner: string;
  name: string;
  ref?: string;
}

export interface RepoFile {
  path: string;
  content: string;
}

export interface ModuleFile {
  path: string;
  loc: number;
  inDegree: number;
}

export type ModuleKind =
  | 'entry'
  | 'core'
  | 'api'
  | 'ui'
  | 'data'
  | 'cli'
  | 'util'
  | 'config'
  | 'infra'
  | 'other';

export interface Module {
  id: string; // directory prefix, or "(root)"
  name: string; // human name (LLM)
  role: string; // one-two sentence responsibility (LLM)
  kind: ModuleKind;
  loc: number;
  files: ModuleFile[];
  languages: Record<string, number>;
}

export interface Edge {
  from: string;
  to: string;
  weight: number; // number of file-level imports
}

export interface TourStep {
  path: string;
  title: string;
  why: string;
}

export interface Analysis {
  repo: {
    owner: string;
    name: string;
    branch: string;
    sha: string;
    description: string;
    stars: number | null;
    url: string;
  };
  stats: {
    files: number; // all paths in the repo
    sourceFiles: number;
    loc: number;
    languages: { name: string; loc: number; color: string }[];
    truncated: boolean;
  };
  summary: string;
  dataFlow: string;
  stack: string[];
  modules: Module[];
  edges: Edge[];
  tour: TourStep[];
  entrypoints: string[];
  hotspots: { path: string; inDegree: number; loc: number }[];
  model: string;
  generatedAt: number;
  ms: number;
}

export type Progress = { type: 'progress'; step: 'fetch' | 'parse' | 'llm' | 'done'; detail: string };
export type StreamEvent = Progress | { type: 'result'; data: Analysis } | { type: 'error'; message: string };

export class UserError extends Error {}
