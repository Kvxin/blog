# KV/R2 快照发布与瞬时回滚

博客放弃传统的离线全量构建脚本，采用 **预渲染 HTML（写入 D1）+ KV 边缘快照（线上秒切）+ R2 版本归档（无限回滚备份）** 架构。

## 发布流程

点击后台「发布管理」->「生成并发布快照」后，`POST /api/publishing/jobs` 在数毫秒内完成：

1. 查询 D1 中 `status = 'PUBLISHED'` 且 `published_at <= now` 的文章与碎碎念，以及最新站点设置 `site.settings`；草稿、归档与定时未到文章自动排除。
2. 序列化生成 `PublishedSnapshot` JSON。
3. 归档到 R2 键 `releases/<jobId>.json`，作为可回滚历史快照。
4. 原子覆盖写入 Workers KV 键 `blog:snapshot:current`。
5. Astro SSR 边缘中间件每次收到页面请求时读取 KV 快照并以其 `releaseId + snapshotAt` 作为 Cache API 版本前缀——新快照一经写入，旧缓存自然失效，全球边缘节点即刻呈现新版内容。
6. 按 `PUBLISH_KEEP_RELEASES`（默认 20 个版本）自动清理最旧的历史 R2 快照，并强制保护当前上线版本不被删除。

## 瞬时回滚

在「发布记录」中对仍保留 R2 备份的任意历史版本点击「回滚到此版本」：
- 后端从 R2 读取对应 `releases/<releaseId>.json` 并直接覆盖写入 KV `blog:snapshot:current`。
- 全过程不改动 D1 中的草稿与新文章内容，可在任意时刻零重建成本切换线上状态。

## 站点设置的实时生效

修改「站点设置」（如开启/关闭前台主题切换器、修改 Hero 标语或配置 Cloudflare Web Analytics Token）保存 `PUT /api/settings` 时，除写入 D1 外，也会同步更新 KV 快照中的 `settings` 与 `snapshotAt`，前台配置改动无需等待整站再发布即可生效。
