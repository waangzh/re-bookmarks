# ReMarks 设计规范

ReMarks 共用 Popup、浏览器侧栏和 Options 三种页面入口。设计优先让用户识别当前任务、下一步和操作后果，布局、分组与明确的动词文案承担引导。浏览器入口和数据边界见[架构](architecture.md)。

## 视觉与布局

- 使用 [redesign.css](src/styles/redesign.css) 的 `--remarks-*` 语义令牌。全局色彩令牌与暗色覆盖放在 `:root`，供挂载到 `body` 的 Dialog、菜单和通知浮层继承。改色时检查浅色和深色中的文本、边界、悬停与焦点对比。
- 页面画布、内容卡片、弱底纹和浮层各有表面语义。列表可用一层容器和行间分隔线组织。嵌套组优先用分隔、留白或底纹表达，避免叠加边框、装饰色线和普通卡片阴影。子控件圆角随外层与内边距收敛，复用面板、控件和内层令牌。
- 蓝色用于主操作与强调，绿色用于成功，琥珀色用于待处理或提醒，红色用于错误和破坏性操作。状态和选中范围同时通过文本、图标或控件反馈表达。
- 使用系统字体和中文回退。统计数值需要稳定对齐时使用 `tabular-nums`。长标题、URL、路径与按钮文案按上下文换行或截断，关键操作和风险信息须可读。
- 以 360px Popup 为紧凑布局检查点，侧栏适配实际宽度，Options 在较宽视口约束正文。固定底栏留足滚动余量，确保最后一项可操作。具体间距、尺寸和断点以 [redesign.css](src/styles/redesign.css)、[globals.css](src/styles/globals.css) 与[审核页样式](src/styles/preview-review.css)为准。

## 交互与文案

- 按钮、开关和可点击行应能区分静止、悬停、键盘焦点、按压和禁用或进行中。悬停反馈与底色须可辨。焦点环在窄容器和滚动裁切下仍须可见，键盘可完成同一操作。
- 复用同一任务的图标语义，首页和任务中心共用 `getHomeTaskVisual`。图标使用 `lucide-react`，装饰性图标隐藏于辅助技术，纯图标按钮提供可读名称。
- 动画用于反馈状态或辅助跟踪，遵循 `prefers-reduced-motion`。级联菜单保留鼠标跨列时的容错，通知计时在悬停或聚焦时暂停，离开页面后避免重播已展示的旧通知。
- 文案写用户能做什么、涉及多少项及结果。`PageHeading` 副标题只在数量或状态影响操作时显示，界面文案避免用中点拼接。首页「下一步建议」保留一行说明，含无待办状态。扩展页面的返回关系沿用 `PageHeading` 和 `/home`。
- 数据发送授权、权限范围、破坏性后果和失败原因保留在决策处。批次部分成功时分别展示结果，确认文案体现本次实际影响和范围。

## 组件复用

沿用现有 React 组件和 Tailwind/CSS 样式，新增组件用 function component 和 hooks，保留现有 UI 框架。子页标题用 [PageHeading](src/app/components/PageHeading.tsx)，顶部反馈用 [TopNotice](src/app/components/TopNotice.tsx)，确认用 [PreviewDialog](src/app/components/PreviewDialog.tsx)，目录选择和编辑用 [FolderCascadeSelect](src/app/components/FolderCascadeSelect.tsx) 或 [FolderPathSelect](src/app/components/FolderPathSelect.tsx)。保留对话框可访问描述、焦点锁定、Escape 和关闭后的焦点恢复，目录下拉打开时优先由 Escape 收起下拉，保存期间防止意外关闭。

[ReviewWorkbench](src/app/components/ReviewWorkbench.tsx) 的下一项操作要展开并聚焦对应条目，底部确认提示应反映真实批准范围。验证入口与要求集中在 [AGENTS.md](AGENTS.md#验证规则)。
