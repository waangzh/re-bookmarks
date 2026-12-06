import type { Settings } from "../types";
import { canOpenExtensionSidebar, openExtensionSidebar } from "./sidePanel";
import { getSettings, STORAGE_KEYS } from "./storage";

let pending: Promise<void> = Promise.resolve();
let chromiumNativeClickActive = false;

function getManifestPopup(): string | undefined {
  if (typeof chrome === "undefined") return undefined;
  return chrome.runtime?.getManifest?.().action?.default_popup;
}

/**
 * 将入口偏好应用到浏览器工具栏按钮：
 * - Chromium 优先使用原生的 `sidePanel.setPanelBehavior({ openPanelOnActionClick })` 并清空 popup，避免后台冷启动或用户手势丢失；
 * - Firefox（及无 `setPanelBehavior` 的环境）通过清空 popup 并由 `action.onClicked` 同步打开侧栏。
 */
export function applyActionEntry(settings?: Settings): Promise<void> {
  const popup = getManifestPopup();
  if (!popup || typeof chrome === "undefined" || !chrome.action?.setPopup) {
    return Promise.resolve();
  }

  const run = pending.then(async () => {
    try {
      const target = settings ?? (await getSettings());
      const wantsSidebar = target.actionEntry === "sidebar";

      if (chrome.sidePanel?.setPanelBehavior) {
        if (wantsSidebar) {
          try {
            await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
            chromiumNativeClickActive = true;
            await chrome.action.setPopup({ popup: "" });
            return;
          } catch (behaviorError) {
            chromiumNativeClickActive = false;
            if (!canOpenExtensionSidebar()) {
              throw behaviorError;
            }
            await chrome.action.setPopup({ popup: "" });
            return;
          }
        }

        chromiumNativeClickActive = false;
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
        await chrome.action.setPopup({ popup });
        return;
      }

      chromiumNativeClickActive = false;
      const useSidebar = wantsSidebar && canOpenExtensionSidebar();
      await chrome.action.setPopup({ popup: useSidebar ? "" : popup });
    } catch (error) {
      chromiumNativeClickActive = false;
      if (chrome.sidePanel?.setPanelBehavior) {
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
      }
      await chrome.action.setPopup({ popup }).catch(() => undefined);
      console.warn("ReMarks：应用入口设置失败，已尝试恢复弹窗", error);
    }
  });

  pending = run.catch(() => undefined);
  return run;
}

/** 仅在后台初始化；恢复入口偏好，并在 Firefox 的点击处理器内同步打开侧栏以保留用户手势。 */
export function initializeActionEntry(): void {
  const popup = getManifestPopup();
  if (!popup || typeof chrome === "undefined" || !chrome.action?.setPopup) return;

  const sync = () => {
    void applyActionEntry();
  };

  chrome.action.onClicked?.addListener((tab) => {
    if (chromiumNativeClickActive) return;
    // 不在这里读取 storage 或等待初始化，否则可能丢失用户手势。
    void openExtensionSidebar(tab.windowId).catch(async (error: unknown) => {
      await chrome.action.setPopup({ popup }).catch(() => undefined);
      console.warn("ReMarks：打开侧边栏失败，下次点击将打开弹窗", error);
    });
  });
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEYS.settings]) sync();
  });
  chrome.runtime?.onStartup?.addListener(sync);
  chrome.runtime?.onInstalled?.addListener(sync);
  sync();
}
