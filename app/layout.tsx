import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, Instrument_Serif } from 'next/font/google';
import Link from 'next/link';
import './globals.css';

const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--f-serif' });
const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--f-sans' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--f-mono' });

export const metadata: Metadata = {
  title: 'Repo X-Ray: read any codebase in a minute',
  description: 'Paste a GitHub URL. Get an architecture map built from real imports, a guided reading tour, and answers cited to the line.',
  openGraph: {
    title: 'Repo X-Ray',
    description: 'Architecture maps, guided code tours and grounded Q&A for any public GitHub repo.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            <Mark /> <span>Repo&nbsp;X-Ray</span>
          </Link>
          <nav>
            <span className="hide-sm">No. 02 / Code reading instruments</span>
            <a href={process.env.NEXT_PUBLIC_REPO_URL || 'https://github.com/'} target="_blank" rel="noreferrer">
              Source ↗
            </a>
          </nav>
        </header>
        {children}
        <footer className="foot">
          <span>Repo X-Ray. Static analysis + a language model. Maps are computed, not generated.</span>
          <span>Public repositories only</span>
        </footer>
      </body>
    </html>
  );
}

/** A crosshair over a tiny dependency graph: the "film" mark. */
function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden className="mark">
      <rect x="0.5" y="0.5" width="21" height="21" fill="none" stroke="currentColor" />
      <path d="M11 0v4M11 18v4M0 11h4M18 11h4" stroke="currentColor" />
      <circle cx="8" cy="8.5" r="1.8" fill="currentColor" />
      <circle cx="14.5" cy="9" r="1.8" fill="var(--signal)" />
      <circle cx="11" cy="14.5" r="1.8" fill="currentColor" />
      <path d="M8 8.5 11 14.5 14.5 9" fill="none" stroke="currentColor" strokeWidth="0.9" />
    </svg>
  );
}
