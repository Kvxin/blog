# 架构设计与安全边界

```text
apps/
  web/        Astro SSR (@astrojs/cloudflare) 统一 Worker + Static Assets (/admin/*)
  admin/      React + Vite + Ant Design 后台 SPA，打包并同步至 apps/web/public/admin
  api/        Hono + Drizzle ORM，纯 TypeScript 图像校验、Highlight.js 渲染、Web Crypto
packages/
  contracts/  共享 Zod 校验与快照类型
  tsconfig/   共享 TypeScript 编译配置
scripts/
  sync-admin-assets.mjs   将 Admin SPA 产物复制到 Static Assets
  smoke-cloudflare.mjs    基于 wrangler dev 的完整端到端本地验证
wrangler.jsonc            D1 / KV / R2 / Workers AI 绑定配置
```

## 存储与绑定职责

- **Cloudflare D1 (`DB`)**：存储用户表、文章与多语言译文（含预渲染 HTML 与标题锚点）、碎碎念、分类、标签、R2 媒体元数据、站点/AI 设置以及发布历史任务。因 D1 不支持跨语句 SQL `BEGIN/COMMIT`，多语言写入使用 `db.batch([...])` 与 `WHERE id = ? AND updated_at = ? RETURNING id` 乐观锁条件更新。
- **Cloudflare Workers KV (`KV`)**：保存两类低延迟数据——经过 SHA-256 哈希的管理员会话 `session:<hash>` / 登录限流 `ratelimit:login:<ip>`，以及线上博客实时读取的 `blog:snapshot:current` 公开内容与站点配置快照。
- **Cloudflare R2 (`MEDIA`)**：统一存放图床原图（仅允许 `blog/` 前缀）及历史发布快照备份 `releases/<releaseId>.json`。`/cdn/*` 路由支持 `ETag` / `304 Not Modified` 与 Cloudflare Cache API 边缘缓存。
- **Cloudflare Workers AI (`AI`)**：免 API Key 原生推理绑定，驱动文章翻译与正文摘要；也兼容 AES-256-GCM 加密密钥的自定义公网 HTTPS OpenAI 接口。

## 安全边界

1. **认证与 Turnstile**：无公开注册。若 D1 `users` 为空，仅允许使用秘密变量 `ADMIN_EMAIL` / `ADMIN_PASSWORD`（至少 12 位）首次登录并自动写入加盐 `PBKDF2-SHA256`（100,000 次迭代，Web Crypto C++ 原生实现）密码哈希；启用 `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` 时登录强制校验 Cloudflare Turnstile token，并结合 KV IP 限流防爆破。
2. **Cookie 与 CSRF/Origin**：随机会话令牌存放于 `HttpOnly` + `SameSite=Strict` + `Path=/api` Cookie，服务端仅在 KV 保存 SHA-256 摘要。所有非安全方法校验 `Origin` 白名单、`Content-Type`（JSON 或 upload 专用 `multipart/form-data`）及常量时间对比的 `X-CSRF-Token`。
3. **XSS 与图像防伪**：文章/碎碎念 Markdown 在写入 D1 时通过 `marked` + `highlight.js/lib/common` + `sanitize-html` 预渲染为纯净安全 HTML，绝不将 CMS 内容当 MDX 执行；图片上传经纯 TypeScript 二进制头校验，严格核对 PNG/JPEG/GIF/WebP/AVIF/ICO（含内嵌 PNG）魔数与真实分辨率（上限 10 MB / 40 MP），拒绝 SVG 或伪造文件头。
