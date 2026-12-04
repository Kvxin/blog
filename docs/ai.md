# AI 管理与翻译 / 摘要生成

后台 `/admin/ai` 默认支持 **Cloudflare Workers AI**（零配置、免 API Key、免费额度内每天包含 10,000 Neurons），同时也兼容自定义 OpenAI 格式接口。

## 模式一：Cloudflare Workers AI（默认推荐）

- 在 `wrangler.jsonc` 中通过 `"ai": { "binding": "AI" }` 绑定即可直接使用，无需填写任何密钥或第三方端点。
- 内置推荐模型包括 `@cf/meta/llama-3.3-70b-instruct-fp8-fast`、`@cf/qwen/qwen2.5-72b-instruct`、`@cf/mistralai/mistral-small-3.1-24b-instruct` 等，亦可手动输入任意 Workers AI Text Generation 模型 ID。

## 模式二：自定义 OpenAI 兼容接口

- 仅支持公网 HTTPS URL（通常以 `/v1` 结尾），服务端会拦截本机回环地址、私网 IP、保留地址、内嵌凭据或重定向以防 SSRF。
- API Key 通过 Web Crypto `AES-256-GCM` 与根目录密钥变量 `AI_ENCRYPTION_KEY` 加密后存入 D1 `settings` 表；接口只回传 `hasApiKey` 状态，从不回传明文或密文。

## 功能

1. **AI 一键生成摘要**：在文章编辑页每个语言版本的「摘要」下方点击「AI 生成摘要」，调用 `POST /api/ai/summarize` 根据当前标题和正文自动提炼一段简洁纯文本摘要填入输入框。
2. **AI 英文翻译与格式保护**：翻译接口 `POST /api/ai/translate` 在发送模型前会用 `protectMarkdown` 把围栏代码块、行内代码与链接/图片目标替换为不可变 `__BLOG_*__` 占位符，模型返回 JSON 校验完占位符数量与严格 Schema 后再还原并展示预览，绝不自动覆盖线上内容或篡改代码。
