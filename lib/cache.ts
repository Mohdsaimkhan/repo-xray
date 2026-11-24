import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Analysis, RepoFile } from './types';

/**
 * Two layers:
 *  1. Precomputed showcase analyses shipped in data/examples (instant, zero API cost).
 *  2. In-memory LRU (per server instance). Optional Upstash Redis if env vars are set.
 */
const mem = new Map<string, { v: unknown; at: number }>();
const TTL = 1000 * 60 * 60 * 24;

const upstash = process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  ? { url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN }
  : null;

export function exampleSlug(owner: string, name: string) {
  return `${owner}__${name}`.toLowerCase();
}

export async function loadExample(owner: string, name: string): Promise<Analysis | null> {
  try {
    const file = path.join(process.cwd(), 'data', 'examples', `${exampleSlug(owner, name)}.json`);
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const hit = mem.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.v as T;
  if (upstash) {
    try {
      const r = await fetch(`${upstash.url}/get/${encodeURIComponent('xray:' + key)}`, { headers: { Authorization: `Bearer ${upstash.token}` }, cache: 'no-store' });
      const j = await r.json();
      if (j.result) return JSON.parse(j.result) as T;
    } catch {
      /* cache is best-effort */
    }
  }
  return null;
}

export async function cacheSet(key: string, v: unknown) {
  mem.set(key, { v, at: Date.now() });
  if (mem.size > 50) mem.delete(mem.keys().next().value!);
  if (upstash) {
    try {
      await fetch(`${upstash.url}/set/${encodeURIComponent('xray:' + key)}?EX=604800`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${upstash.token}` },
        body: JSON.stringify(v),
      });
    } catch {
      /* best-effort */
    }
  }
}

// Source files kept briefly so "Ask" doesn't re-download the repo on every question.
const files = new Map<string, { files: RepoFile[]; at: number }>();
export function rememberFiles(key: string, f: RepoFile[]) {
  files.set(key.toLowerCase(), { files: f, at: Date.now() });
  if (files.size > 6) files.delete(files.keys().next().value!);
}
export function recallFiles(key: string) {
  return files.get(key.toLowerCase())?.files ?? null;
}
