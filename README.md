<div align="center">

# ReMarks

**适用于 Chrome、Edge 与 Firefox 的 AI 辅助书签整理扩展**

点击工具栏图标即可收藏当前网页、处理刚收藏书签的归档建议，或按网页用途搜索书签；也可在设置中将主入口切换为浏览器侧边栏。批量整理经侧栏分阶段审核后，先创建本地备份，再移动书签。

[![Release](https://img.shields.io/github/v/release/waangzh/re-bookmarks?color=2563eb)](https://github.com/waangzh/re-bookmarks/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)](manifest.json)
[![Chrome / Edge / Firefox](https://img.shields.io/badge/Chrome%20%7C%20Edge%20%7C%20Firefox-supported-0ea5e9)](#installation)
[![License: MIT](https://img.shields.io/badge/License-MIT-16a34a)](LICENSE)

[操作演示](#demo) · [安装](#installation) · [核心能力](#core-features) · [印象搜索](#功能印象搜索) · [偏好学习](#记住我的分类习惯) · [使用流程](#usage) · [隐私与权限](#privacy) · [本地开发](#development)

<img src="pic/readme-brand.png" alt="ReMarks：AI 辅助整理浏览器书签" width="650">

</div>

## 为什么是 ReMarks

书签越多，整理成本越高；直接把批量移动交给 AI，又很难放心。

ReMarks 在两者之间提供了一条可控路径：读取浏览器书签树，结合本地规则、已经学到的分类偏好与 OpenAI-compatible AI 服务生成建议；你可以先确认分类框架，再检查代表条目、异常变更、模型信号和分类原因，手动调整预览结果，确认后才会真正移动书签。每次明确修正也会成为后续分类的参考，不需要手动维护 Prompt。

| 可控整理 | 安全回退 | 隐私最小化 |
| --- | --- | --- |
| AI 只生成建议，不会静默批量移动 | 整理、推荐移动、导入和批量删除前自动备份 | URL 默认移除 query/hash 后再发给 AI |
| 预览可拖动调整；忽略建议不会记录偏好 | 支持撤销或重新应用最近一次整理 | 浏览历史仅本地统计，且权限默认不开启 |
| 删除、恢复等敏感操作需要再次确认 | 最多保留 5 份近期备份并支持安全恢复 | API Key 仅保存在 `chrome.storage.local` |


<a id="demo"></a>

## 🎬 操作演示

https://github.com/user-attachments/assets/6faf6945-2fd6-4d1b-834b-485e2d67c58c

## 🖼️ 界面预览

| 工具栏弹窗与快捷归档 | 侧栏首页与待办 |
| --- | --- |
| <img src="pic/readme-popup.png" alt="工具栏弹窗显示刚收藏的书签、建议归档目录、归档按钮和搜索入口" width="300"> | <img src="pic/nn1.png" alt="侧栏首页显示待归档书签、重复链接任务和常用操作" width="300"> |

| 更多工具页 | 选择书签与本次模型 |
| --- | --- |
| <img src="pic/nn3.png" alt="更多工具页集中展示整理报告、书签备份、导入书签、分类偏好、常访问书签与设置入口" width="300"> | <img src="pic/readme-models.png" alt="选择书签页可全选或按文件夹勾选，选择快速整理或深度整理，并展开本次整理模型" width="300"> |

| 管理书签与白名单 | 备份与安全恢复 |
| --- | --- |
| <img src="pic/readme-whitelist.png" alt="管理页通过白名单和盾牌标记保护书签文件夹" width="300"> | <img src="pic/readme-backups.png" alt="备份页展示手动备份、近期记录、恢复入口和文件夹详情" width="300"> |

<details>
<summary>查看更多：整理报告、分类偏好与日常维护</summary>

| 整理报告 | 分类偏好管理 |
| --- | --- |
| <img src="pic/readme-report.png" alt="历史整理报告展示 token 用量、执行记录和目标文件夹" width="300"> | <img src="pic/readme-preferences.png" alt="分类偏好页展示行为反馈、分类修正、域名归档偏好与减少推荐的目录" width="300"> |

| 常访问书签 | 失效链接检测 |
| --- | --- |
| <img src="pic/readme-frequent.png" alt="常访问书签列表显示访问次数、最近访问时间与所在目录" width="300"> | <img src="pic/readme-link-check.png" alt="失效链接检测结果页示意图" width="300"> |

</details>

<a id="core-features"></a>

## ✨ 核心能力

### 首次引导与可修正小样本

首次打开时在本地统计书签结构；连接 AI 后可抽取最多 20 条样本试分类并当场修正，不配置 API Key 也可直接使用本地搜索与重复检查。

### 工具栏弹窗与侧边栏

- 点击工具栏图标即可收藏当前网页、一键采纳或修改刚收藏书签的归档建议；无待归档建议时自动展示首要待办。
- 支持从弹窗打开侧边栏，或在设置页将工具栏主入口切换为直接打开侧边栏，集中查看任务中心、常访问/最近收藏与更多工具（明暗主题跟随系统）。

### AI 辅助整理

按文件夹勾选整理范围，选择「快速整理」或「深度整理」，并可限制分类数量与目录层级。内置主流模型预设并兼容自定义端点，详见 [AI Provider](#ai-provider)。

### 记住我的分类习惯

修改目标目录、手动移动或选择“不推荐这个分类”时自动记录分类偏好，供后续生成建议参考（仅跳过建议不会记录负反馈）。可在“分类偏好”页随时查看、增删或导入导出。

### 预览、确认与报告

- 先确认新增一级目录，再逐条、批量或拖拽调整书签去向；低依据项默认保留原位，最终确认前不改动任何书签。
- 审核页与报告页均可展开「AI 调用明细」；执行前自动备份，保留最近 5 次报告，最新一次整理支持一键撤销与重新应用。

### 书签白名单保护

支持按单条书签或文件夹加锁保护（自动覆盖子项），受保护内容会跳过智能整理、归档推荐、清理删除与链接检测，不影响正常搜索与完整备份。

### 日常书签维护

- 聚合待归档建议、重复链接与失效链接检测任务，支持独立忽略、批量清理（删除前自动备份）以及常规增删改与拖拽管理。
- 开启可选的「常访问书签」后，仅在本地匹配最近 90 天的浏览记录并按访问频次与时间排序。

### 功能印象搜索

除标题、网址和目录外，ReMarks 会为书签建立“功能印象索引”。输入「看视频的网站」或「图片压缩」等用途描述即可在本地直接检索（支持 `Ctrl / ⌘ K` 聚焦）；本地未命中时可按 `Alt + Enter` 调用 AI 联想意图并精排候选，也可在管理页分批补全索引。

<img src="pic/search.png" alt="在弹窗输入「看视频的网站」，找到哔哩哔哩和 YouTube 两个示例书签" width="360">

### 导入与备份

- 支持预览并导入浏览器 HTML 书签文件，自动跳过重复与无效项并保留原目录层级。
- 整理、导入、恢复与批量清理前自动创建保护点；支持手动备份与最近 5 份记录按目录核对，安全恢复不会删除备份后新增的书签。

<a id="installation"></a>

## 🚀 安装与体验

### 从 Release 安装

> README 以 `master` 当前源码为准。Release 压缩包内的入口和功能以对应版本的发布说明为准。

#### Chrome / Edge

1. 前往 [最新 Release](https://github.com/waangzh/re-bookmarks/releases/latest) 下载 `re-bookmarks-v*.zip`。
2. 解压压缩包。
3. 打开 `chrome://extensions` 或 `edge://extensions`。
4. 开启“开发者模式”，点击“加载已解压的扩展程序”。
5. 选择解压后包含 `manifest.json` 的文件夹。
6. 加载后可将工具栏中的 ReMarks 图标固定并点击，打开首次引导或弹窗即表示安装成功。

#### Firefox

1. 如果对应 Release 附带 Mozilla 已签名的 `re-bookmarks-firefox-v*.xpi`，在 Firefox 中打开该文件并确认安装。
2. Firefox 140.0 以下不支持此版本。
3. 未签名的 `dist-firefox/` 仅用于开发调试，可在 `about:debugging#/runtime/this-firefox` 临时加载。

签名 XPI 依赖 Mozilla AMO 凭据（`web-ext sign --channel unlisted`）；自动化校验与签名流程见 [发布工作流](.github/workflows/release.yml)，平台权限与构建差异见 [架构说明](architecture.md#构建目标与平台差异)。

### 从源码构建

环境要求：

- Node.js 22（与发布工作流一致）
- pnpm 10.25.0
- Chrome、Edge 或 Firefox 140+

```bash
git clone https://github.com/waangzh/re-bookmarks.git
cd re-bookmarks
pnpm install
npm run build:all
```

构建完成后，Chromium 可加载产物位于 `dist/`（含 `dist/manifest.json`），Firefox 开发调试产物位于 `dist-firefox/`（含 `dist-firefox/manifest.json`）。Firefox 正式版安装前仍需完成 Mozilla 签名，命令参考 [发布工作流](.github/workflows/release.yml)。

<a id="usage"></a>

## 📖 使用流程

安装后点击工具栏上的 ReMarks 图标完成首次引导。日常收藏和单条归档可在弹窗处理。需要批量整理时，可打开侧栏后按以下流程操作。

<img src="pic/usage_flow.png" alt="ReMarks 完整使用流程：首次使用扫描与试分类、准备整理、分阶段审核整理方案、执行与反馈四个阶段" width="100%">

1. **首次使用**：本地扫描书签 → 连接 AI → 生成最多 20 个代表样本，当场修正其中 5 条。没有 API Key 时可直接使用本地搜索与重复检查。

2. **准备整理**：保护需要保持原样的书签或文件夹，选择「快速整理」或「深度整理」，确认本次模型。本次选择不会覆盖设置页的默认模型。

3. **审核整理方案**：先确认新增一级目录，再逐条或批量处理待决定的建议，并检查实际移动清单。确认前不会改动任何书签。

4. **执行与恢复**：先完整备份，再逐条移动，单项失败不中断整批。之后可查看报告、搜索验证，或撤销、重新应用、从备份安全恢复。

<a id="privacy"></a>

## 🔐 隐私与权限

- 测试 Provider 后，需主动允许发送分类数据；AI 请求可能包含书签信息、目录、分类偏好或网页元数据，具体取决于使用的功能。URL 默认移除 query 和 hash，只有开启“发送完整 URL”后才发送完整网址。请使用你信任的 AI 服务。
- 设置、报告、备份和功能印象索引保存在本地。API Key 仅用于向所选服务商发送认证请求，不会写入整理报告、书签备份或导出文件；浏览历史不发送给 AI，常访问书签功能开启时才会请求可选的 `history` 权限。
- 扩展使用书签、存储、当前标签页和侧栏等权限。网站访问权限用于 AI 接口、网页元数据和失效链接检测：Chrome / Edge 安装时授予，Firefox 按需请求。

具体数据边界与安全约束见 [扩展安全边界](architecture.md#扩展安全边界)。

<a id="ai-provider"></a>

## ⚙️ AI Provider

在首次引导或设置页选择 Provider，填写 API Key 和模型并测试连接。支持 OpenAI、DeepSeek、智谱 GLM、Kimi、Gemini、MiniMax、通义千问、火山方舟 / 豆包，以及兼容 Chat Completions 或 Responses 的自定义服务。

自定义服务的 Base URL 填接口根地址（通常以 `/v1` 结尾），默认请求路径分别为 `/chat/completions` 或 `/responses`，也可自行调整。设置页支持检测可用模型并在本地缓存列表 24 小时（不含 API Key），也可直接手动填写模型名；切换模型后需重新测试连接并开启分类数据发送授权。

未配置 API Key 时，浏览、管理、导入、备份和本地搜索仍可使用；AI 分类、深度回忆和索引补全需要配置 AI 服务。

<a id="development"></a>

## 🛠️ 本地开发

```bash
# 监听 Chromium 开发构建
npm run dev

# 本地预览构建页面
npm run preview

# 生成 Chrome / Edge 可加载产物
npm run build

# 生成 Firefox 可加载产物
npm run build:firefox

# 同时构建两个目标
npm run build:all
```

监听构建只覆盖 Chromium。Firefox 调试需重新执行 `npm run build:firefox`，并在浏览器扩展管理页重新加载。

TypeScript 类型检查与构建分开执行。回归测试按文件运行，例如验证弹窗归档和常访问书签：

```bash
npx --no-install tsc --noEmit
node --test tests/popup-quick-card.test.mjs tests/history.test.mjs
```

模块职责与跨浏览器边界见 [架构说明](architecture.md)，样式与交互约定见 [设计规范](DESIGN.md)，界面变更需检查 360px 弹窗、侧边栏和设置页，其余验证要求见 [开发指南](AGENTS.md)。

### 技术栈

- Manifest V3
- React 18 + TypeScript
- Vite 6 + Tailwind CSS v4
- Zustand + React Router
- Radix UI + lucide-react
- 书签、存储、权限与可选历史记录 WebExtension API

### 项目结构

```text
src/
  app/
    components/    页面组件：整理、报告、推荐、备份、导入、书签管理等
    hooks/         跨页面复用的交互状态机，例如 AI 深度搜索
    services/      书签、AI、印象搜索、偏好学习、规则、整理、备份、历史和存储等业务逻辑
    store/         Zustand 全局状态
    types.ts       跨模块业务类型
    App.tsx        popup、side panel 与 options 共用路由
  background/      Chromium service worker 与 Firefox background scripts 共用逻辑
  popup/           工具栏弹窗主入口，支持当前网页快捷归档
  sidebar/         Chromium side panel 与 Firefox 原生侧栏入口
  options/         设置页入口
  styles/          Tailwind 入口与全局样式
scripts/           Manifest 后处理、图标生成、演示录制与专项测试脚本
tests/             按功能组织的回归测试
public/icons/      扩展图标
manifest.json      Chromium 开发态扩展清单
manifests/firefox.json  Firefox 开发态扩展清单
architecture.md    扩展架构、运行边界与安全约束
DESIGN.md          页面视觉与交互设计规范
AGENTS.md          开发约定与验证规则
```

## 📌 当前状态与限制

- AI 建议和失效链接检测可能有误，操作前请检查结果。
- 书签较多时建议按文件夹分批整理。撤销和重新应用仅适用于最近一次整理。
- 报告和备份保存在本地，卸载扩展或清空存储前请确认是否需要保留。


## 🤝 参与贡献

欢迎提交 [Issue](https://github.com/waangzh/re-bookmarks/issues) 或 [Pull Request](https://github.com/waangzh/re-bookmarks/pulls)。

提交代码前请：

1. 从 `master` 创建功能分支。
2. 保持修改范围聚焦，不提交 `dist/`、`.env*`、日志或真实 API Key。
3. 运行 `npm run build:all`。
4. 涉及书签移动、删除、权限或隐私边界时，在 PR 中说明手动验证场景。

## ❤ 感谢

感谢真诚、友善、团结、专业的 [LINUX DO](https://linux.do/latest) 社区。

## 📄 许可证

本项目采用 [MIT 许可证](LICENSE)。
