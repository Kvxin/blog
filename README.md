# Kvxin Blog (100% Cloudflare Free-Tier Stack)

全栈个人博客与 CMS 管理系统，完全运行在 Cloudflare 免费套餐（Workers Free + D1 + KV + R2 + Turnstile + Workers AI + Web Analytics）上，零 VPS、零自建数据库、零付费图床。

| 应用 / 包 | 技术栈 | 职责 |
| --- | --- | --- |
| `apps/web` | Astro SSR (`@astrojs/cloudflare`) + Tailwind | 前台多语言博客、RSS、动态 Sitemap、Edge Cache 与统一 Worker 入口 |
| `apps/admin` | React + Vite + Ant Design SPA | 管理员后台：Turnstile 登录、文章/碎碎念/分类标签/R2 图床/站点设置/AI 助手/发布回滚 |
| `apps/api` | Hono + Drizzle ORM (`sqlite-core`) | 运行于 Worker 的轻量无服务器 REST API 与 `/cdn/*` R2 图床缓存分发 |
| `packages/contracts` | TypeScript + Zod | 前后端共享契约校验与快照类型定义 |

## 快速开始（本地全栈开发）

需要 Node.js `>=22.13.0` 与 pnpm `11.25.0`：

```bash
cp .dev.vars.example .dev.vars   # 本地环境变量与默认测试 Turnstile Key
pnpm install --frozen-lockfile
pnpm build                       # 构建 contracts / api / admin SPA 同步 / Astro Worker
pnpm db:migrate:local            # 初始化本地 D1 SQLite 表结构
pnpm dev                         # 启动 wrangler dev（默认 http://127.0.0.1:8788）
```

常用工作区命令：

```bash
pnpm typecheck     # 全工作区 TypeScript + Astro check 类型检查
pnpm test          # @blog/contracts 单元测试 + @blog/api 集成测试（node:sqlite + 模拟 CF 绑定）
pnpm test:smoke    # 在本地真实 workerd + D1 + KV + R2 中运行端到端冒烟验证
pnpm cf:deploy     # 构建并发布统一 Worker 到 Cloudflare
```

## 文档

- [架构设计与安全边界](docs/architecture.md)
- [内容管理与图床 API](docs/api.md)
- [KV/R2 快照发布与瞬时回滚](docs/publishing.md)
- [Workers AI 与翻译/摘要配置](docs/ai.md)
- [Cloudflare 免费全栈上线指南](docs/deployment.md)
- [博客明暗主题说明](docs/theme.md)
- [后台移动端适配](docs/admin-mobile.md)

线上站点与后台运行在同一个域下（如 `https://kvxin.top/` 与 `https://kvxin.top/admin/`），首次登录通过环境变量初始化 D1 管理员账号，不开放公开注册。
