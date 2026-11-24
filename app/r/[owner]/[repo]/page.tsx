import type { Metadata } from 'next';
import { RepoView } from '@/components/RepoView';

type Params = { owner: string; repo: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `${owner}/${repo} — Repo X-Ray` };
}

export default async function Page({ params }: { params: Promise<Params> }) {
  const { owner, repo } = await params;
  return <RepoView owner={owner} repo={repo} />;
}
