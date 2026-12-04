# Blog Web (`apps/web`)

Astro 7 SSR 博客应用，基于 `@astrojs/cloudflare` 运行于统一 Cloudflare Worker 上，并兼作整个站点的分发入口：

- `/`、`/zh-cn/`、`/blog/*`、`/moments/`、`/about/`、`/rss.xml`、`/zh-cn/rss.xml`、`/sitemap.xml`：通过 `middleware.ts` 从 Workers KV 读取最新 `blog:snapshot:current` 公开快照实时渲染，并利用 Cloudflare Cache API 对 SSR 页面做按发布版本隔离的边缘缓存。
- `/api/*` 与 `/cdn/*`：直接交由 `@blog/api`（Hono Worker API）处理 REST 管理接口与 R2 图床读取。
- `/admin/*`：从 `apps/admin/dist` 同步到 `public/admin/` 并由 Cloudflare Static Assets 高速分发，未命中静态文件时通过 `pages/admin/[...path].ts` 回退至 `/admin/index.html`，自动附加 `X-Robots-Tag: noindex, nofollow`。

日常构建和本地调试请在仓库根目录执行 `pnpm build`、`pnpm dev`、`pnpm typecheck` 与 `pnpm test:smoke`（详见 [部署指南](../../docs/deployment.md)）。
