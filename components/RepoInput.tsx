'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function RepoInput({ initial = '' }: { initial?: string }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState('');
  const router = useRouter();

  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const s = v.trim().replace(/\.git$/, '').replace(/\/+$/, '');
    const m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i) ?? s.match(/^([\w.-]+)\/([\w.-]+)$/);
    if (!m) return setErr('Expected "owner/repo" or a github.com link.');
    router.push(`/r/${m[1]}/${m[2]}`);
  };

  return (
    <form className="repo-input" onSubmit={go}>
      <label htmlFor="repo" className="prompt">
        github.com/
      </label>
      <input
        id="repo"
        value={v}
        onChange={(e) => (setV(e.target.value), setErr(''))}
        placeholder="owner/repo"
        autoFocus
        spellCheck={false}
        autoComplete="off"
      />
      <button className="btn ink">Expose ↵</button>
      {err && <span className="err">{err}</span>}
    </form>
  );
}
