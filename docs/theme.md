# 博客明暗主题

前台已内置完整的浅色/深色主题系统，并由后台「站点设置」中的 `enableThemeToggle` 开关（默认开启）动态控制：

- 当 `enableThemeToggle` 为 `true` 时，页头导航栏渲染 `ThemeSelect.astro`，访客可选择 **Light / Dark / System**；偏好保存在浏览器的 `localStorage`（键名 `kvxin-blog-theme`），不写入服务端数据库，支持多标签页同步和 Astro `ClientRouter` 无闪烁切换。
- 当 `enableThemeToggle` 为 `false` 时，前台自动隐藏选择器并在绘制前固定为浅色模式（`data-theme="light"`）。

所有色彩（包括正文、卡片、`Highlight.js` 代码块背景与表格）均基于 `apps/web/src/styles/global.css` 的 CSS 自定义变量。
