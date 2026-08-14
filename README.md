# Neloq

**AI agents that monitor a HubSpot CRM pipeline, surface actionable findings, and re-engage stalled deals and dormant leads.**

> ⚠️ **Status: Archived / unmaintained.** This is the source of a production SaaS that is no longer operated. It is published as a reference and portfolio artifact under the MIT license. It is **not** a plug-and-play install — see [Running it](#running-it) for the real infrastructure it requires. There is no support, no warranty, and no SLA. Fork it and adapt it freely.

---

## What it does

Neloq connects to a HubSpot account and runs four autonomous agents over the pipeline:

| Agent | Role | What it does |
|-------|------|--------------|
| **Atlas** | Deal Guardian | Flags stalled / at-risk active deals |
| **Iris** | Lead Monitor | Flags at-risk and decaying leads |
| **Phoenix** | Deal Resurrection | Finds closed-lost deals worth re-engaging |
| **Ember** | Lead Resurrection | Mines the dormant lead database for contacts worth reviving |

Agents produce **findings** (with reasoning), and the system **tracks outcomes** over time to measure whether acted-on findings converted. LLM analysis supports **bring-your-own-key** (Anthropic Claude or Google Gemini).

## Architecture

- **Frontend:** React 18 + TypeScript + Vite, React Router, TanStack Query, shadcn/ui (Radix), Tailwind CSS
- **Backend:** Vercel serverless functions (`api/`)
- **Database:** Supabase Postgres with Row-Level Security; Supabase Auth for identity
- **Job orchestration:** [Inngest](https://www.inngest.com/) — ~40 event-driven, fan-out functions (initial sync, nightly sync, per-entity agent analysis, resurrection runs, outcome tracking, daily briefing)
- **CRM integration:** HubSpot OAuth 2.0 + REST API, with token refresh, retry, and rate-limit handling
- **LLM:** Anthropic Claude and Google Gemini (provider-abstracted; BYO key)
- **Email:** Resend · **Monitoring:** Sentry · **Tests:** Vitest (unit), Playwright (E2E)

```
api/            Vercel serverless endpoints + _lib/ (agents, inngest functions, crm, hubspot, llm)
src/            React application (pages, components, contexts, lib)
supabase/       Postgres migrations
shared/ types/  Shared contracts and generated DB types
```

## Running it

**This app was engineered for a multi-tenant SaaS and expects paid infrastructure. It will not run correctly on free tiers.** Concretely:

| Service | Why a paid plan is needed |
|---------|---------------------------|
| **Vercel Pro** | The Inngest serve function is configured with `maxDuration: 300` (Hobby caps at 60s); Hobby is also non-commercial-only |
| **Inngest (paid)** | Uses run **priority** and account-scoped **concurrency** (up to 70) — advanced flow-control beyond the free tier |
| **Supabase Pro** | Always-on hourly cron jobs, high job concurrency against the DB, and real CRM data volumes exceed the free tier |

You will also need to provide your own: **HubSpot app** (OAuth client + redirect URI), **Supabase project** (and apply the migrations in `supabase/migrations/`), **Inngest account**, and an **LLM API key** (Anthropic or Gemini). All configuration is via environment variables — see [`.env.example`](.env.example) for the full list.

> To self-host cheaply you would need to decouple from these managed services — e.g. run [self-hosted Inngest](https://www.inngest.com/docs/self-hosting) (open source), replace Vercel functions with a long-running container, and self-host Postgres/Supabase. That work is **not** done in this repository.

### Local development (frontend + API)

```bash
npm install
cp .env.example .env   # then fill in real values
npm run dev            # Vite dev server on port 8080
```

See `package.json` scripts for `dev:full` (Vercel dev), `build`, `typecheck`, `test`, and `test:e2e`.

## License

[MIT](LICENSE) © 2026 Ayush Sharma. Provided as-is, without warranty. "HubSpot" and other product names are trademarks of their respective owners; this project is not affiliated with or endorsed by them.
