import test from "node:test";
import assert from "node:assert/strict";
import { loadService } from "./load-service.mjs";

const { applyActionEntry, initializeActionEntry } = await loadService("src/app/services/actionEntry.ts");
const { getSettings, saveSettings } = await loadService("src/app/services/storage.ts");
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function withBrowser({ entry, firefox = false, supported = true, failOpen = false, failApply = false, failBehavior = false }, run) {
  const previous = { chrome: globalThis.chrome, browser: globalThis.browser, warn: console.warn };
  const values = { "remarks.settings": entry === undefined ? {} : { actionEntry: entry } };
  const popup = firefox ? "popup/index.html" : "dist/popup/index.html";
  const popups = [];
  const behavior = [];
  const opened = [];
  let changed;
  let clicked;
  let started;
  let installed;
  globalThis.chrome = {
    runtime: {
      getManifest: () => ({ action: { default_popup: popup } }),
      onStartup: { addListener(fn) { started = fn; } },
      onInstalled: { addListener(fn) { installed = fn; } },
    },
    storage: {
      local: {
        get(key, done) { done({ [key]: values[key] }); },
        set(next, done) { Object.assign(values, next); done(); },
        remove(key, done) { delete values[key]; done(); },
      },
      onChanged: { addListener(fn) { changed = fn; } },
    },
    action: {
      setPopup: async ({ popup }) => {
        if (failApply && popup === "") throw new Error("apply failed");
        popups.push(popup);
      },
      onClicked: { addListener(fn) { clicked = fn; } },
    },
  };
  const open = (options) => {
    opened.push(options ?? "firefox");
    return failOpen ? Promise.reject(new Error("open failed")) : Promise.resolve();
  };
  globalThis.browser = firefox && supported ? { sidebarAction: { open } } : undefined;
  if (!firefox && supported) globalThis.chrome.sidePanel = {
    open,
    setPanelBehavior: async (options) => {
      if (failBehavior && options.openPanelOnActionClick) throw new Error("behavior failed");
      behavior.push(options);
    },
  };
  console.warn = () => {};
  try {
    initializeActionEntry();
    await flush();
    await run({
      popup, popups, opened, behavior, values,
      click: () => clicked({ windowId: 9 }),
      startup: () => started(),
      install: () => installed(),
      change(entry, area = "local") {
        values["remarks.settings"] = { actionEntry: entry };
        changed({ "remarks.settings": { newValue: values["remarks.settings"] } }, area);
      },
    });
  } finally {
    globalThis.chrome = previous.chrome;
    globalThis.browser = previous.browser;
    console.warn = previous.warn;
  }
}

test("缺省和无效入口保持弹窗；保存设置后仍可读取侧栏偏好", async () => {
  await withBrowser({}, async ({ popup, popups, values }) => {
    assert.deepEqual(popups, [popup]);
    assert.equal((await getSettings()).actionEntry, "popup");
    values["remarks.settings"] = { actionEntry: "invalid" };
    assert.equal((await getSettings()).actionEntry, "popup");
    await saveSettings({ ...await getSettings(), actionEntry: "sidebar" });
    assert.equal((await getSettings()).actionEntry, "sidebar");
  });
});

test("Chromium：启用原生侧栏点击行为并清空弹窗，重启/重载后自动恢复，切回弹窗时关闭侧栏点击", async () => {
  await withBrowser({ entry: "sidebar", firefox: false }, async ({ popups, popup, opened, behavior, startup, install, click, change }) => {
    assert.deepEqual(popups, [""]);
    assert.deepEqual(behavior, [{ openPanelOnActionClick: true }]);
    // 原生模式开启时即使收到冗余 onClicked 也不会重复触发 sidePanel.open
    click();
    assert.deepEqual(opened, []);

    startup();
    install();
    await flush();
    assert.equal(behavior.at(-1).openPanelOnActionClick, true);
    assert.equal(popups.at(-1), "");

    change("popup");
    await flush();
    assert.equal(behavior.at(-1).openPanelOnActionClick, false);
    assert.equal(popups.at(-1), popup);

    change("sidebar", "sync");
    await flush();
    assert.equal(popups.at(-1), popup);

    await applyActionEntry({ ...await getSettings(), actionEntry: "sidebar" });
    assert.equal(behavior.at(-1).openPanelOnActionClick, true);
    assert.equal(popups.at(-1), "");
  });
});

test("Chromium：setPanelBehavior 失败时回退到 onClicked 打开侧栏", async () => {
  await withBrowser({ entry: "sidebar", firefox: false, failBehavior: true }, async ({ popups, opened, click }) => {
    assert.deepEqual(popups, [""]);
    click();
    assert.deepEqual(opened, [{ windowId: 9 }]);
  });
});

test("Firefox：启动恢复侧栏、点击同步打开、保存后切回弹窗", async () => {
  await withBrowser({ entry: "sidebar", firefox: true }, async ({ popups, popup, opened, click, change }) => {
    assert.deepEqual(popups, [""]);
    click();
    // 调用后立即发生，确保没有先 await storage 而失去用户手势。
    assert.deepEqual(opened, ["firefox"]);
    await flush();
    change("popup");
    await flush();
    assert.equal(popups.at(-1), popup);
    change("sidebar", "sync");
    await flush();
    assert.equal(popups.at(-1), popup);
    change("sidebar");
    change("popup");
    await flush();
    assert.equal(popups.at(-1), popup);
  });
});

test("浏览器不支持侧栏时保持可用的弹窗入口", async () => {
  await withBrowser({ entry: "sidebar", supported: false }, async ({ popups, popup }) => {
    assert.deepEqual(popups, [popup]);
  });
});

test("应用侧栏设置失败时恢复弹窗，并能处理后续设置变化", async () => {
  await withBrowser({ entry: "sidebar", failApply: true }, async ({ popups, popup, behavior, change }) => {
    assert.deepEqual(popups, [popup]);
    assert.deepEqual(behavior, [{ openPanelOnActionClick: true }, { openPanelOnActionClick: false }]);
    change("popup");
    await flush();
    assert.deepEqual(popups, [popup, popup]);
  });
});

test("侧栏打开失败时恢复弹窗供下次点击使用", async () => {
  await withBrowser({ entry: "sidebar", firefox: true, failOpen: true }, async ({ click, popup, popups }) => {
    click();
    await flush();
    assert.deepEqual(popups, ["", popup]);
  });
});
