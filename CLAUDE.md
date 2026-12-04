## Development

The project is a pnpm workspace deployed as a unified Cloudflare Worker (`kvxin-blog`): `apps/web` (Astro SSR via `@astrojs/cloudflare` + Static Assets), `apps/admin` (Ant Design SPA), and `apps/api` (Hono + Drizzle ORM on D1 + KV + R2 + Turnstile + Workers AI). Run workspace commands from the repository root (`pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm test:smoke`, `pnpm dev`). Standalone Vite/Astro dev runs on ports `5174` / `4322`.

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
