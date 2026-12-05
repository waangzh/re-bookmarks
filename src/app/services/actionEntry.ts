import { canOpenExtensionSidebar, openExtensionSidebar } from "./sidePanel";
import { getSettings, STORAGE_KEYS } from "./storage";

/** 仅在后台初始化；点击处理器内直接打开侧栏，保留 Firefox 的用户手势。 */
export function initializeActionEntry(): void {
  const popup = chrome.runtime.getManifest().action?.default_popup;
  if (!popup || !chrome.action?.setPopup) return;

  // 两种浏览器统一由 onClicked 打开侧栏，避免原生自动打开与监听器重复触发。
  let pending = Promise.resolve();
  const sync = () => {
    pending = pending.then(async () => {
      try {
        const settings = await getSettings();
        if (chrome.sidePanel?.setPanelBehavior) {
          await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
        }
        await chrome.action.setPopup({
          popup: settings.actionEntry === "sidebar" && canOpenExtensionSidebar() ? "" : popup,
        });
      } catch (error) {
        await chrome.action.setPopup({ popup }).catch(() => undefined);
        console.warn("ReMarks：应用入口设置失败，已尝试恢复弹窗", error);
      }
    });
  };

  chrome.action.onClicked.addListener((tab) => {
    // 不在这里读取 storage 或等待初始化，否则可能丢失用户手势。
    void openExtensionSidebar(tab.windowId).catch(async (error: unknown) => {
      await chrome.action.setPopup({ popup }).catch(() => undefined);
      console.warn("ReMarks：打开侧边栏失败，下次点击将打开弹窗", error);
    });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEYS.settings]) sync();
  });
  sync();
}
