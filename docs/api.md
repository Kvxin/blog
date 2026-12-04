# 内容管理与图床 API

所有管理端路径均挂载在同一 Worker 的 `/api/*` 下，由 `apps/api` 的 Hono 路由处理；图床读取挂载在 `/cdn/*`。

## 鉴权与请求约束

- 仅 `GET /api/health`、`GET /api/auth/config`、`POST /api/auth/login` 与只读的 `GET /cdn/*` 为公开接口；其余所有 `/api/*` 接口强制验证 `blog_session` Cookie。
- 除图片上传 `POST /api/media/upload` 使用 `multipart/form-data` 外，所有写入请求必须携带同源 `Origin`、有效 `X-CSRF-Token` 与 `Content-Type: application/json`。
- `PUT` / `DELETE` 与 `settings` / `ai/config` 更新均强制提交 `expectedUpdatedAt` 乐观锁版本，版本不匹配返回 `409`。

## 路由清单

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/health` | 探活 D1、KV、R2、Workers AI 绑定状态（公开） |
| GET | `/api/auth/config` | 返回 Turnstile 公钥/启用状态与是否待初始化管理员（公开） |
| POST | `/api/auth/login` | 校验 Turnstile、IP 限流、首次自动初始化管理员并签发 KV 会话（公开） |
| GET | `/api/auth/me` | 获取当前管理员与 CSRF Token |
| POST | `/api/auth/logout` | 撤销 KV 会话并清理 Cookie |
| GET / POST / PUT / DELETE | `/api/posts`, `/api/posts/:id` | 多语言文章 CRUD（保存即预渲染安全 HTML 与高亮代码片段） |
| GET / POST / PUT / DELETE | `/api/moments`, `/api/moments/:id` | 碎碎念 CRUD |
| GET / POST / PUT / DELETE | `/api/categories*`, `/api/tags*` | 分类/标签 CRUD 及关联文章计数 |
| GET | `/api/media/config` | 返回 R2 驱动、bucket 名、prefix、允许 MIME 与单文件限制 |
| GET / PATCH | `/api/media`, `/api/media/:id` | 素材分页搜索及 Alt 说明修改 |
| POST | `/api/media/upload` | 上传图片至 R2（二进制验证 JPEG/PNG/WebP/GIF/AVIF/ICO，最大 10 MB） |
| GET / HEAD | `/cdn/*` | 从 R2 流式读取媒体资源，支持 `ETag` / `304` 与边缘缓存 |
| GET / PUT | `/api/settings` | 站点标题、中英简介、Hero 标语、社交链接、主题开关与 Web Analytics Token |
| GET / PUT | `/api/ai/config` | 读取脱敏 AI 配置 / 保存 Workers AI 或加密 OpenAI 配置 |
| POST | `/api/ai/models` | 返回推荐 Workers AI 模型或拉取 OpenAI `/models` |
| POST | `/api/ai/test` | 测试当前已保存 AI 服务连通性 |
| POST | `/api/ai/translate` | 保留代码块与链接占位符，将正文翻译为英文 |
| POST | `/api/ai/summarize` | 根据正文生成单段中/英文摘要，供文章编辑器一键回填 |
| GET | `/api/publishing/overview` | 统计 D1 已发布到时数量与当前 KV 在线 releaseId |
| GET | `/api/publishing/jobs`, `/api/publishing/jobs/:id` | 分页查看发布记录与详细日志 |
| POST | `/api/publishing/jobs` | 原子生成快照写入 KV，归档至 R2 并按配额清理旧版本 |
| POST | `/api/publishing/rollback` | 从 R2 读取指定 `releaseId` 瞬时覆盖回 KV |
