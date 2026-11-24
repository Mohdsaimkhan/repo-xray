import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'Repo X-Ray — understand any codebase in a minute',
  description: 'Paste a GitHub URL. Get an architecture map built from real imports, a guided reading tour, and a chat grounded in the source.',
  openGraph: {
    title: 'Repo X-Ray',
    description: 'Architecture maps, guided code tours and grounded Q&A for any public GitHub repo.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            <Logo /> Repo X-Ray
          </Link>
          <nav>
            <a href={process.env.NEXT_PUBLIC_REPO_URL || 'https://github.com/'} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--panel-2)" stroke="var(--accent)" strokeOpacity=".5" />
      <circle cx="10" cy="11" r="3" fill="var(--accent)" />
      <circle cx="22" cy="11" r="3" fill="var(--accent-2)" />
      <circle cx="16" cy="22" r="3" fill="var(--accent)" />
      <path d="M12.5 12.5 15 20M19.5 12.5 17 20M13 11h6" stroke="var(--accent)" strokeWidth="1.5" opacity=".7" />
    </svg>
  );
}
