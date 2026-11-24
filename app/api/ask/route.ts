import { recallFiles, rememberFiles } from '@/lib/cache';
import { downloadRepo } from '@/lib/github';
import { chatStream, type Msg } from '@/lib/llm';
import { chunkFiles, search } from '@/lib/retrieve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface Body {
  owner: string;
  name: string;
  sha: string;
  question: string;
  context: string; // summary + module roles, sent by the client
  history: { role: 'user' | 'assistant'; content: string }[];
}

const SYSTEM = `You are a senior engineer answering questions about a specific codebase.
You get: an overview, the list of files that exist in the repo, and retrieved source excerpts (each line prefixed with its line number).
Rules:
- Base every claim on the excerpts. Only mention files that appear in the FILE LIST.
- If code is imported from a third-party package (e.g. require('router') or import x from 'lodash'), say it lives in that external package — do not invent a local file for it.
- After each claim, cite the supporting location as path:line, e.g. "routes are registered in app.use (lib/application.js:190)". Citations become links.
- Keep answers short and concrete: 1-3 short paragraphs or a list. Quote code in \`\`\`lang blocks only when it helps.
- If the excerpts don't answer the question, say so and name the files you'd read next.`;

export async function POST(req: Request) {
  const b = (await req.json()) as Body;
  if (!b?.question?.trim() || !/^[\w.-]+$/.test(b.owner) || !/^[\w.-]+$/.test(b.name)) {
    return new Response('Bad request', { status: 400 });
  }
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const ref = b.sha || 'HEAD';
        const key = `${b.owner}/${b.name}@${ref}`;
        let files = recallFiles(key);
        if (!files) {
          files = (await downloadRepo({ owner: b.owner, name: b.name }, ref)).files;
          rememberFiles(key, files);
        }
        const query = [b.question, ...b.history.filter((h) => h.role === 'user').slice(-2).map((h) => h.content)].join(' ');
        const excerpts = search(chunkFiles(files), query, 24000);
        const fileList = files.map((f) => f.path).filter((p) => !/(^|\/)(test|tests|__tests__|examples?|docs?)\//.test(p)).slice(0, 300).join('\n');
        const messages: Msg[] = [
          { role: 'system', content: `${SYSTEM}\n\nREPOSITORY ${b.owner}/${b.name}\n${b.context.slice(0, 6000)}\n\nFILE LIST:\n${fileList}\n\nSOURCE EXCERPTS:\n${excerpts.join('\n\n') || '(no matching code found)'}` },
          ...b.history.slice(-6).map((h) => ({ role: h.role, content: h.content.slice(0, 3000) }) as Msg),
          { role: 'user', content: b.question },
        ];
        for await (const t of chatStream(messages, { maxTokens: 1500, temperature: 0.2 })) controller.enqueue(enc.encode(t));
      } catch (e) {
        controller.enqueue(enc.encode(`\n\n⚠️ ${e instanceof Error ? e.message : String(e)}`));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
