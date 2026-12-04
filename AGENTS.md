## Development

This is a pnpm workspace deployed as a unified Cloudflare Worker (`kvxin-blog`):
- `apps/web`: Astro SSR (`@astrojs/cloudflare`) + Static Assets (`/admin/*`) + Edge Cache
- `apps/admin`: React + Ant Design administration SPA (`/admin/*`)
- `apps/api`: Hono REST API (`/api/*` & `/cdn/*`) backed by D1 (Drizzle ORM), KV, R2, Turnstile, and Workers AI
- `packages/contracts`: Shared Zod validation schemas and TypeScript types

Run workspace scripts from the repository root (`pnpm dev`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm test:smoke`). For standalone Vite/Astro frontend iteration without Wrangler, `pnpm dev:web` runs Astro in background mode on port `4322` (`pnpm dev:admin` on `5174`).

Global API security middleware (`apps/api/src/middleware/security.ts`) protects every `/api/*` route by default with strict `Origin`, `Content-Type`, HttpOnly `SameSite=Strict` session verification (stored hashed in KV), and constant-time `X-CSRF-Token` validation. Only `GET /api/health`, `GET /api/auth/config`, `POST /api/auth/login`, and public `GET /cdn/*` are unauthenticated; never bypass session, Turnstile, Origin, or CSRF checks on write routes, and never execute CMS Markdown as MDX/JS.

When starting the standalone Astro dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Documentation

Full documentation: https://docs.astro.build and https://developers.cloudflare.com/workers/

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Cloudflare Adapter for Astro](https://docs.astro.build/en/guides/integrations-guide/cloudflare/)
