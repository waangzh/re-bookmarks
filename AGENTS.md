# AGENTS.md

## 按任务查阅

| 改动 | 先查阅 |
| --- | --- |
| 模块归属、跨页面状态、入口或浏览器构建 | [架构](architecture.md) |
| 页面、视觉样式与交互 | [设计规范](DESIGN.md) |
| 整理、推荐、书签写入、AI、权限与后台任务 | [扩展安全边界](architecture.md#扩展安全边界) |

## 开发与授权

- 用 `pnpm install` 安装依赖，版本以 `package.json` 的 `packageManager` 为准。`pnpm-lock.yaml` 只用 pnpm 更新。
- `npm run dev` 监听构建，`npm run preview` 预览页面。扩展权限与后台行为通过加载对应扩展产物验证。图标源变更后运行 `node scripts/generate-icons.mjs`。
- 修改前运行 `git status --short`，保留已有改动与文件编码。新文档用 UTF-8。避免改动 `node_modules/`、`dist/`、`dist-firefox/`、`vendor/` 等生成目录。
- 对真实书签执行删除、清空存储或批量改写，以及大规模重构前，须有用户明确授权。新增生产依赖、替换包管理器、增加敏感扩展权限、变更 AI Provider 协议、默认模型、默认 endpoint 或 API Key 存储方式也须先取得明确授权。
- 提交、推送和发布分别需要明确授权。直接提交到默认分支（当前为 `master`）也需要明确授权。提交信息遵循 Conventional Commits。不提交 `.env*`、日志或真实凭据。
- 本地 mini-trellis 只记录会影响后续开发、且难以从代码或项目文档还原的确认决定、发现或交接。

## 验证规则

修复 Bug 时先复现或明确可验证的失败条件，修复后用同一场景复验。新增功能从受影响的实际入口验证成功、失败与降级。审查沿调用链检查各入口、边界和回归风险，发现注明文件行号、触发条件与用户影响。

| 改动 | 最小验证 |
| --- | --- |
| 仅文档 | 核对内容、链接和改动范围。受 Git 忽略的文档直接检查文件内容。 |
| 代码 | 默认运行 `npm run build`。涉及 TypeScript 时另跑 `npx --no-install tsc --noEmit`。选择与改动直接相关的回归。 |
| 跨浏览器共享服务、权限、清单、后台、入口 HTML 或构建脚本 | 用 `npm run build:all` 检查双目标及产物 manifest 的引用路径、版本、后台字段和侧栏配置。 |
| UI 布局 | 检查 360px Popup、浏览器侧栏和 Options，覆盖相关的长文案、空态、错误态和进行中状态。改动侧栏能力时分别在 Chromium 和 Firefox 验证。 |
| 权限、历史记录或 manifest | 按[扩展安全边界](architecture.md#扩展安全边界)验证授权手势、拒绝和撤销后的降级，以及相关数据边界。 |
| 发布 | 按 [Firefox 手册](docs/firefox-release.md)和[发布工作流](.github/workflows/release.yml)做双目标构建、Firefox lint、签名与产物核对。 |

回归用 `node --test` 按文件运行，例如 `node --test tests/ai-protocols.test.mjs`。`scripts/` 也包含独立回归，例如 `node --test scripts/test-ai-output-budgets.cjs`。发布工作流由版本标签触发。交付前检查最终差异，分开报告类型检查、构建、模拟验证和真实浏览器或服务的结果，并列出未验证项。
