import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { isWanted } from './languages';
import { type RepoFile, type RepoRef, UserError } from './types';

const MAX_COMPRESSED = 80 * 1024 * 1024; // refuse giant monorepos
const MAX_KEPT_BYTES = 30 * 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024;

/** Accepts "owner/repo", github URLs (incl. /tree/<branch>), and .git URLs. */
export function parseRepoInput(input: string): RepoRef {
  const s = input.trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m =
    s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:\/tree\/([^?#]+))?/i) ??
    s.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!m) throw new UserError('Enter a GitHub repository like "owner/repo" or a github.com URL.');
  return { owner: m[1], name: m[2], ref: m[3] };
}

export async function fetchMeta(r: RepoRef) {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'repo-xray' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  try {
    const res = await fetch(`https://api.github.com/repos/${r.owner}/${r.name}`, { headers, next: { revalidate: 3600 } });
    if (res.status === 404) throw new UserError(`Repository ${r.owner}/${r.name} not found (private repos aren't supported).`);
    if (!res.ok) return null; // rate-limited: metadata is optional
    const j = await res.json();
    return {
      owner: j.owner?.login as string,
      name: j.name as string,
      description: (j.description ?? '') as string,
      stars: j.stargazers_count as number,
      branch: j.default_branch as string,
      sizeKb: j.size as number,
    };
  } catch (e) {
    if (e instanceof UserError) throw e;
    return null;
  }
}

/**
 * Downloads the repo as a single tarball from codeload (no API quota) and stream-parses it,
 * keeping only text/source files. Returns every path seen, plus the contents we kept.
 */
export async function downloadRepo(r: RepoRef, ref: string) {
  const res = await fetch(`https://codeload.github.com/${r.owner}/${r.name}/tar.gz/${encodeURIComponent(ref)}`);
  if (res.status === 404) throw new UserError(`Couldn't download ${r.owner}/${r.name}@${ref}. Is the repo public and the branch correct?`);
  if (!res.ok || !res.body) throw new Error(`GitHub download failed (${res.status})`);

  const files: RepoFile[] = [];
  const paths: string[] = [];
  let kept = 0;
  let truncated = false;
  let sha = '';

  const parser = new TarParser(
    (path, size) => {
      paths.push(path);
      if (size > MAX_FILE_BYTES || !isWanted(path)) return false;
      if (kept + size > MAX_KEPT_BYTES) return (truncated = true), false;
      kept += size;
      return true;
    },
    (path, data) => {
      if (data.includes(0)) return; // binary
      files.push({ path, content: data.toString('utf8') });
    },
    (comment) => (sha = comment),
  );

  let compressed = 0;
  const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
  body.on('data', (c: Buffer) => {
    compressed += c.length;
    if (compressed > MAX_COMPRESSED) body.destroy(new UserError('This repository is too large to analyze (over 80 MB compressed).'));
  });
  const gunzip = body.pipe(zlib.createGunzip());
  body.on('error', (e) => gunzip.destroy(e));
  for await (const chunk of gunzip) parser.push(chunk as Buffer);

  return { files, paths, sha, truncated };
}

/** Minimal streaming ustar/pax parser. Strips the tarball's top-level "<repo>-<sha>/" directory. */
class TarParser {
  private buf: Buffer = Buffer.alloc(0);
  private state: 'header' | 'data' | 'skip' | 'end' = 'header';
  private remaining = 0;
  private pad = 0;
  private cur: { path: string; type: string; size: number } | null = null;
  private nextPath: string | null = null;

  constructor(
    private want: (path: string, size: number) => boolean,
    private onFile: (path: string, data: Buffer) => void,
    private onGlobalComment: (c: string) => void,
  ) {}

  push(chunk: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    for (;;) {
      if (this.state === 'end') return;
      if (this.state === 'skip') {
        const n = Math.min(this.remaining, this.buf.length);
        this.buf = this.buf.subarray(n);
        this.remaining -= n;
        if (this.remaining > 0) return;
        this.state = 'header';
        continue;
      }
      if (this.state === 'header') {
        if (this.buf.length < 512) return;
        const h = this.buf.subarray(0, 512);
        this.buf = this.buf.subarray(512);
        if (h.every((b) => b === 0)) {
          this.state = 'end';
          return;
        }
        const str = (a: number, b: number) => h.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
        const size = parseInt(str(124, 136).trim() || '0', 8);
        const type = str(156, 157) || '0';
        const prefix = h.subarray(257, 262).toString() === 'ustar' ? str(345, 500) : '';
        const raw = this.nextPath ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
        this.nextPath = null;
        const path = raw.split('/').slice(1).join('/');
        this.pad = (512 - (size % 512)) % 512;
        const meta = type === 'x' || type === 'g' || type === 'L';
        const keep = meta || ((type === '0' || type === '7') && !!path && this.want(path, size));
        this.cur = { path, type, size };
        if (keep && size > 0) {
          this.remaining = size;
          this.state = 'data';
        } else {
          this.remaining = size + this.pad;
          this.state = 'skip';
        }
        continue;
      }
      if (this.state === 'data') {
        if (this.buf.length < this.remaining) return;
        const data = this.buf.subarray(0, this.remaining);
        this.buf = this.buf.subarray(this.remaining);
        this.handle(data);
        this.remaining = this.pad;
        this.state = 'skip';
      }
    }
  }

  private handle(data: Buffer) {
    const c = this.cur!;
    if (c.type === 'L') {
      this.nextPath = data.toString('utf8').replace(/\0.*$/s, '');
    } else if (c.type === 'x' || c.type === 'g') {
      const rec = parsePax(data);
      if (c.type === 'x' && rec.path) this.nextPath = rec.path;
      if (c.type === 'g' && rec.comment) this.onGlobalComment(rec.comment);
    } else {
      this.onFile(c.path, Buffer.from(data));
    }
  }
}

function parsePax(data: Buffer) {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp < 0) break;
    const len = parseInt(data.subarray(i, sp).toString(), 10);
    if (!len) break;
    const rec = data.subarray(sp + 1, i + len - 1).toString('utf8');
    const eq = rec.indexOf('=');
    out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}
