import type {
  BookmarkBackup,
  BookmarkWhitelistEntry,
  BookmarkLinkHealthReport,
  BookmarkUrlIdentity,
  FolderHabitProfile,
  ModelCatalogCache,
  OrganizeReport,
  PendingRecommendation,
  PreviewPlanCache,
  PreviewTaskCache,
  Settings,
} from "../types";
import { withStorageMutation } from "./storageMutation";

export const STORAGE_KEYS = {
  settings: "remarks.settings",
  pendingRecommendations: "remarks.pendingRecommendations",
  lastBackup: "remarks.lastBackup",
  backupHistory: "remarks.backupHistory",
  lastReport: "remarks.lastReport",
  reportHistory: "remarks.reportHistory",
  previewPlan: "remarks.previewPlan",
  previewTask: "remarks.previewTask",
  folderHabitProfile: "remarks.folderHabitProfile",
  linkHealthReport: "remarks.linkHealthReport",
  linkHealthBookmarkIgnores: "remarks.linkHealthBookmarkIgnores",
  ignoredManualTaskBookmarkIds: "remarks.ignoredManualTaskBookmarkIds",
  duplicateBookmarkIgnores: "remarks.duplicateBookmarkIgnores",
  bookmarkWhitelist: "remarks.bookmarkWhitelist",
  fixedDomainRules: "remarks.fixedDomainRules",
  previewReview: "remarks.previewReview",
  modelCatalog: "remarks.modelCatalog",
  semanticIndex: "remarks.semanticIndex",
  homeSearchKeywords: "remarks.homeSearchKeywords",
  pendingSidebarRoute: "remarks.pendingSidebarRoute",
} as const;

/** 模型列表缓存的过期时间：24 小时 */
export const MODEL_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;

export const REPORT_HISTORY_LIMIT = 5;
export const BACKUP_HISTORY_LIMIT = 5;

// Kept only to distinguish saved defaults from user text on the classification preferences page.
const LEGACY_DEFAULT_CLASSIFY_PROMPT = `你是浏览器书签分类助手。请根据书签标题和域名进行智能分类，输出合法的 JSON 格式。

分类要求：
1. 优先使用通用、简洁的文件夹名称
2. 避免为单个网站或小众主题创建独立文件夹
3. 无法确定分类时归入"未分类"
4. confidence 值范围 0-1，仅表示模型对当前分类依据的相对自评，不代表经过验证的正确率

输出格式：
{"results":[{"id":"输入id","categoryPath":["一级分类","二级分类"],"confidence":0.8,"reason":"网站核心功能及归类依据","keywords":["功能印象词1","功能印象词2"]}]}

reason 用 15~35 字说明网站核心功能与归类依据；keywords 输出 3~5 个功能印象词，站在“用户忘记网站名字时会搜什么功能词/品类词”的角度生成，不要只重复标题。

每个输入 id 必须对应一项结果。`;

export const DEFAULT_SETTINGS: Settings = {
  provider: {
    type: "deepseek",
    apiKey: "",
    model: "deepseek-v4-flash",
    endpoint: "https://api.deepseek.com",
    enabled: false,
  },
  providerConfigs: {},
  onboardingCompleted: false,
  actionEntry: "popup",
  allowNestedFolders: true,
  maxNestingLevel: 2,
  maxTopLevelFolders: 8,
  maxSubfoldersPerFolder: 4,
  unclassifiedHandling: "preserveSourcePath",
  enableHistory: false,
  sendFullUrl: false,
};

function hasChromeStorage() {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
}

function mergeSettings(settings?: Partial<Settings>): Settings {
  const provider = {
    ...DEFAULT_SETTINGS.provider,
    ...settings?.provider,
  };
  const providerConfigs = {
    ...settings?.providerConfigs,
    [provider.type]: {
      ...settings?.providerConfigs?.[provider.type],
      ...provider,
    },
  };

  return {
    ...DEFAULT_SETTINGS,
    ...settings,
    actionEntry: settings?.actionEntry === "sidebar" ? "sidebar" : "popup",
    onboardingCompleted: settings?.onboardingCompleted ?? Boolean(settings?.provider?.apiKey),
    provider,
    providerConfigs,
  };
}

export async function getStorageValue<T>(key: string, fallback: T): Promise<T> {
  if (!hasChromeStorage()) return fallback;

  return new Promise((resolve) => {
    chrome.storage.local.get(key, (result) => {
      if (chrome.runtime.lastError) {
        resolve(fallback);
        return;
      }
      resolve((result[key] as T | undefined) ?? fallback);
    });
  });
}

export async function setStorageValue<T>(key: string, value: T): Promise<void> {
  if (!hasChromeStorage()) return;

  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [key]: value }, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

export async function getSettings(): Promise<Settings> {
  const settings = await getStorageValue<Partial<Settings>>(STORAGE_KEYS.settings, DEFAULT_SETTINGS);
  return mergeSettings(settings);
}

export async function getLegacyClassificationPrompt(): Promise<string | undefined> {
  const { customPrompt } = await getSettings();
  if (typeof customPrompt !== "string") return undefined;
  const trimmed = customPrompt.trim();
  return trimmed && trimmed !== LEGACY_DEFAULT_CLASSIFY_PROMPT ? customPrompt : undefined;
}

export function saveSettings(settings: Settings): Promise<void> {
  return setStorageValue(STORAGE_KEYS.settings, mergeSettings(settings));
}

export async function getPendingRecommendations(): Promise<PendingRecommendation[]> {
  if (!hasChromeStorage()) return [];
  return new Promise((resolve, reject) => chrome.storage.local.get(STORAGE_KEYS.pendingRecommendations, (result) => {
    if (chrome.runtime.lastError) { reject(new Error("读取待归档建议失败，请重试")); return; }
    const value: unknown = result[STORAGE_KEYS.pendingRecommendations];
    if (value === undefined) { resolve([]); return; }
    if (!Array.isArray(value) || value.some((entry) => !entry || typeof entry.id !== "string" ||
      typeof entry.bookmarkId !== "string" || typeof entry.bookmarkTitle !== "string" || !Array.isArray(entry.suggestedFolderPath) ||
      entry.suggestedFolderPath.some((part: unknown) => typeof part !== "string"))) {
      reject(new Error("待归档建议格式异常，已保留原数据")); return;
    }
    resolve(value as PendingRecommendation[]);
  }));
}

export function savePendingRecommendations(recommendations: PendingRecommendation[]): Promise<void> {
  return setStorageValue(STORAGE_KEYS.pendingRecommendations, recommendations);
}

export function updatePendingRecommendations(
  update: (recommendations: PendingRecommendation[]) => PendingRecommendation[] | Promise<PendingRecommendation[]>
): Promise<PendingRecommendation[]> {
  return withStorageMutation("pending-recommendations", async () => {
    const current = await getPendingRecommendations();
    const next = await update(current);
    if (next !== current) await savePendingRecommendations(next);
    return next;
  });
}

export function whitelistFingerprint(entries: BookmarkWhitelistEntry[]) {
  return entries.map((entry) => entry.type + ":" + entry.id).sort().join("|");
}

export function getBookmarkWhitelist(): Promise<BookmarkWhitelistEntry[]> {
  if (!hasChromeStorage()) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(STORAGE_KEYS.bookmarkWhitelist, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error("读取白名单失败：" + chrome.runtime.lastError.message));
        return;
      }
      const entries = result[STORAGE_KEYS.bookmarkWhitelist] ?? [];
      if (!Array.isArray(entries) || entries.some((entry) =>
        !entry || (entry.type !== "bookmark" && entry.type !== "folder") || typeof entry.id !== "string"
      )) {
        reject(new Error("白名单数据无效，请先修复本地存储"));
        return;
      }
      resolve(entries as BookmarkWhitelistEntry[]);
    });
  });
}

export function saveBookmarkWhitelist(entries: BookmarkWhitelistEntry[]): Promise<void> {
  return setStorageValue(STORAGE_KEYS.bookmarkWhitelist, entries);
}

export function getIgnoredManualTaskBookmarkIds(): Promise<string[]> {
  return getStorageValue<string[]>(STORAGE_KEYS.ignoredManualTaskBookmarkIds, []);
}

export function saveIgnoredManualTaskBookmarkIds(bookmarkIds: string[]): Promise<void> {
  return setStorageValue(STORAGE_KEYS.ignoredManualTaskBookmarkIds, bookmarkIds);
}

export type BookmarkCheckIgnoreKey = "duplicateBookmarkIgnores" | "linkHealthBookmarkIgnores";

export async function getBookmarkCheckIgnores(kind: BookmarkCheckIgnoreKey): Promise<BookmarkUrlIdentity[]> {
  if (!hasChromeStorage()) return [];
  const key = STORAGE_KEYS[kind];
  const label = kind === "duplicateBookmarkIgnores" ? "重复检测" : "失效检测";
  return new Promise((resolve, reject) => chrome.storage.local.get(key, (result) => {
    if (chrome.runtime.lastError) {
      reject(new Error(`读取${label}忽略记录失败，请重试`));
      return;
    }
    const entries = result[key] ?? [];
    if (!Array.isArray(entries) || entries.some((entry) =>
      !entry || typeof entry.id !== "string" || typeof entry.url !== "string"
    )) {
      reject(new Error(`${label}忽略记录格式无效`));
      return;
    }
    resolve(entries);
  }));
}

export function updateBookmarkCheckIgnores(kind: BookmarkCheckIgnoreKey, bookmarks: BookmarkUrlIdentity[], ignore: boolean) {
  const key = STORAGE_KEYS[kind];
  return withStorageMutation(key, async () => {
    const entries = await getBookmarkCheckIgnores(kind);
    const urls = new Map(entries.map(({ id, url }) => [id, url]));
    for (const { id, url } of bookmarks) {
      if (ignore) urls.set(id, url);
      else if (urls.get(id) === url) urls.delete(id);
    }
    await setStorageValue(key, [...urls].map(([id, url]) => ({ id, url })));
  });
}

export function getDuplicateBookmarkIgnores() {
  return getBookmarkCheckIgnores("duplicateBookmarkIgnores");
}

export function updateDuplicateBookmarkIgnores(bookmarks: BookmarkUrlIdentity[], ignore: boolean) {
  return updateBookmarkCheckIgnores("duplicateBookmarkIgnores", bookmarks, ignore);
}

export async function getLinkHealthReport(): Promise<BookmarkLinkHealthReport | null> {
  if (!hasChromeStorage()) return null;
  const key = STORAGE_KEYS.linkHealthReport;
  return new Promise((resolve, reject) => chrome.storage.local.get(key, (result) => {
    if (chrome.runtime.lastError) {
      reject(new Error("读取链接检测报告失败，请重试"));
      return;
    }
    resolve(result[key] ?? null);
  }));
}

export function saveLinkHealthReport(report: BookmarkLinkHealthReport): Promise<void> {
  return setStorageValue(STORAGE_KEYS.linkHealthReport, report);
}

export function updateLinkHealthReport(update: (report: BookmarkLinkHealthReport | null) => BookmarkLinkHealthReport | null) {
  return withStorageMutation(STORAGE_KEYS.linkHealthReport, async () => {
    const report = await getLinkHealthReport();
    const next = update(report);
    if (next && next !== report) await saveLinkHealthReport(next);
    return next;
  });
}

export function withLinkHealthResultCounts(report: BookmarkLinkHealthReport): BookmarkLinkHealthReport {
  return {
    ...report,
    updatedAt: Date.now(),
    checkedCount: report.results.filter((result) => result.status !== "skipped").length,
    skippedCount: report.results.filter((result) => result.status === "skipped").length,
    brokenCount: report.results.filter((result) => result.status === "broken" || result.status === "invalid").length,
    suspiciousCount: report.results.filter((result) => result.status === "suspicious").length,
    temporaryFailedCount: report.results.filter((result) => result.status === "temporary_failed").length,
    invalidCount: report.results.filter((result) => result.status !== "ok" && result.status !== "skipped").length,
  };
}

export async function removeBookmarkFromLinkHealthReport(bookmarkId: string): Promise<BookmarkLinkHealthReport | null> {
  return updateLinkHealthReport((report) => {
    if (!report || report.status === "running") return report;
    const results = report.results.filter((result) => result.bookmarkId !== bookmarkId);
    return results.length === report.results.length ? report : withLinkHealthResultCounts({ ...report, results });
  });
}

export function getLastBackup(): Promise<BookmarkBackup | null> {
  return getStorageValue<BookmarkBackup | null>(STORAGE_KEYS.lastBackup, null);
}

export function saveLastBackup(backup: BookmarkBackup): Promise<void> {
  return setStorageValue(STORAGE_KEYS.lastBackup, backup);
}

export function getLastReport(): Promise<OrganizeReport | null> {
  return getReportHistory().then((reports) => reports[0] ?? null);
}

export function saveLastReport(report: OrganizeReport): Promise<void> {
  return saveReportToHistory(report);
}

function normalizeReport(report: OrganizeReport): OrganizeReport {
  return {
    ...report,
    kind: report.kind ?? (report.undone ? "undo" : "organize"),
  };
}

async function getLegacyLastReport(): Promise<OrganizeReport | null> {
  return getStorageValue<OrganizeReport | null>(STORAGE_KEYS.lastReport, null);
}

export async function getReportHistory(): Promise<OrganizeReport[]> {
  const reports = await getStorageValue<OrganizeReport[]>(STORAGE_KEYS.reportHistory, []);
  if (reports.length > 0) {
    return reports.map(normalizeReport).slice(0, REPORT_HISTORY_LIMIT);
  }

  const legacyReport = await getLegacyLastReport();
  if (!legacyReport) return [];

  const migratedReports = [normalizeReport(legacyReport)];
  await setStorageValue(STORAGE_KEYS.reportHistory, migratedReports);
  await setStorageValue(STORAGE_KEYS.lastReport, migratedReports[0]);
  return migratedReports;
}

export async function saveReportToHistory(report: OrganizeReport): Promise<void> {
  const normalizedReport = normalizeReport(report);
  const reports = await getReportHistory();
  const nextReports = [
    normalizedReport,
    ...reports.filter((item) => item.id !== normalizedReport.id),
  ].slice(0, REPORT_HISTORY_LIMIT);

  await Promise.all([
    setStorageValue(STORAGE_KEYS.reportHistory, nextReports),
    setStorageValue(STORAGE_KEYS.lastReport, normalizedReport),
  ]);
}

/**
 * 读取模型列表缓存。endpoint 保存完整模型列表 URL，仅在类型与 URL 都匹配且未过期时返回。
 * @param allowStale 为 true 时忽略过期时间（用于网络失败后的降级展示）
 */
export async function getModelCatalog(
  providerType: string,
  endpoint: string,
  options: { allowStale?: boolean } = {}
): Promise<ModelCatalogCache | null> {
  const cached = await getStorageValue<ModelCatalogCache | null>(STORAGE_KEYS.modelCatalog, null);
  if (!cached || !Array.isArray(cached.models)) return null;
  if (cached.providerType !== providerType || cached.endpoint !== endpoint) return null;
  if (!options.allowStale && Date.now() - cached.fetchedAt > MODEL_CATALOG_TTL_MS) return null;
  return cached;
}

export function saveModelCatalog(cache: ModelCatalogCache): Promise<void> {
  return setStorageValue(STORAGE_KEYS.modelCatalog, cache);
}

export function getPreviewPlan(): Promise<PreviewPlanCache | null> {
  return getStorageValue<PreviewPlanCache | null>(STORAGE_KEYS.previewPlan, null);
}

export function savePreviewPlan(previewPlan: PreviewPlanCache): Promise<void> {
  return setStorageValue(STORAGE_KEYS.previewPlan, previewPlan);
}

export async function clearPreviewPlan(): Promise<void> {
  if (!hasChromeStorage()) return;

  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(STORAGE_KEYS.previewPlan, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

export function getPreviewTask(): Promise<PreviewTaskCache | null> {
  return getStorageValue<PreviewTaskCache | null>(STORAGE_KEYS.previewTask, null);
}

export function savePreviewTask(previewTask: PreviewTaskCache): Promise<void> {
  return setStorageValue(STORAGE_KEYS.previewTask, previewTask);
}

export async function clearPreviewTask(): Promise<void> {
  if (!hasChromeStorage()) return;

  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(STORAGE_KEYS.previewTask, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

export async function getFolderHabitProfile(): Promise<FolderHabitProfile | null> {
  const [profile, entries] = await Promise.all([
    getStorageValue<FolderHabitProfile | null>(STORAGE_KEYS.folderHabitProfile, null),
    getBookmarkWhitelist(),
  ]);
  if (!profile) return null;
  if (!entries.length && profile.whitelistFingerprint === undefined) return profile;
  return profile.whitelistFingerprint === whitelistFingerprint(entries) ? profile : null;
}

// 本地安全校验读取持久记录；不会将失效画像作为 AI 提示使用。
export async function getStoredFolderHabitProfile(): Promise<FolderHabitProfile | null> {
  if (!hasChromeStorage()) return null;
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(STORAGE_KEYS.folderHabitProfile, (result) => {
      if (chrome.runtime.lastError) { reject(new Error("无法读取明确分类偏好，请重试")); return; }
      resolve((result[STORAGE_KEYS.folderHabitProfile] as FolderHabitProfile | undefined) ?? null);
    });
  });
}

export function saveFolderHabitProfile(profile: FolderHabitProfile): Promise<void> {
  return setStorageValue(STORAGE_KEYS.folderHabitProfile, profile);
}

export async function clearFolderHabitProfile(): Promise<void> {
  if (!hasChromeStorage()) return;

  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(STORAGE_KEYS.folderHabitProfile, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}
