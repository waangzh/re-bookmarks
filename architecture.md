# ReMarks 架构

ReMarks 是面向 Chrome、Edge 和 Firefox 的 Manifest V3 扩展。它在浏览器内读取书签、生成整理建议，并在用户确认后写入浏览器书签树。整个扩展随浏览器安装，ReMarks 自身无需部署服务端。AI 请求从扩展直接发往用户配置的 Provider，网页元数据读取和链接检测则直接访问对应网站。

## 运行边界

```mermaid
flowchart LR
    User["用户"] -->|操作| UI
    subgraph Extension["ReMarks 扩展"]
        UI["扩展页面<br/>Sidebar / Options / Popup"]
        BG["后台<br/>事件监听和任务分发"]
        Services["共享服务模块<br/>在调用方所在上下文运行"]
        UI -->|调用| Services
        UI -->|runtime 消息| BG
        BG -->|调用| Services
    end
    Bookmarks["浏览器书签树"] -->|创建和删除事件| BG
    Services -->|读写| Bookmarks
    Services -->|持久化和读取| Storage["扩展本地存储"]
    Services -->|模型和推理请求| AI["用户配置的 AI Provider"]
    Services -->|元数据和链接检测请求| Sites["书签对应的网站"]
```

- Popup、Sidebar 和 Options 是三个独立的 HTML 构建入口，共用 React 应用和 `HashRouter`。Chromium 与 Firefox 的工具栏按钮默认打开 Popup，用户可在设置中切换为 Sidebar。Chromium 通过 `sidePanel.setPanelBehavior` 与 `action.setPopup` 原生切换入口，Firefox 通过 `action.setPopup` 并在点击事件内直接打开侧栏以保留用户手势；重启或重载时由 `onStartup` / `onInstalled` 恢复，不支持侧栏或打开失败时恢复 Popup。见 [入口设置](src/app/services/actionEntry.ts)。侧栏保留独立的原生入口，Chromium 也支持从 Popup 打开侧栏。页面和后台各有自己的运行上下文，同一个服务模块可以被不同上下文分别加载。入口见 [App.tsx](src/app/App.tsx)、[Vite 配置](vite.config.ts)、[Chromium 清单](manifest.json)、[Firefox 清单](manifests/firefox.json) 和 [后台入口](src/background/index.ts)。
- 两种目标使用同一份后台源码。后台在模块顶层注册书签事件和 `runtime.onMessage`，生成或清理待处理推荐、维护 badge、处理 Chromium 侧栏，并将预览和链接检测消息交给对应服务。浏览器可以停止空闲后台，任务状态从持久化记录读取。见 [后台入口](src/background/index.ts)和[预览任务](src/app/services/previewTask.ts)。
- 浏览器书签树是书签位置、标题和 URL 的事实来源。`chrome.storage.local` 存储设置、保护规则、预览任务、推荐、报告、备份和印象索引。Zustand 聚合页面共享数据，每个页面有独立实例。输入、选中、展开等临时状态可留在组件。跨页面同步重新读取持久化状态，必要时通过 `chrome.storage.onChanged` 触发。见 [storage.ts](src/app/services/storage.ts)、[useAppStore.ts](src/app/store/useAppStore.ts)、[Preview.tsx](src/app/components/Preview.tsx) 和 [Recommendations.tsx](src/app/components/Recommendations.tsx)。

## 模块职责与依赖方向

页面组件调用 `useAppStore` 或直接调用对应的服务。Store 通过服务加载和保存数据。后台与页面平级，通过消息协作，并直接调用共享服务。服务间可以按业务需要组合，例如 `recommendations` 调用 `organizer` 执行已批准的移动，`organizer` 再调用 `bookmarks` 和 `storage`。共享业务类型集中在 [`types.ts`](src/app/types.ts)。新增业务逻辑时保持服务独立于 React、路由和 Zustand，后台入口只负责事件接入和消息分发。

| 模块 | 负责什么 |
| --- | --- |
| `src/app/components/`、`src/app/hooks/` | 页面交互、表单、确认和结果展示。整理审核、推荐处理和书签管理分别从 `Preview`、`Recommendations`、`ManageBookmarks` 进入。 |
| `src/app/store/` | 聚合设置、书签、推荐和报告，提供页面级加载和刷新入口。见 [useAppStore.ts](src/app/store/useAppStore.ts)。 |
| `organizer`、`previewReview`、`recommendations` | 生成整理计划、计算审核决策、维护待处理推荐，执行已批准的移动并生成报告。见 [organizer.ts](src/app/services/organizer.ts)、[previewReview.ts](src/app/services/previewReview.ts)、[recommendations.ts](src/app/services/recommendations.ts)。 |
| `bookmarks`、`storage`、`backups`、`importBookmarks` | 封装浏览器书签和本地存储操作，提供备份恢复及导入流程。见 [bookmarks.ts](src/app/services/bookmarks.ts)、[storage.ts](src/app/services/storage.ts)、[backups.ts](src/app/services/backups.ts)、[importBookmarks.ts](src/app/services/importBookmarks.ts)。 |
| `rules`、`fixedRules`、`habits`、`whitelist`、`previewSafety`、`preferenceSafety` | 准备 AI 输入、归一化分类路径、维护固定规则和习惯画像，并在生成与执行阶段检查保护范围、明确偏好和计划变化。 |
| `aiProvider`、`pageMetadata`、`hostPermissions`、`history` | 处理 AI 协议、网页元数据读取、网站授权和本地常访问统计。见 [aiProvider.ts](src/app/services/aiProvider.ts)、[hostPermissions.ts](src/app/services/hostPermissions.ts)、[history.ts](src/app/services/history.ts)。 |
| `previewTask`、`bookmarkTasks` | 定义预览和链接扫描消息，管理任务执行、进度和持久化结果。`bookmarkTasks` 也提供重复书签检测。见 [previewTask.ts](src/app/services/previewTask.ts)、[bookmarkTasks.ts](src/app/services/bookmarkTasks.ts)。 |
| `impressionSearch`、`aiImpressionSearch`、`impressionBackfill`、`semanticIndex` | 本地印象搜索、AI 辅助深度搜索和用途补全，以及印象索引的读写。见 [impressionSearch.ts](src/app/services/impressionSearch.ts)、[semanticIndex.ts](src/app/services/semanticIndex.ts)。 |

## 关键流程

### 生成预览与执行整理

1. `Preview` 调用 `startPreviewTask`，记录任务 ID 和选中的书签 ID，并优先通过 `runtime` 将生成任务交给后台。后台复核任务身份和原始选择范围。页面通过持久化状态读取进度与结果。见 [Preview.tsx](src/app/components/Preview.tsx) 和 [previewTask.ts](src/app/services/previewTask.ts)。
2. `generateMovePlanPreviewForBookmarks` 读取书签、设置和规则，过滤受保护对象，按模式准备输入并调用 AI。服务校验分类结果和输入 ID、规范化目录，并将缺失或无效结果降级为可审核的计划。见 [organizer.ts](src/app/services/organizer.ts)、[aiProvider.ts](src/app/services/aiProvider.ts) 和 [rules.ts](src/app/services/rules.ts)。
3. 用户确认后，`executeMovePlans` 先保存执行前备份，再逐项复核最新书签位置、保护和偏好约束。每项记录执行结果，失败项进入报告，其余项继续处理。`undoLastOrganize` 使用备份中的执行记录和当前书签位置判断可撤销的移动。见 [organizer.ts](src/app/services/organizer.ts)。

### 新书签推荐与管理工具

批量整理和新书签推荐共用内置分类规则及 JSON 输出要求。「分类偏好」提供归类、命名和粒度提示，随书签输入作为用户消息发送，输出仍须经运行时解析和校验。旧版自定义提示只保留在本地，供用户从「高级：整体分类提示」查看原文并手动迁移规则。 [分类请求](src/app/services/aiProvider.ts) · [分类偏好](src/app/components/HabitPresets.tsx)

- 新增书签时，后台调用 `createPendingRecommendation`，将结果留在推荐队列。接受推荐时，`acceptRecommendations` 将批准项转换成移动计划并复用 `executeMovePlans`。见 [后台入口](src/background/index.ts) 和 [recommendations.ts](src/app/services/recommendations.ts)。
- 链接检测由用户启动，经 `bookmarkTasks` 发送后台消息并保存扫描报告。网络检测结果供用户判断，删除由页面另行确认。重复项和失效项的批量删除有各自的备份入口，单项管理操作沿用 `ManageBookmarks` 的现有编排。见 [bookmarkTasks.ts](src/app/services/bookmarkTasks.ts) 和 [ManageBookmarks.tsx](src/app/components/ManageBookmarks.tsx)。

## 扩展安全边界

- **书签写入与审核**。AI 整理和推荐必须先展示方案、取得确认，再走 `executeMovePlans`。新增批量写入须先展示范围、取得确认、等待可用备份保存成功。逐项复核源书签、目标和白名单，记录部分失败。目录审批和书签审批分别计数，人工改目标后重新审核。恢复先创建保护点，按现有例外处理受保护对象及 ID 重映射。普通单删有确认，手动移动由用户显式触发，两者目前未统一接入批量备份流程。 [整理](src/app/services/organizer.ts) · [审核](src/app/services/previewReview.ts) · [恢复](src/app/services/backups.ts)
- **AI 建议与检测结果**。AI 结果按当前输入 ID 和字段校验，保留 `id`、`decision`、`categoryPath`（兼容 `category`）、`confidence` 和 `reason` 语义。无凭据、无权限、无效响应和低依据项保留失败或待审核状态。目录路径复用 `normalizeFolderPath` / `normalizeCategoryPath`，尊重分类数量与层级限制。链接检测结果供复核，访问受限和短期失败不等于确定失效。 [Provider](src/app/services/aiProvider.ts) · [链接检测](src/app/services/bookmarkTasks.ts)
- **隐私与权限**。AI 准备 URL 时复用 `sanitizeUrl`，合法地址默认去掉 query 和 hash。网站元数据和链接检测直接访问目标网址。API Key 经 `storage.ts` 保存到本地扩展设置，禁止进入报告、备份、导出或日志。`history` 保持可选，仅在开启常访问时申请，拒绝和撤销后降级，历史限本地使用。Firefox 网站授权在用户手势内发起。异常 URL 返回原文与 AI 原始响应调试日志仍属已知缺口。 [URL 处理](src/app/services/rules.ts) · [设置](src/app/components/Options.tsx) · [网站权限](src/app/services/hostPermissions.ts) · [隐私说明](docs/privacy-policy.md)
- **后台任务与跨页面状态**。消息参数须在运行时校验，写回检查任务 ID 和保护指纹。恢复只使用 `selectedBookmarkIds` 的原范围，缺失时显式失败。页面内 Store、Promise 队列和 `AbortController` 限各自运行上下文，跨页面通过持久化和消息协作。长任务明确取消、超时、后台中断和迟到结果的语义。 [任务服务](src/app/services/previewTask.ts) · [本地存储](src/app/services/storage.ts)

## 构建目标与平台差异

| 目标 | 源清单 | 后台与侧栏 | 网站权限 | 构建产物 |
| --- | --- | --- | --- | --- |
| Chrome / Edge | [manifest.json](manifest.json) | `background.service_worker`、`side_panel` | `host_permissions` 声明 `<all_urls>` | `npm run build` → `dist/` |
| Firefox | [manifests/firefox.json](manifests/firefox.json) | `background.scripts`、`sidebar_action` | `optional_host_permissions` 声明 `<all_urls>`，由用户手势触发授权 | `npm run build:firefox` → `dist-firefox/` |

Vite 通过 `__REMARKS_BROWSER_TARGET__` 选择目标。构建后由 `copy-manifest.cjs` 写入产物清单、改写入口路径并复制图标。新增浏览器能力时，在源码清单和相应适配入口修改，并用 `npm run build:all` 核对两个产物。权限拒绝和侧栏行为还需在对应浏览器中验证。见 [vite.config.ts](vite.config.ts)、[copy-manifest.cjs](scripts/copy-manifest.cjs) 和 [Chrome 权限声明指南](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions)。

## 如何扩展

| 改动目标 | 从哪里开始 |
| --- | --- |
| 新增页面或工具 | 在 `components/` 编写交互，在 `App.tsx` 注册共享路由。复用已有服务，按需通过 Store 聚合数据，并检查 Popup、Sidebar 和 Options 的可用性。 |
| 新增整理规则或批量写入 | 将规则放在对应的服务中，审核状态留在页面，批量整理复用 `executeMovePlans`。新增写入能力应同时覆盖确认、备份、保护变化、部分失败和结果展示。 |
| 扩展 AI Provider | 从 `aiProvider.ts` 的 profile、协议适配和解析入口入手，并核对 `Options` 与 `Onboarding` 共用的 `AIProtocolFields`。复用现有授权、脱敏、响应校验和连接状态失效逻辑。默认模型、默认地址或协议变更需先确认。 |
| 新增后台任务 | 在 `services/` 定义消息、参数校验、任务状态和持久化策略，按需在 `types.ts` 定义共享类型。由 `background/index.ts` 注册分发，页面调用服务并读取结果。 |
| 新增依赖权限的浏览器能力 | 先核对两份 manifest 和目标浏览器 API，按需申请所需权限并处理拒绝或撤销。Firefox 网站权限请求复用 `hostPermissions.ts` 的用户手势入口。 |

## 参考

- 文档结构参考 matklad 的架构写作指南和 C4 的分层视图，覆盖系统边界、模块地图和跨模块约束。[ARCHITECTURE.md 写作指南](https://matklad.github.io/2021/02/06/ARCHITECTURE.md.html) · [C4 图的层级](https://c4model.com/diagrams.html)
- 项目内的操作约定与验证要求见 [AGENTS.md](AGENTS.md)。
