# Cloudflare 免费全栈上线指南

全站统一打包为单个 Cloudflare Worker（`kvxin-blog`），同一域名下托管前台 SSR、后台 `/admin/` SPA、`/api/*` 与 `/cdn/*` 图床，全部使用 Cloudflare 免费配额。

## 1. 创建 Cloudflare 资源（首次一次）

确保本地已安装依赖并登录 Wrangler：

```bash
pnpm install --frozen-lockfile
pnpm exec wrangler login
```

依次创建免费 D1 数据库、KV 命名空间和 R2 存储桶：

```bash
pnpm exec wrangler d1 create blog-db
pnpm exec wrangler kv namespace create BLOG_KV
pnpm exec wrangler r2 bucket create blog-media
```

将上述命令输出的 `database_id` 与 KV `id` 填入仓库根目录 `wrangler.jsonc` 中对应的占位符字段，并将 `BLOG_SITE_URL` / `ADMIN_ORIGIN` 改为你的正式 HTTPS 域名（如 `https://kvxin.top`）。

> 若暂不绑自定义域名，可使用 Wrangler 分配的 `https://<worker>.<subdomain>.workers.dev`，保持 `BLOG_SITE_URL` 与 `ADMIN_ORIGIN` 与浏览器访问地址完全一致即可。

## 2. 配置生产 Secrets 与 Turnstile

前往 Cloudflare Dashboard -> **Turnstile** -> Add Widget，添加你的站点域名获取 `Site Key` 和 `Secret Key`，随后推送生产密钥：

```bash
# 生成并设置用于加密自定义 AI API Key 的 64 位十六进制密钥
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
pnpm exec wrangler secret put AI_ENCRYPTION_KEY

# 设置首次管理员引导凭证（不少于 12 位）
pnpm exec wrangler secret put ADMIN_EMAIL
pnpm exec wrangler secret put ADMIN_PASSWORD
pnpm exec wrangler secret put ADMIN_NAME

# Turnstile 人机验证密钥
pnpm exec wrangler secret put TURNSTILE_SITE_KEY
pnpm exec wrangler secret put TURNSTILE_SECRET_KEY
```

## 3. 执行首次迁移与部署

```bash
pnpm build                # 同步 Admin SPA 并构建 @astrojs/cloudflare Worker
pnpm db:migrate:remote    # 在线上 D1 创建初始数据表
pnpm cf:deploy            # 构建并发布统一 Worker 到 Cloudflare 边缘网络
```

部署完成后：
1. 打开 `https://你的域名/admin/`，使用前面配置的 `ADMIN_EMAIL` / `ADMIN_PASSWORD` 通过 Turnstile 登录，系统会自动在 D1 创建管理员账号。
2. 前往「发布管理」点击一次「生成并发布快照」即可上线空白或初始内容站。
3. 可在 Cloudflare Dashboard -> **Web Analytics** 添加站点，把 32 位 Token 填入后台「站点设置」即完成零 Cookie 访问统计接入。

## 4. 配置 GitHub Actions 自动部署（可选）

在 GitHub Repository Settings -> Secrets and variables -> Actions 中添加：
- `CLOUDFLARE_API_TOKEN`（需含 Workers Scripts、D1、KV、R2、Account Settings 权限）
- `CLOUDFLARE_ACCOUNT_ID`

配置完成后每次推送 `main` 分支都会自动构建、迁移 D1 并部署 Worker（未配置时工作流会安全跳过并给出提示）。

## 5. 本地全栈运行与测试

```bash
cp .dev.vars.example .dev.vars
pnpm build
pnpm db:migrate:local
pnpm dev                  # 本机启动 wrangler dev (http://127.0.0.1:8788)
pnpm test                 # 单元测试 + D1/KV/R2/AI API 集成测试
pnpm test:smoke           # 在 workerd 运行时内进行完整冒烟回归
```
