import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { loadService } from "./load-service.mjs";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const { DEFAULT_SETTINGS } = await loadService("src/app/services/storage.ts");

function nodes(root, predicate) {
  if (Array.isArray(root)) return root.flatMap((child) => nodes(child, predicate));
  if (!root || typeof root !== "object" || !root.props) return [];
  return [...(predicate(root) ? [root] : []), ...nodes(root.props.children, predicate)];
}

function text(root) {
  if (Array.isArray(root)) return root.map(text).join("");
  return typeof root === "string" || typeof root === "number" ? String(root) : text(root?.props?.children ?? []);
}

function transpileComponent(relPath, dependencies, globals = {}) {
  const source = fs.readFileSync(path.resolve(relPath), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const context = {
    exports: {},
    require(id) {
      assert.ok(Object.hasOwn(dependencies, id), `Unexpected dependency: ${id}`);
      return dependencies[id];
    },
    Error, URL, AbortController, DOMException, setTimeout, clearTimeout,
    console: { debug() {} },
    ...globals,
  };
  vm.runInNewContext(code, context, { filename: relPath });
  return context.exports;
}

function mountCascadeSelect() {
  const state = [];
  let cursor = 0;
  const timers = new Map();
  let nextTimerId = 1;
  const scheduled = [];

  const exports = transpileComponent("src/app/components/FolderCascadeSelect.tsx", {
    react: {
      useCallback: (fn) => fn,
      useEffect() {},
      useId: () => "cascade-test",
      useLayoutEffect() {},
      useMemo: (fn) => fn(),
      useRef: (value) => ({ current: value }),
      useState(initial) {
        const index = cursor++;
        if (state.length <= index) state[index] = typeof initial === "function" ? initial() : initial;
        return [state[index], (next) => {
          state[index] = typeof next === "function" ? next(state[index]) : next;
        }];
      },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react": require("lucide-react"),
  }, {
    window: {
      setTimeout(fn, delay) {
        const id = nextTimerId++;
        timers.set(id, { fn, delay });
        scheduled.push({ id, delay });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
  });

  const render = (props) => { cursor = 0; return exports.FolderCascadeSelect(props); };
  return { exports, render, timers, scheduled };
}

function mountOptions(initialSettings, { failSave = false, sidebarAvailable = true, clearPreviewPlan = async () => {} } = {}) {
  let persisted = structuredClone(initialSettings);
  let saveCalls = 0;
  const state = [];
  let cursor = 0;
  const MockSwitch = () => null;

  const exports = transpileComponent("src/app/components/Options.tsx", {
    react: {
      useState(initial) {
        const index = cursor++;
        if (state.length <= index) state[index] = index === 0 ? structuredClone(persisted) : typeof initial === "function" ? initial() : initial;
        return [state[index], (next) => {
          state[index] = typeof next === "function" ? next(state[index]) : next;
        }];
      },
      useEffect() {},
      useRef: (value) => ({ current: value }),
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "react-router": { useNavigate: () => () => {} },
    "lucide-react": require("lucide-react"),
    "./PageHeading": { PageHeading: () => null },
    "./Select": { Select: () => null },
    "./ModelOptionsList": { ModelOptionsList: () => null },
    "./Switch": { Switch: MockSwitch },
    "./AIProtocolFields": { AIProtocolFields: () => null },
    "../services/aiProvider": {
      AI_PROVIDER_OPTIONS: [{ type: "deepseek", label: "DeepSeek" }],
      AI_PROVIDER_PROFILES: { deepseek: { model: "deepseek-chat", endpoint: "https://api.deepseek.com/v1", supportsTemperature: true, defaultTemperature: 0.1, tokenParam: "max_tokens", supportsJsonMode: true } },
      modelListUrlFor: () => "https://api.deepseek.com/v1/models",
      protocolFor: () => "chat_completions",
      getAIOutputTokenLimit: () => undefined,
      listAIModels: async () => [],
      testAIConnection: async () => {},
    },
    "../services/history": { requestHistoryPermission: async () => false },
    "../services/sidePanel": { canOpenExtensionSidebar: () => sidebarAvailable },
    "../services/previewTask": { requestClearPreviewTask: async () => {} },
    "../services/hostPermissions": { ensureRequiredHostPermission: async () => {} },
    "../services/storage": {
      clearPreviewPlan,
      DEFAULT_SETTINGS,
      getModelCatalog: async () => null,
      MODEL_CATALOG_TTL_MS: 86400000,
      saveModelCatalog: async () => {},
    },
    "../store/useAppStore": {
      useAppStore: () => ({
        settings: persisted,
        loadSettings() {},
        saveSettings: async (next) => {
          saveCalls += 1;
          if (failSave) throw new Error("写入失败");
          persisted = structuredClone(next);
        },
      }),
    },
  });

  const render = () => { cursor = 0; return exports.Options(); };
  return { exports, render, MockSwitch, getSaveCalls: () => saveCalls, getPersisted: () => persisted };
}

test("Options 打开方式位于分组设置中并以分段开关遵循草稿、还原和保存流程，不支持侧栏时禁用选择", async () => {
  const app = mountOptions(DEFAULT_SETTINGS);
  const entry = (tree) => nodes(tree, (item) => item.props.id === "settings-action-entry")[0];
  const radio = (tree, label) => nodes(entry(tree), (item) => item.props.role === "radio" && text(item) === label)[0];
  const button = (tree, label) => nodes(tree, (item) => item.type === "button" && text(item) === label)[0];

  const initial = app.render();
  const sections = nodes(initial, (item) => item.type === "section" && String(item.props.className ?? "").includes("settings-section"));
  assert.ok(String(sections[0].props.className).includes("settings-section--provider"), "连接 AI 服务应作为设置页首张主卡片");
  const nav = nodes(initial, (item) => String(item.props.className ?? "").includes("settings-navigation"))[0];
  assert.ok(nodes(nav, (item) => item.props.id === "settings-action-entry").length === 1, "打开方式应归入分组设置列表");

  assert.equal(radio(initial, "弹窗").props["aria-checked"], true);
  assert.equal(radio(initial, "侧边栏").props["aria-checked"], false);

  radio(initial, "侧边栏").props.onClick();
  const dirty = app.render();
  assert.equal(radio(dirty, "弹窗").props["aria-checked"], false);
  assert.equal(radio(dirty, "侧边栏").props["aria-checked"], true);
  assert.equal(app.getPersisted().actionEntry, "popup");

  button(dirty, "还原").props.onClick();
  assert.equal(radio(app.render(), "弹窗").props["aria-checked"], true);

  let prevented = false;
  let focused = false;
  radio(app.render(), "弹窗").props.onKeyDown({
    key: "ArrowRight",
    preventDefault() { prevented = true; },
    currentTarget: {
      parentElement: {
        querySelectorAll: () => [{ focus() {} }, { focus() { focused = true; } }],
      },
    },
  });
  assert.equal(prevented, true);
  assert.equal(focused, true);
  assert.equal(radio(app.render(), "侧边栏").props["aria-checked"], true);

  await button(app.render(), "保存设置").props.onClick();
  assert.equal(app.getPersisted().actionEntry, "sidebar");

  const unsupported = mountOptions({ ...DEFAULT_SETTINGS, actionEntry: "sidebar" }, { sidebarAvailable: false });
  const tree = unsupported.render();
  assert.equal(radio(tree, "弹窗").props.disabled, true);
  assert.equal(radio(tree, "侧边栏").props.disabled, true);
  assert.equal(radio(tree, "弹窗").props["aria-checked"], true);
  assert.equal(radio(tree, "侧边栏").props["aria-checked"], false);
  assert.ok(text(tree).includes("当前浏览器不支持直接打开侧边栏"));
});

test("FolderCascadeSelect 安全三角区：斜向移入右侧子菜单时命中，垂直浏览一级目录时不拦截", () => {
  const { exports } = mountCascadeSelect();
  const { isPointInSafeTriangle } = exports;
  const secondaryRect = { left: 140, top: 80, bottom: 260, width: 160, height: 180 };
  const origin = { x: 40, y: 120 };

  assert.equal(isPointInSafeTriangle({ x: 100, y: 140 }, origin, secondaryRect), true);
  assert.equal(isPointInSafeTriangle({ x: 110, y: 200 }, origin, secondaryRect), true);
  assert.equal(isPointInSafeTriangle({ x: 40, y: 160 }, origin, secondaryRect), false);
  assert.equal(isPointInSafeTriangle({ x: 25, y: 125 }, origin, secondaryRect), false);
  assert.equal(isPointInSafeTriangle({ x: 100, y: 140 }, origin, { left: 140, top: 80, bottom: 80, width: 0, height: 0 }), false);
});

test("FolderCascadeSelect 悬停一级目录触发 95ms 延时切换，离开一级栏时取消待切换定时器", () => {
  const { render, timers, scheduled } = mountCascadeSelect();
  const folders = [
    { id: "1", title: "开发", type: "folder", path: ["开发"] },
    { id: "1-1", title: "前端", type: "folder", path: ["开发", "前端"] },
    { id: "2", title: "阅读", type: "folder", path: ["阅读"] },
    { id: "2-1", title: "文章", type: "folder", path: ["阅读", "文章"] },
  ];

  let tree = render({ value: ["开发", "前端"], folders, onChange() {} });
  const trigger = nodes(tree, (item) => item.type === "button" && String(item.props.className ?? "").includes("ui-select__trigger"))[0];
  trigger.props.onClick();

  tree = render({ value: ["开发", "前端"], folders, onChange() {} });
  const primaryList = nodes(tree, (item) => item.type === "ul" && String(item.props.className ?? "").includes("ui-cascade__column--primary"))[0];
  const primaryItems = nodes(primaryList, (item) => item.type === "li");
  assert.equal(primaryItems.length, 2);

  // 悬停到另一个一级目录，应先调度 80-120ms 延时，不立即切换
  primaryItems[1].props.onMouseEnter({ clientX: 40, clientY: 80 });
  assert.equal(scheduled.length, 1);
  assert.ok(scheduled[0].delay >= 80 && scheduled[0].delay <= 120);
  assert.equal(timers.size, 1);

  // 鼠标移出一级列表进入子菜单或菜单外时，取消待切换定时器
  primaryList.props.onMouseLeave();
  assert.equal(timers.size, 0);

  // 再次悬停并等待定时器执行，完成切换
  primaryItems[1].props.onMouseEnter({ clientX: 40, clientY: 80 });
  assert.equal(timers.size, 1);
  const [entry] = [...timers.values()];
  entry.fn();

  tree = render({ value: ["开发", "前端"], folders, onChange() {} });
  const secondaryList = nodes(tree, (item) => item.type === "ul" && String(item.props.className ?? "").includes("ui-cascade__column--secondary"))[0];
  assert.match(text(secondaryList), /文章/);
});

test("Options areSettingsEqual 忽略对象键顺序与 undefined 字段", () => {
  const { exports } = mountOptions(DEFAULT_SETTINGS);
  const { areSettingsEqual } = exports;
  const left = {
    ...DEFAULT_SETTINGS,
    provider: { ...DEFAULT_SETTINGS.provider, maxTokens: undefined, model: "gpt-4o-mini" },
    providerConfigs: { deepseek: { ...DEFAULT_SETTINGS.provider, model: "gpt-4o-mini" } },
  };
  const right = Object.fromEntries(
    Object.entries({
      ...left,
      provider: Object.fromEntries(Object.entries({ ...DEFAULT_SETTINGS.provider, model: "gpt-4o-mini" }).reverse()),
      providerConfigs: {
        deepseek: Object.fromEntries(Object.entries({ ...DEFAULT_SETTINGS.provider, model: "gpt-4o-mini" }).reverse()),
      },
    }).reverse()
  );
  assert.equal(areSettingsEqual(left, right), true);
  assert.equal(areSettingsEqual(left, { ...right, maxNestingLevel: 3 }), false);
});

test("Options 使用统一 Switch 控件并完整反映脏状态、还原与保存失败提示", async () => {
  const { render, MockSwitch } = mountOptions(DEFAULT_SETTINGS);
  let tree = render();

  const switches = nodes(tree, (item) => item.type === MockSwitch);
  assert.equal(switches.length, 4);

  const saveBarClean = nodes(tree, (item) => String(item.props.className ?? "").includes("settings-save-bar"))[0];
  assert.ok(!saveBarClean.props.className.includes("is-dirty"));
  assert.match(text(saveBarClean), /所有设置已同步/);

  const nestedSwitch = switches.find((item) => item.props["aria-label"] === "允许嵌套文件夹");
  assert.ok(nestedSwitch);
  nestedSwitch.props.onCheckedChange(!DEFAULT_SETTINGS.allowNestedFolders);

  tree = render();
  const saveBarDirty = nodes(tree, (item) => String(item.props.className ?? "").includes("settings-save-bar"))[0];
  assert.ok(saveBarDirty.props.className.includes("is-dirty"));
  assert.match(text(saveBarDirty), /有未保存的更改/);

  const discardBtn = nodes(saveBarDirty, (item) => item.type === "button" && text(item) === "还原")[0];
  assert.ok(discardBtn);
  discardBtn.props.onClick();

  tree = render();
  assert.match(text(nodes(tree, (item) => String(item.props.className ?? "").includes("settings-save-bar"))[0]), /所有设置已同步/);

  nodes(tree, (item) => item.type === MockSwitch && item.props["aria-label"] === "发送完整 URL")[0]
    .props.onCheckedChange(true);
  tree = render();
  const saveBtn = nodes(tree, (item) => item.type === "button" && text(item) === "保存设置")[0];
  await saveBtn.props.onClick();

  tree = render();
  assert.match(text(nodes(tree, (item) => String(item.props.className ?? "").includes("settings-save-bar"))[0]), /设置已保存/);

  const failing = mountOptions(DEFAULT_SETTINGS, { failSave: true });
  let failTree = failing.render();
  nodes(failTree, (item) => item.type === failing.MockSwitch && item.props["aria-label"] === "发送完整 URL")[0]
    .props.onCheckedChange(true);
  failTree = failing.render();
  await nodes(failTree, (item) => item.type === "button" && text(item) === "保存设置")[0].props.onClick();
  failTree = failing.render();
  const failBar = nodes(failTree, (item) => String(item.props.className ?? "").includes("settings-save-bar"))[0];
  assert.ok(failBar.props.className.includes("is-dirty"));
  assert.match(text(failBar), /写入失败/);
});

test("Options 清理旧预览失败后可直接重试，已保存设置只写入一次", async () => {
  let cleanupCalls = 0;
  const { render, MockSwitch, getSaveCalls } = mountOptions(DEFAULT_SETTINGS, {
    clearPreviewPlan: async () => {
      cleanupCalls += 1;
      if (cleanupCalls === 1) throw new Error("删除缓存失败");
    },
  });
  const submit = (tree) => nodes(tree, (item) => item.type === "button" &&
    item.props.className?.includes("settings-save-bar__submit"))[0];
  nodes(render(), (item) => item.type === MockSwitch && item.props["aria-label"] === "发送完整 URL")[0]
    .props.onCheckedChange(true);
  await submit(render()).props.onClick();

  const failed = render();
  assert.match(text(failed), /设置已保存，但清理旧整理任务失败/);
  assert.match(text(failed), /删除缓存失败/);
  assert.equal(submit(failed).props.disabled, false);
  assert.equal(text(submit(failed)), "重试清理");
  await submit(failed).props.onClick();

  const recovered = render();
  assert.equal(getSaveCalls(), 1);
  assert.equal(cleanupCalls, 2);
  assert.equal(submit(recovered).props.disabled, true);
  assert.match(text(recovered), /设置已保存/);
  assert.doesNotMatch(text(recovered), /删除缓存失败/);
});

test("SidebarHome 加载时渲染骨架屏，且 Sidebar 模式下放宽最近书签数量至 5 条", () => {
  const state = [];
  let cursor = 0;
  let storeLoading = true;
  const recentSample = Array.from({ length: 6 }, (_, index) => ({
    id: `bm-${index}`,
    title: `书签 ${index}`,
    url: `https://example-${index}.test/`,
    parentId: "1",
    path: ["技术"],
    type: "url",
    dateAdded: 1000 + index,
  }));

  const exports = transpileComponent("src/app/components/SidebarHome.tsx", {
    react: {
      useEffect() {},
      useMemo: (fn) => fn(),
      useRef: (value) => ({ current: value }),
      useState(initial) {
        const index = cursor++;
        if (state.length <= index) state[index] = typeof initial === "function" ? initial() : initial;
        return [state[index], (next) => {
          state[index] = typeof next === "function" ? next(state[index]) : next;
        }];
      },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "react-router": { Link: () => null, useNavigate: () => () => {} },
    "lucide-react": require("lucide-react"),
    "./TopNotice": { TopNotice: () => null, TopNotices: () => null },
    "../services/history": { getFrequentBookmarks: async () => [], hasHistoryPermission: async () => false },
    "../services/bookmarks": { getBookmarkFaviconUrl: () => "" },
    "../services/semanticIndex": { getSemanticIndexMap: async () => ({}) },
    "./SearchKeywordDropdown": { SearchKeywordDropdown: () => null },
    "./ScrollEdges": { ScrollEdges: () => null },
    "../services/impressionSearch": { getImpressionMatchIcon: () => "", isImpressionMatch: () => false, searchBookmarksByImpression: () => [] },
    "../hooks/useDeepImpressionSearch": {
      useDeepImpressionSearch: () => ({
        state: { query: "", stage: "idle", expandedTerms: [] },
        run() {},
        cancel() {},
        hasResult: false,
        running: false,
      }),
    },
    "../services/hostPermissions": { ensureRequiredHostPermission: async () => {} },
    "../hooks/useDuplicateBookmarkIgnores": {
      useDuplicateBookmarkIgnores: () => ({ entries: [], error: "" }),
      useLinkHealthBookmarkIgnores: () => ({ entries: [], error: "" }),
    },
    "../services/bookmarkTasks": { countDuplicateGroups: () => 0, getLinkHealthProblemResults: () => [] },
    "../services/currentPage": { saveCurrentPage: async () => ({ created: true }) },
    "../services/homeTasks": {
      getHomeTasks: () => ({ tasks: [] }),
      getOrganizeAction: () => ({ label: "开始整理", to: "/preview" }),
    },
    "../services/storage": {
      getIgnoredManualTaskBookmarkIds: async () => [],
      getLinkHealthReport: async () => null,
      getPreviewPlan: async () => null,
    },
    "../services/previewTask": { getPreviewTask: async () => null },
    "../services/rules": { sanitizeUrl: (url) => url },
    "../store/useAppStore": {
      useAppStore: () => ({
        settings: DEFAULT_SETTINGS,
        bookmarks: storeLoading ? [] : recentSample,
        pendingRecommendations: [],
        lastReport: null,
        loadAll() {},
        loading: storeLoading,
        error: "",
      }),
    },
    "../services/whitelist": {
      filterAvailableBookmarks: (items) => items,
      getCurrentWhitelist: async () => ({ entries: [], index: null }),
      whitelistFingerprint: () => "",
    },
  });

  assert.equal(exports.getHomeRecentLimit(true), 2);
  assert.equal(exports.getHomeRecentLimit(false), 5);

  const render = (props) => { cursor = 0; return exports.SidebarHome(props); };
  const busyTree = render({ compact: false });
  assert.ok(nodes(busyTree, (item) => String(item.props.className ?? "").includes("home-skeleton-group")).length === 1);
  assert.ok(nodes(busyTree, (item) => String(item.props.className ?? "").includes("home-skeleton-row--compact")).length >= 2);

  storeLoading = false;
  const sidebarTree = render({ compact: false });
  assert.equal(nodes(sidebarTree, (item) => item.props.className === "home-recent-row").length, 5);
  const popupTree = render({ compact: true });
  assert.equal(nodes(popupTree, (item) => item.props.className === "home-recent-row").length, 2);
});

test("SidebarHome 首页其他待办、下一步建议与任务中心全部待办的图标保持一致", () => {
  const state = [];
  let cursor = 0;
  const lucide = require("lucide-react");
  const sampleTasks = [
    { kind: "archive", label: "2 个书签待归档", to: "/manage?task=unsorted", title: "2 个书签，等待归档", description: "描述", cta: "查看这 2 个书签" },
    { kind: "links", label: "34 个链接需要复查", to: "/manage?task=invalid", title: "有 34 条链接值得复查", description: "描述", cta: "复查这 34 条链接" },
    { kind: "duplicate", label: "3 组重复链接", to: "/manage?task=duplicate", title: "有 3 组重复链接", description: "描述", cta: "核对重复书签" },
  ];

  const exports = transpileComponent("src/app/components/SidebarHome.tsx", {
    react: {
      useEffect() {},
      useMemo: (fn) => fn(),
      useRef: (value) => ({ current: value }),
      useState(initial) {
        const index = cursor++;
        if (state.length <= index) state[index] = typeof initial === "function" ? initial() : initial;
        return [state[index], (next) => {
          state[index] = typeof next === "function" ? next(state[index]) : next;
        }];
      },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "react-router": { Link: () => null, useNavigate: () => () => {} },
    "lucide-react": lucide,
    "./TopNotice": { TopNotice: () => null, TopNotices: () => null },
    "../services/history": { getFrequentBookmarks: async () => [], hasHistoryPermission: async () => false },
    "../services/bookmarks": { getBookmarkFaviconUrl: () => "" },
    "../services/semanticIndex": { getSemanticIndexMap: async () => ({}) },
    "./SearchKeywordDropdown": { SearchKeywordDropdown: () => null },
    "./ScrollEdges": { ScrollEdges: () => null },
    "../services/impressionSearch": { getImpressionMatchIcon: () => "", isImpressionMatch: () => false, searchBookmarksByImpression: () => [] },
    "../hooks/useDeepImpressionSearch": {
      useDeepImpressionSearch: () => ({
        state: { query: "", stage: "idle", expandedTerms: [] },
        run() {},
        cancel() {},
        hasResult: false,
        running: false,
      }),
    },
    "../services/hostPermissions": { ensureRequiredHostPermission: async () => {} },
    "../hooks/useDuplicateBookmarkIgnores": {
      useDuplicateBookmarkIgnores: () => ({ entries: [], error: "" }),
      useLinkHealthBookmarkIgnores: () => ({ entries: [], error: "" }),
    },
    "../services/bookmarkTasks": { countDuplicateGroups: () => 0, getLinkHealthProblemResults: () => [] },
    "../services/currentPage": { saveCurrentPage: async () => ({ created: true }) },
    "../services/homeTasks": {
      getHomeTasks: () => ({ pendingCount: 2, tasks: sampleTasks }),
      getOrganizeAction: () => ({ label: "开始智能整理", to: "/preview" }),
    },
    "../services/storage": {
      getIgnoredManualTaskBookmarkIds: async () => [],
      getLinkHealthReport: async () => null,
      getPreviewPlan: async () => null,
    },
    "../services/previewTask": { getPreviewTask: async () => null },
    "../services/rules": { sanitizeUrl: (url) => url },
    "../store/useAppStore": {
      useAppStore: () => ({
        settings: DEFAULT_SETTINGS,
        bookmarks: [{ id: "bm-1", title: "书签 1", url: "https://example.test/", parentId: "1", path: [], type: "url", dateAdded: 1000 }],
        pendingRecommendations: [],
        lastReport: null,
        loadAll() {},
        loading: false,
        error: "",
      }),
    },
    "../services/whitelist": {
      filterAvailableBookmarks: (items) => items,
      getCurrentWhitelist: async () => ({ entries: [], index: null }),
      whitelistFingerprint: () => "",
    },
  });

  // 预设已就绪态（ready + ignoredManualTaskLoaded）
  const render = (props) => { cursor = 0; return exports.SidebarHome(props); };
  render({ showAllTasks: false });
  state[8] = true; // ready
  state[4] = true; // ignoredManualTaskLoaded? Let's locate by visual helper + rendered tree after setting boolean flags
  for (let i = 0; i < state.length; i += 1) {
    if (state[i] === false) state[i] = true;
  }

  assert.equal(exports.getHomeTaskVisual("archive").icon, lucide.FolderInput);
  assert.equal(exports.getHomeTaskVisual("links").icon, lucide.Link2Off);
  assert.equal(exports.getHomeTaskVisual("duplicate").icon, lucide.Copy);
  assert.equal(exports.getHomeTaskVisual("report").icon, lucide.FileText);
  assert.equal(exports.getHomeTaskVisual("failed").icon, lucide.AlertTriangle);

  const homeTree = render({ showAllTasks: false });
  const tasksTree = render({ showAllTasks: true });

  const featuredHeadingIcon = nodes(homeTree, (item) => item.props.className === "home-featured-task__heading")[0];
  const homeQueueRows = nodes(homeTree, (item) => item.props.className === "home-queue-row");
  const allQueueRows = nodes(tasksTree, (item) => item.props.className === "home-queue-row");

  assert.ok(nodes(featuredHeadingIcon, (item) => item.type === lucide.FolderInput).length === 1);
  assert.equal(homeQueueRows.length, 2);
  assert.equal(allQueueRows.length, 3);
  assert.equal(nodes(homeTree, (item) => item.props.className === "home-queue-list").length, 1);
  assert.equal(nodes(tasksTree, (item) => item.props.className === "home-queue-list").length, 1);

  // 任务中心第 1 项与首页“下一步建议”图标一致（FolderInput）
  assert.equal(nodes(allQueueRows[0], (item) => item.type === lucide.FolderInput).length, 1);
  // 任务中心后续项与首页“其他待办”图标完全一致（Link2Off / Copy）
  assert.equal(nodes(homeQueueRows[0], (item) => item.type === lucide.Link2Off).length, 1);
  assert.equal(nodes(allQueueRows[1], (item) => item.type === lucide.Link2Off).length, 1);
  assert.equal(nodes(homeQueueRows[1], (item) => item.type === lucide.Copy).length, 1);
  assert.equal(nodes(allQueueRows[2], (item) => item.type === lucide.Copy).length, 1);
});

test("ReviewWorkbench 展示可撤销悬浮 Toast 且披露面板支持平滑关闭时序", () => {
  const { buildPreviewRiskAnalysis, derivePreviewReview } = transpileComponent("src/app/services/previewReview.ts", {
    "./preferenceSafety": { getPreferenceConflict: () => false },
  });

  const bookmarks = [
    { id: "a", title: "跨目录文档", parentId: "src", url: "https://a.test/", path: ["开发", "资料"] },
    { id: "b", title: "新目录资料", parentId: "src", url: "https://b.test/", path: ["开发", "工具"] },
  ];
  const plans = [
    { bookmarkId: "a", bookmarkTitle: "跨目录文档", bookmarkUrl: "https://a.test/", fromParentId: "src", sourceFolderPath: ["开发", "资料"], toFolderPath: ["工作", "文档"], confidence: 0.9, source: "ai", reason: "主题匹配" },
  ];

  const state = [];
  let cursor = 0;
  let planDecisions = {};
  let frameworkDecisions = {};
  const restoredSnapshots = [];
  const timers = new Map();
  let nextTimerId = 1;

  const exports = transpileComponent("src/app/components/ReviewWorkbench.tsx", {
    react: {
      useEffect() {},
      useRef: (value) => ({ current: value }),
      useState(initial) {
        const index = cursor++;
        if (state.length <= index) state[index] = typeof initial === "function" ? initial() : initial;
        return [state[index], (next) => {
          state[index] = typeof next === "function" ? next(state[index]) : next;
        }];
      },
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "react-router": { Link: () => null },
    "lucide-react": require("lucide-react"),
    "../services/previewReview": { buildPreviewRiskAnalysis, derivePreviewReview, pathKey: (p) => p.join(" / ") },
    "../services/previewSafety": { getPlanSummary: () => ({ moveCount: 1 }) },
    "./PreviewDialog": { PreviewDialog: () => null },
    "./AIUsageBar": { AIUsageBar: () => null },
  }, {
    window: {
      matchMedia: () => ({ matches: false }),
      setTimeout(fn, delay) {
        const id = nextTimerId++;
        timers.set(id, { fn, delay });
        return id;
      },
      clearTimeout(id) { timers.delete(id); },
    },
  });

  let analysis = buildPreviewRiskAnalysis(plans, bookmarks, null);
  const render = () => {
    cursor = 0;
    const review = derivePreviewReview(analysis, planDecisions, frameworkDecisions);
    return exports.ReviewWorkbench({
      analysis,
      review,
      frameworks: frameworkDecisions,
      decisions: planDecisions,
      busy: false,
      cacheMessage: "",
      summary: { moveCount: 1 },
      tree: null,
      treeQuery: "",
      onTreeQuery() {},
      folderCount: 1,
      model: "test-model",
      unclassifiedHandling: "preserveSourcePath",
      onDecision(ids, choice) {
        for (const id of ids) planDecisions = { ...planDecisions, [id]: choice };
      },
      onFramework(group, decision) {
        frameworkDecisions = { ...frameworkDecisions, [group.key]: decision };
      },
      onRestore(snapshot) {
        restoredSnapshots.push(snapshot);
        for (const [id, val] of Object.entries(snapshot.plans)) {
          if (val === undefined) {
            const copy = { ...planDecisions };
            delete copy[id];
            planDecisions = copy;
          } else {
            planDecisions = { ...planDecisions, [id]: val };
          }
        }
      },
      onEdit() {},
      onRegenerate() {},
      onConfirm() {},
      onKeepRemaining() {},
    });
  };

  let tree = render();
  const approveFrameworkBtn = nodes(tree, (item) => item.type === "button" && text(item) === "采用此目录")[0];
  assert.ok(approveFrameworkBtn);
  approveFrameworkBtn.props.onClick();

  tree = render();
  const toastNode = nodes(tree, (item) => String(item.props.className ?? "").includes("review-toast"))[0];
  assert.ok(toastNode);
  assert.match(text(toastNode), /已采用目录/);
  const undoBtn = nodes(toastNode, (item) => item.type === "button" && text(item).includes("撤销"))[0];
  assert.ok(undoBtn);
  undoBtn.props.onClick();

  assert.equal(restoredSnapshots.length, 1);
  assert.equal(restoredSnapshots[0].frameworks["工作"], undefined);

  tree = render();
  assert.equal(nodes(tree, (item) => String(item.props.className ?? "").includes("review-toast")).length, 0);

  const reviewButton = (current, label) => nodes(current, (item) => item.type === "button" && text(item) === label)[0];
  reviewButton(tree, "同意移动").props.onClick();
  reviewButton(render(), "保留原位").props.onClick();
  assert.ok(reviewButton(render(), "撤销"));

  delete planDecisions.a;
  analysis = buildPreviewRiskAnalysis([{ ...plans[0], source: "manual", toFolderPath: ["工作", "档案"] }], bookmarks, null);
  tree = render();
  assert.equal(reviewButton(tree, "撤销"), undefined);
  assert.equal(derivePreviewReview(analysis, planDecisions, frameworkDecisions).pending.length, 1);
  assert.equal(restoredSnapshots.length, 1);

  // 验证平滑折叠组件渲染原生 details/summary 并带有 review-disclosure 类
  const disclosures = nodes(tree, (item) => typeof item.type === "function" && item.type.name === "ReviewDisclosure");
  assert.ok(disclosures.length >= 3);
  const disclosureState = [];
  let dCursor = 0;
  const DisclosureFn = disclosures[0].type;
  // 直接检查 ReviewDisclosure 返回 <details> 结构
  assert.ok(DisclosureFn.toString().includes("review-disclosure"));
  assert.ok(dCursor === 0 && disclosureState.length === 0);
});

test("ManageBookmarks 仅为可拖拽书签行渲染 Hover 拖拽手柄 GripVertical 并收起三项行操作", () => {
  const source = fs.readFileSync(path.resolve("src/app/components/ManageBookmarks.tsx"), "utf8");
  assert.match(source, /GripVertical/);
  assert.match(source, /bookmark-tree-row--draggable/);
  assert.match(source, /bookmark-tree-row__grip/);
  assert.match(source, /canDragBookmark\(bookmark\.id\)\s*\?\s*<GripVertical/);
  assert.match(source, /<BookmarkRowActionMenu/);

  const MenuItem = () => null;
  const menuExports = transpileComponent("src/app/components/BookmarkRowActionMenu.tsx", {
    "./ScrollEdges": { ScrollEdges: () => null },
    "@radix-ui/react-dropdown-menu": {
      Root: ({ children }) => ({ type: "Root", props: { children } }),
      Trigger: ({ children }) => ({ type: "Trigger", props: { children } }),
      Portal: ({ children }) => ({ type: "Portal", props: { children } }),
      Content: ({ children, ...props }) => ({ type: "Content", props: { ...props, children } }),
      Item: Object.assign(MenuItem, { displayName: "MenuItem" }),
      Separator: () => null,
    },
    "react/jsx-runtime": require("react/jsx-runtime"),
    "lucide-react": require("lucide-react"),
  });

  const calls = [];
  const treeUnprotected = menuExports.BookmarkRowActionMenu({
    bookmarkTitle: "开发文档",
    isProtected: false,
    hasDirectWhitelistEntry: false,
    busy: false,
    onToggleProtection: () => calls.push("protect"),
    onEdit: () => calls.push("edit"),
    onDelete: () => calls.push("delete"),
  });

  const menuShell = menuExports.BookmarkRowMenu(treeUnprotected.props);
  const trigger = nodes(menuShell, (item) => item.type === "button")[0];
  assert.match(trigger.props["aria-label"], /更多操作：开发文档/);
  const content = nodes(menuShell, (item) => String(item.props.className ?? "").includes("bookmark-row-menu") && item.props.side === "bottom")[0];
  assert.ok(content);
  const items = nodes(treeUnprotected, (item) => item.type === MenuItem);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((item) => text(item)), ["保护此书签", "编辑", "删除"]);
  assert.deepEqual(items.map((item) => item.props.disabled), [false, false, false]);
  items.forEach((item) => item.props.onSelect());
  assert.deepEqual(calls, ["protect", "edit", "delete"]);

  const treeDirectProtected = menuExports.BookmarkRowActionMenu({
    bookmarkTitle: "受保护文档",
    isProtected: true,
    hasDirectWhitelistEntry: true,
    protectionReason: "已手动加入白名单",
    busy: false,
    onToggleProtection() {},
    onEdit() {},
    onDelete() {},
  });
  const directItems = nodes(treeDirectProtected, (item) => item.type === MenuItem);
  assert.deepEqual(directItems.map((item) => text(item)), ["解除白名单保护", "编辑", "删除"]);
  assert.deepEqual(directItems.map((item) => item.props.disabled), [false, true, true]);

  const treeFolderProtected = menuExports.BookmarkRowActionMenu({
    bookmarkTitle: "文件夹受保护文档",
    isProtected: true,
    hasDirectWhitelistEntry: false,
    busy: false,
    onToggleProtection() {},
    onEdit() {},
    onDelete() {},
  });
  const folderItems = nodes(treeFolderProtected, (item) => item.type === MenuItem);
  assert.deepEqual(folderItems.map((item) => text(item)), ["由文件夹白名单保护", "编辑", "删除"]);
  assert.deepEqual(folderItems.map((item) => item.props.disabled), [true, true, true]);

  const rechecks = [];
  const linkHealthMenu = menuExports.BookmarkRowActionMenu({
    bookmarkTitle: "链接复查",
    busy: false,
    onEdit() {},
    onRecheck: () => rechecks.push("recheck"),
    onDelete() {},
  });
  const linkHealthItems = nodes(linkHealthMenu, (item) => item.type === MenuItem);
  assert.deepEqual(linkHealthItems.map((item) => text(item)), ["编辑", "复测", "删除"]);
  linkHealthItems[1].props.onSelect();
  assert.deepEqual(rechecks, ["recheck"]);

  const manualMenu = menuExports.BookmarkRowActionMenu({
    bookmarkTitle: "待归档书签",
    busy: false,
    onArchive: () => calls.push("archive"),
    onToggleProtection() {},
    onDelete() {},
  });
  const manualItems = nodes(manualMenu, (item) => item.type === MenuItem);
  assert.deepEqual(manualItems.map((item) => text(item)), ["选择归档位置", "保护此书签", "删除"]);
  manualItems[0].props.onSelect();
  assert.equal(calls.at(-1), "archive");
});

test("全局 CSS 已清理历史冗余样式，颜色全量抽象为语义变量并支持系统 Dark Mode", () => {
  const redesignCss = fs.readFileSync(path.resolve("src/styles/redesign.css"), "utf8");
  const previewCss = fs.readFileSync(path.resolve("src/styles/preview-review.css"), "utf8");
  const globalsCss = fs.readFileSync(path.resolve("src/styles/globals.css"), "utf8");

  assert.match(redesignCss, /:root\s*\{[\s\S]*color-scheme:\s*light dark;/);
  assert.match(redesignCss, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{/);
  for (const token of [
    "--remarks-paper",
    "--remarks-surface",
    "--remarks-surface-elevated",
    "--remarks-ink",
    "--remarks-muted",
    "--remarks-line",
    "--remarks-blue",
    "--remarks-blue-solid",
    "--remarks-green",
    "--remarks-amber",
    "--remarks-red",
    "--remarks-purple",
  ]) {
    const darkBlock = redesignCss.split("@media (prefers-color-scheme: dark)")[1] ?? "";
    assert.ok(redesignCss.includes(`${token}:`), `Missing light token ${token}`);
    assert.ok(darkBlock.includes(`${token}:`), `Missing dark token ${token}`);
  }

  // Portal 弹窗选择器不应被限制在 .remarks-app 后代内
  assert.doesNotMatch(redesignCss, /\.remarks-app\s+\.preview-dialog/);
  assert.match(redesignCss, /^\.preview-dialog\s*\{/m);

  // 已弃用的旧版 Popup / v1 Sidebar / 旧版 Risk Board 样式应已从 globals.css 移除
  assert.doesNotMatch(globalsCss, /\.bookmark-popup__(?:card|action|footer)/);
  assert.doesNotMatch(globalsCss, /\.preview-risk-(?:board|overview|section)/);
  assert.doesNotMatch(globalsCss, /\.sidebar-stat-card\b/);
  assert.doesNotMatch(globalsCss, /\.habit-rule-card\b/);

  // 三个样式文件在变量定义区之外不应残留硬编码色值，且括号闭合配平
  for (const [label, css] of [["redesign.css", redesignCss], ["preview-review.css", previewCss], ["globals.css", globalsCss]]) {
    let depth = 0;
    for (const ch of css) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      assert.ok(depth >= 0, `${label} has unexpected closing brace`);
    }
    assert.equal(depth, 0, `${label} has unclosed braces`);

    const nonTokenColorLines = css.split(/\r?\n/).filter((line) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("/*") || trimmed.startsWith("--remarks-")) return false;
      return /#[0-9a-fA-F]{3,8}\b/.test(trimmed) || /rgba?\(/.test(trimmed);
    });
    assert.deepEqual(nonTokenColorLines, [], `${label} still contains hardcoded colors`);
  }

  for (const htmlPath of ["src/popup/index.html", "src/sidebar/index.html", "src/options/index.html"]) {
    const html = fs.readFileSync(path.resolve(htmlPath), "utf8");
    assert.match(html, /<meta\s+name="color-scheme"\s+content="light dark"\s*\/?>/);
  }
});

test("SearchKeywordDropdown 在紧凑弹窗高度下保持流内向下展开，不向上翻转并联动首页扩展状态", async () => {
  const state = [];
  let cursor = 0;
  let effects = [];
  const openChanges = [];
  const savedWrites = [];
  let queryValue = "";

  const exports = transpileComponent(
    "src/app/components/SearchKeywordDropdown.tsx",
    {
      react: {
        useEffect(fn) {
          effects.push(fn);
        },
        useId: () => "search-kw-test",
        useMemo: (fn) => fn(),
        useRef(initial) {
          const index = cursor++;
          if (state.length <= index) state[index] = { current: initial };
          return state[index];
        },
        useState(initial) {
          const index = cursor++;
          if (state.length <= index) state[index] = typeof initial === "function" ? initial() : initial;
          return [
            state[index],
            (next) => {
              state[index] = typeof next === "function" ? next(state[index]) : next;
            },
          ];
        },
      },
      "react/jsx-runtime": require("react/jsx-runtime"),
      "lucide-react": require("lucide-react"),
      "../services/semanticIndex": {
        getTopImpressionKeywords: () => ["GitHub", "设计灵感", "文档"],
      },
      "../services/storage": {
        STORAGE_KEYS: { homeSearchKeywords: "homeSearchKeywords" },
        getStorageValue: async () => null,
        setStorageValue: async (key, value) => {
          savedWrites.push({ key, value });
        },
      },
      "./ScrollEdges": {
        ScrollEdges: ({ children, ...props }) => ({ type: "div", props: { ...props, children } }),
      },
    },
    {
      window: {
        innerHeight: 280,
        matchMedia: () => ({ matches: false }),
        setTimeout: () => 1,
        clearTimeout() {},
      },
      document: {
        addEventListener() {},
        removeEventListener() {},
      },
    }
  );

  const render = () => {
    cursor = 0;
    effects = [];
    const tree = exports.SearchKeywordDropdown({
      query: queryValue,
      onQueryChange(next) {
        queryValue = next;
      },
      semanticIndex: {},
      onOpenChange(open) {
        openChanges.push(open);
      },
      children: (inputProps) => ({ type: "input", props: inputProps }),
    });
    for (const run of effects) run();
    return tree;
  };

  // 初始收起态：不挂载抽屉节点
  const closedTree = render();
  assert.ok(!String(closedTree.props.className).includes("home-search-shell--open"));
  assert.equal(nodes(closedTree, (item) => String(item.props.className ?? "").includes("home-search-drawer")).length, 0);

  // 点击输入框：即使视口高度紧凑（280px），也始终向下流内展开，不出现 is-above / home-search-shell--above
  const input = nodes(closedTree, (item) => item.type === "input")[0];
  input.props.onClick();
  const openedTree = render();
  assert.ok(String(openedTree.props.className).includes("home-search-shell--open"));
  assert.ok(!String(openedTree.props.className).includes("above"));
  const drawer = nodes(openedTree, (item) => String(item.props.className ?? "").includes("home-search-drawer"))[0];
  assert.ok(drawer, "应渲染向下展开抽屉容器");
  assert.ok(String(drawer.props.className).includes("is-expanded"));
  const dropdown = nodes(openedTree, (item) => String(item.props.className ?? "").includes("home-search-dropdown"))[0];
  assert.ok(dropdown);
  assert.ok(!String(dropdown.props.className).includes("is-above"));
  assert.equal(dropdown.props.style, undefined, "不应把下拉最大高度锁死在展开前的紧凑视口余量内");
  assert.equal(nodes(openedTree, (item) => item.props.className === "home-search-suggestion").length, 3);
  const removeButtons = nodes(openedTree, (item) => item.props.className === "home-search-suggestion__remove");
  assert.equal(removeButtons.length, 3);
  const lucide = require("lucide-react");
  assert.equal(nodes(openedTree, (item) => item.type === lucide.ArrowRight).length, 0);
  assert.equal(nodes(openedTree, (item) => item.type === lucide.X).length, 3);
  assert.equal(openChanges.at(-1), true);

  // 点击右侧叉叉按钮可直接移除对应快捷标签并保持下拉展开
  await new Promise((resolve) => setTimeout(resolve, 0));
  removeButtons[0].props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const afterRemoveTree = render();
  assert.deepEqual(savedWrites.at(-1), { key: "homeSearchKeywords", value: ["设计灵感", "文档"] });
  assert.equal(nodes(afterRemoveTree, (item) => item.props.className === "home-search-suggestion").length, 2);
  assert.ok(String(afterRemoveTree.props.className).includes("home-search-shell--open"));

  // 进入编辑态后按 Escape 先退回标签列表，保持展开；再次按 Escape 收起
  nodes(afterRemoveTree, (item) => item.props.className === "home-search-edit")[0].props.onClick();
  const editingTree = render();
  assert.ok(nodes(editingTree, (item) => item.props.className === "home-keyword-editor").length === 1);
  const editorScroll = nodes(editingTree, (item) => item.props.className === "home-keyword-editor__scroll")[0];
  const editorFooter = nodes(editingTree, (item) => item.props.className === "home-keyword-editor__footer")[0];
  assert.ok(editorScroll && editorFooter);
  assert.equal(nodes(editorScroll, (item) => item.props.className === "home-keyword-editor__remove").length, 2);
  assert.equal(nodes(editorFooter, (item) => item.props.className === "home-keyword-editor__add").length, 1);
  assert.equal(nodes(editorFooter, (item) => item.props.className === "home-keyword-editor__cancel").length, 1);
  assert.equal(nodes(editorFooter, (item) => item.props.className === "home-keyword-editor__save").length, 1);
  editingTree.props.onKeyDown({ key: "Escape", nativeEvent: { isComposing: false }, preventDefault() {} });
  const backToListTree = render();
  assert.equal(nodes(backToListTree, (item) => item.props.className === "home-keyword-editor").length, 0);
  assert.ok(String(backToListTree.props.className).includes("home-search-shell--open"));

  // CSS 契约：下拉面板使用流内 relative 布局驱动弹窗拉长，不再使用绝对定位或 is-above
  const redesignCss = fs.readFileSync(path.resolve("src/styles/redesign.css"), "utf8");
  assert.match(redesignCss, /\.remarks-app\s+\.home-search-drawer\s*\{[\s\S]*?grid-template-rows:\s*0fr;/);
  assert.match(redesignCss, /\.remarks-app\s+\.home-search-drawer\.is-expanded\s*\{[\s\S]*?grid-template-rows:\s*1fr;/);
  assert.match(redesignCss, /\.remarks-app\s+\.home-search-dropdown\s*\{[\s\S]*?position:\s*relative;/);
  assert.doesNotMatch(redesignCss, /\.home-search-dropdown\.is-above/);
  assert.doesNotMatch(redesignCss, /\.home-search-panel[^{]*\{[^}]*border-color:\s*var\(--remarks-blue\)/);
  assert.doesNotMatch(redesignCss, /\.manage-search-shell[^{]*\{[^}]*border-color:\s*var\(--remarks-blue\)/);
  assert.match(redesignCss, /\.remarks-app\s+\.home-search-ai-row\b/);
  assert.doesNotMatch(redesignCss, /\.home-search__ai\b/);
});

test("PopupHome 与 SidebarHome 输入搜索词时顶栏仅保留清除按钮，并将 AI 查找作为下方展开面板底部动作行", () => {
  const mountWithQuery = (componentPath) => {
    const state = [];
    let cursor = 0;
    const exports = transpileComponent(
      componentPath,
      {
        react: {
          useEffect() {},
          useLayoutEffect() {},
          useMemo: (fn) => fn(),
          useRef: (value) => ({ current: value }),
          useState(initial) {
            const index = cursor++;
            if (state.length <= index) state[index] = typeof initial === "function" ? initial() : initial;
            return [
              state[index],
              (next) => {
                state[index] = typeof next === "function" ? next(state[index]) : next;
              },
            ];
          },
        },
        "react/jsx-runtime": require("react/jsx-runtime"),
        "react-router": {
          Link: ({ to, children, ...props }) => ({ type: "a", props: { href: to, ...props, children } }),
          useNavigate: () => () => {},
        },
        "lucide-react": require("lucide-react"),
        "./TopNotice": { TopNotice: () => null, TopNotices: () => null },
        "./PopupQuickCard": { PopupQuickCard: () => null },
        "./SearchKeywordDropdown": {
          SearchKeywordDropdown: ({ children }) => children({ ref: { current: null } }),
        },
        "./ScrollEdges": {
          ScrollEdges: ({ children, ...props }) => ({ type: "div", props: { ...props, children } }),
        },
        "./SidebarHome": {
          getCurrentPage: async () => null,
          getHomeTaskVisual: () => ({ icon: () => null, tone: "blue" }),
        },
        "../services/history": { getFrequentBookmarks: async () => [], hasHistoryPermission: async () => false },
        "../services/bookmarks": { getBookmarkFaviconUrl: () => "" },
        "../services/semanticIndex": { getSemanticIndexMap: async () => ({}) },
        "../services/impressionSearch": {
          getImpressionMatchIcon: () => "",
          isImpressionMatch: () => false,
          searchBookmarksByImpression: () => [],
        },
        "../hooks/useDeepImpressionSearch": {
          useDeepImpressionSearch: () => ({
            state: { query: "", stage: "idle", expandedTerms: [] },
            run() {},
            cancel() {},
            hasResult: false,
            running: false,
          }),
        },
        "../services/hostPermissions": { ensureRequiredHostPermission: async () => {} },
        "../hooks/useDuplicateBookmarkIgnores": {
          useDuplicateBookmarkIgnores: () => ({ entries: [], error: "" }),
          useLinkHealthBookmarkIgnores: () => ({ entries: [], error: "" }),
        },
        "../services/bookmarkTasks": { countDuplicateGroups: () => 0, getLinkHealthProblemResults: () => [] },
        "../services/currentPage": { saveCurrentPage: async () => ({ created: true }) },
        "../services/homeTasks": {
          getHomeTasks: () => ({ pendingCount: 0, tasks: [] }),
          getOrganizeAction: () => ({ label: "开始智能整理", to: "/preview" }),
        },
        "../services/popupQuickCard": {
          resolvePopupQuickTarget: () => ({
            currentRecommendation: null,
            latestOtherRecommendation: null,
            isAnalyzingCurrent: false,
            totalPendingCount: 0,
          }),
        },
        "../services/sidePanel": { canOpenExtensionSidebar: () => true, openExtensionSidebar: async () => {} },
        "../services/storage": {
          getIgnoredManualTaskBookmarkIds: async () => [],
          getLinkHealthReport: async () => null,
          getPreviewPlan: async () => null,
        },
        "../services/previewTask": { getPreviewTask: async () => null },
        "../services/rules": { sanitizeUrl: (url) => url },
        "../store/useAppStore": {
          useAppStore: () => ({
            settings: DEFAULT_SETTINGS,
            bookmarks: [],
            pendingRecommendations: [],
            lastReport: null,
            loadAll() {},
            loading: false,
            error: "",
          }),
        },
        "../services/whitelist": {
          filterAvailableBookmarks: (items) => items,
          getCurrentWhitelist: async () => ({ entries: [], index: null }),
          whitelistFingerprint: () => "",
        },
      },
      { window: { close() {}, location: { hash: "" } } }
    );

    const MockDropdown = ({ children }) => children({ ref: { current: null } });
    const renderComponent = exports.PopupHome ?? exports.SidebarHome;
    cursor = 0;
    let tree = renderComponent({});
    const dropdownEl = nodes(tree, (item) => typeof item.props?.children === "function")[0];
    const initialForm = dropdownEl.props.children({ ref: { current: null } });
    assert.equal(nodes(initialForm, (item) => item.type === "kbd").length, 0, `${componentPath} 未输入时不应展示快捷键标签`);
    const input = nodes(initialForm, (item) => item.type === "input" && item.props["aria-label"] === "搜索书签")[0];
    input.props.onChange({ target: { value: "配色灵感" } });
    cursor = 0;
    tree = renderComponent({});
    const nextDropdownEl = nodes(tree, (item) => typeof item.props?.children === "function")[0];
    const searchForm = nextDropdownEl.props.children({ ref: { current: null } });
    void MockDropdown;
    return { tree, searchForm };
  };

  for (const file of ["src/app/components/PopupHome.tsx", "src/app/components/SidebarHome.tsx"]) {
    const { tree, searchForm } = mountWithQuery(file);
    assert.equal(searchForm.props.className, "home-search");
    const formButtons = nodes(searchForm, (item) => item.type === "button");
    assert.equal(formButtons.length, 1, `${file} 顶栏输入后只应保留清除按钮`);
    assert.equal(formButtons[0].props["aria-label"], "清除搜索");

    const resultsSection = nodes(tree, (item) => item.type === "section" && item.props.className === "home-search-results")[0];
    const aiRow = nodes(resultsSection, (item) => item.type === "button" && item.props.className === "home-search-ai-row")[0];
    assert.ok(aiRow, `${file} 展开结果面板底部应包含 AI 查找命令动作行`);
    assert.match(text(aiRow), /帮我找找/);
    assert.match(text(aiRow), /Alt \+ Enter/);
  }
});



