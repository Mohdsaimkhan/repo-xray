<div align="center">

# Repo X-Ray

**Understand any GitHub repository in about a minute.**

**[Try it live](https://repo-xray-mu.vercel.app)** · [example report](https://repo-xray-mu.vercel.app/r/sindresorhus/is-online)

Paste a repo → get an **architecture map built from the real import graph**, an AI-written explanation of every module,
a **guided reading tour** from entry point to core, and a **chat that answers with `file:line` citations**.

[**Live demo →**](#deploy) · [How it works](#how-it-works) · [Run locally](#run-locally)

<img src="docs/map.png" alt="Interactive architecture map of a repository" width="860" />

</div>

## Why it's different

Most "chat with your repo" tools stuff files into an LLM and hope. Repo X-Ray splits the job:

| | Done by | Why |
|---|---|---|
| Which modules exist, what imports what | **Static analysis** (deterministic) | The map is never hallucinated: every arrow is a resolved import |
| What each module is *for*, the reading order | **LLM** | Naming and explaining is what models are good at |
| Answers to questions | **LLM + BM25 retrieval** over the source | Grounded in real code, cited down to the line |

## Features

- 🗺️ **Architecture map**: interactive graph (React Flow + dagre). Hover to trace dependencies, click for a module's role, key files, and "depends on / used by". Small repos switch to a file-level map automatically.
- 🧭 **Guided tour**: 6–8 files in the order a senior engineer would hand them to you, each with "what to look for" and a code preview.
- 💬 **Ask the code**: streaming answers grounded in retrieved excerpts; `path:line` citations link to the exact lines on GitHub.
- 📊 **Overview**: summary, runtime data flow, stack, language breakdown, entry points, and the most depended-on files.
- 📋 **Copy as Mermaid**: drop the architecture diagram straight into your own README.
- ⚡ **Instant examples**: precomputed showcases load with zero API calls.

**Import resolution** covers JS/TS (incl. `tsconfig` path aliases, index files, `.js`→`.ts`), Python (absolute + relative, packages), Go (module paths *and* symbol-level references inside a package), Rust (`mod`/`use crate::`), Java/Kotlin/Scala, PHP, Ruby and C/C++.

## How it works

```
github.com/owner/repo
        │  1 request: codeload tarball (no API quota), stream-parsed in memory
        ▼
  ┌─────────────────────┐   ┌──────────────────────┐   ┌──────────────────────────┐
  │ Filter & read files │──►│ Import graph         │──►│ Module partitioning      │
  │ skip vendored/build │   │ per-language resolve │   │ split big dirs, ≤16 boxes │
  └─────────────────────┘   └──────────────────────┘   └────────────┬─────────────┘
                                                                     │ modules, edges, entry
                                                                     │ points, hot files,
                                                                     ▼ exported symbols
                            ┌───────────────────────────────────────────────────────┐
                            │ LLM pass 1: summary, stack, name + role per module     │
                            │ LLM pass 2: runtime data flow + guided tour            │
                            │ (outputs validated: unknown ids/paths are dropped)     │
                            └───────────────────────────────────────────────────────┘
```

- Results stream to the browser as NDJSON progress events.
- Context is packed to a per-provider budget: stats → module table with exported symbols → import edges → manifests → README → heads of the most important files.
- Q&A chunks the repo into ~60-line windows and ranks them with BM25 (camelCase/snake_case aware, path-boosted).

## Run locally

```bash
npm install
cp .env.example .env.local     # add a free GEMINI_API_KEY, or leave empty to use Ollama
npm run dev                    # http://localhost:3000
```

**Free AI providers** (pick one):

| Provider | Setup | Notes |
|---|---|---|
| Google Gemini | `GEMINI_API_KEY` from [aistudio.google.com](https://aistudio.google.com/apikey) | Recommended: huge context, generous free tier |
| Groq | `GROQ_API_KEY` from [console.groq.com](https://console.groq.com/keys) | Very fast, smaller context |
| Ollama (local) | `ollama pull qwen2.5-coder:7b` | No key, fully offline LLM |
| Any OpenAI-compatible | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | OpenRouter, Together, … |

Precompute showcase examples (uses your configured provider):

```bash
npm run precompute -- pallets/flask expressjs/express gin-gonic/gin
```

## Deploy

Free on **Vercel**: import the repo, add `GEMINI_API_KEY` (and optionally `NEXT_PUBLIC_REPO_URL`, `GITHUB_TOKEN`) as environment variables, deploy.
Public deployments are rate-limited to 8 new analyses per IP per hour (`RATE_LIMIT_PER_HOUR`) to protect the free key; examples are unlimited.
Optional persistent cache: set `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (Upstash free tier).

## Stack

Next.js 15 (App Router, streaming route handlers) · React 19 · TypeScript · React Flow · dagre · Node streams + zlib (custom tar parser) · Gemini / Groq / Ollama

## Limitations

- Public repositories only; archives over 80 MB compressed are rejected.
- Import resolution is heuristic for dynamic imports, reflection-heavy code and unusual build setups.
- AI explanations can be wrong; the map and citations let you verify them quickly.

## License

MIT
