import type {
  BookmarkForAI,
  BookmarkBackup,
  ClassificationResult,
  FailedMove,
  FolderHabitProfile,
  MovePlan,
  OrganizeReport,
  PendingRecommendation,
  OrganizeMode,
  PreviewTaskProgress,
  Settings,
  TokenUsage,
} from "../types";
import {
  type BrowserBookmarkNode,
  ensureFolderPath,
  getAllBookmarks,
  flattenBookmarkTree,
  getBookmarkTree,
  getBookmark,
  getDefaultBookmarkParentId,
  getBookmarkRootFolderIds,
  isBookmarkFolder,
  isFolderEmpty,
  isRootFolder,
  moveBookmark,
  normalizeFolderPath,
  removeFolder,
  sortFoldersAndAncestorsChildrenFoldersFirst,
} from "./bookmarks";
import {
  AI_DATA_AUTHORIZATION_REQUIRED_MESSAGE,
  classifyWithAI,
  isAIProviderAuthorized,
} from "./aiProvider";
import { hasRequiredHostPermission, HOST_PERMISSION_REQUIRED_MESSAGE } from "./hostPermissions";
import { enrichBookmarksWithPageMetadata } from "./pageMetadata";
import {
  LEGACY_UNCLASSIFIED_FOLDER_NAMES,
  UNCLASSIFIED_FOLDER_NAME,
  normalizeCategoryPath,
  sanitizeUrl,
  toBookmarkForAI,
} from "./rules";
import { getBookmarkTreeStats, saveBackupToHistory } from "./backups";
import {
  getLastBackup,
  getFolderHabitProfile,
  getStoredFolderHabitProfile,
  getSettings,
  saveLastBackup,
  saveReportToHistory,
  updatePendingRecommendations,
  getBookmarkWhitelist,
} from "./storage";
import {
  buildWhitelistIndex,
  filterAvailableBookmarks,
  getAvailableFolderPaths,
  getCurrentWhitelist,
  isProtectedTargetPath,
} from "./whitelist";

import { getFixedDomainRules, matchFixedDomainRule } from "./fixedRules";
import { upsertBatchImpressions } from "./semanticIndex";
import { getPreferenceConflict, getPreferenceFingerprint } from "./preferenceSafety";
import { classificationPolicyFingerprint, getPlanChangeReason } from "./previewSafety";

type PreviewProgressUpdate = Omit<PreviewTaskProgress, "startedAt" | "updatedAt">;
type PreviewProgressReporter = (progress: PreviewTaskProgress) => void | Promise<void>;

function findFolderPathById(tree: BrowserBookmarkNode[], targetId: string): string[] | null {
  const rootFolderIds = getBookmarkRootFolderIds(tree);

  function search(nodes: BrowserBookmarkNode[], path: string[]): string[] | null {
    for (const node of nodes) {
      const currentPath = isBookmarkFolder(node) && !isRootFolder(node.id, rootFolderIds)
        ? [...path, node.title]
        : path;

      if (node.id === targetId) {
        return currentPath;
      }
      if (node.children) {
        const result = search(node.children as BrowserBookmarkNode[], currentPath);
        if (result) return result;
      }
    }
    return null;
  }
  return search(tree, []);
}

function collectFolderPaths(
  tree: BrowserBookmarkNode[]
): Array<{ id: string; path: string[] }> {
  const folders: Array<{ id: string; path: string[] }> = [];
  const rootFolderIds = getBookmarkRootFolderIds(tree);

  function visit(nodes: BrowserBookmarkNode[], path: string[]) {
    for (const node of nodes) {
      if (!isBookmarkFolder(node)) continue;
      const isRoot = isRootFolder(node.id, rootFolderIds);
      const currentPath = isRoot ? path : [...path, node.title];
      if (!isRoot) {
        folders.push({ id: node.id, path: currentPath });
      }
      if (node.children) visit(node.children as BrowserBookmarkNode[], currentPath);
    }
  }

  visit(tree, []);
  return folders;
}

function fallbackResult(id: string, reason = "未能可靠分类"): ClassificationResult {
  return {
    id,
    category: UNCLASSIFIED_FOLDER_NAME,
    categoryPath: [UNCLASSIFIED_FOLDER_NAME],
    confidence: 0.5,
    reason,
    decision: "defer",
    source: "rule" as const,
  };
}

function classificationFailureReason(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (error instanceof SyntaxError || /JSON|Expected|Unexpected|unterminated|parse/i.test(message)) {
    return "AI 返回格式不完整，无法可靠分类";
  }
  return message || "AI 鍒嗙被澶辫触";
}

function createTokenUsage(): TokenUsage {
  return {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  };
}

function addTokenUsage(total: TokenUsage, usage: TokenUsage) {
  total.promptTokens += usage.promptTokens;
  total.completionTokens += usage.completionTokens;
  total.totalTokens += usage.totalTokens;
  total.requestCount = (total.requestCount ?? 0) + (usage.requestCount ?? 1);
  if (usage.cachedTokens !== undefined) {
    total.cachedTokens = (total.cachedTokens ?? 0) + usage.cachedTokens;
  }
}

function appendReason(...parts: Array<string | undefined>) {
  return parts.filter(Boolean).join("；");
}

function metadataReason(bookmark: BookmarkForAI) {
  if (!bookmark.metadata) return undefined;
  if (bookmark.metadata.available) return "已结合网页元数据";
  return `网页元数据不可用：${bookmark.metadata.reason ?? "抓取失败，已降级使用标题和 URL"}`;
}

function appendMetadataReasons(results: ClassificationResult[], bookmarks: BookmarkForAI[]) {
  const reasonById = new Map(
    bookmarks
      .map((bookmark) => [bookmark.id, metadataReason(bookmark)] as const)
      .filter(([, reason]) => Boolean(reason))
  );

  for (const result of results) {
    result.reason = appendReason(result.reason, reasonById.get(result.id));
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("整理任务已取消", "AbortError");
  }
}

function createProgressEmitter(
  onProgress?: PreviewProgressReporter,
  startedAt = Date.now()
) {
  return async (progress: PreviewProgressUpdate) => {
    try {
      await onProgress?.({
        ...progress,
        startedAt,
        updatedAt: Date.now(),
      });
    } catch {
      // 进度写入只影响 UI 状态，不应中断实际分类和预览生成。
    }
  };
}

async function prepareBookmarksForAI(
  batch: Awaited<ReturnType<typeof getAllBookmarks>>,
  sendFullUrl: boolean,
  organizeMode: OrganizeMode,
  signal?: AbortSignal
) {
  const aiBookmarks = batch.map((bookmark) => toBookmarkForAI(bookmark, sendFullUrl));
  return enrichBookmarksWithPageMetadata(aiBookmarks, batch, { sendFullUrl, mode: organizeMode, signal });
}

function isUnclassifiedFolderName(name?: string) {
  return Boolean(name && LEGACY_UNCLASSIFIED_FOLDER_NAMES.includes(name.trim()));
}

function isUnclassifiedResult(classification: ClassificationResult) {
  return classification.decision === "defer" ||
    classification.confidence < 0.55 ||
    isUnclassifiedFolderName(classification.categoryPath?.[0]);
}

function normalizePathForComparison(path: string[]) {
  return normalizeFolderPath(path, Math.max(1, path.length));
}

function isSameFolderPath(left: string[], right: string[]) {
  const safeLeft = normalizePathForComparison(left);
  const safeRight = normalizePathForComparison(right);
  return safeLeft.length === safeRight.length && safeLeft.every((part, index) => part === safeRight[index]);
}

function folderPathExists(folderPaths: string[][], targetPath: string[]) {
  return folderPaths.some((path) => isSameFolderPath(path, targetPath));
}

function buildUnclassifiedPath(
  bookmark: Awaited<ReturnType<typeof getAllBookmarks>>[number],
  settings: Settings
) {
  if (settings.unclassifiedHandling !== "preserveSourcePath") {
    return [UNCLASSIFIED_FOLDER_NAME];
  }

  const sourcePath = normalizeFolderPath(bookmark.path, Math.max(1, bookmark.path.length));
  if (!sourcePath.length) return [UNCLASSIFIED_FOLDER_NAME];

  return sourcePath;
}

function buildMovePlan(
  bookmark: Awaited<ReturnType<typeof getAllBookmarks>>[number],
  classification: ClassificationResult,
  settings: Settings,
  duplicateReason?: string
): MovePlan {
  const shouldUseUnclassifiedPath = isUnclassifiedResult(classification);
  const path = shouldUseUnclassifiedPath
    ? buildUnclassifiedPath(bookmark, settings)
    : normalizeCategoryPath(
        classification.categoryPath,
        settings.allowNestedFolders,
        settings.maxNestingLevel
      );
  const keepInPlace = shouldUseUnclassifiedPath &&
    settings.unclassifiedHandling === "preserveSourcePath";
  const lowConfidenceReason = classification.confidence < 0.55
    ? keepInPlace
      ? "置信度低于 55%，已保持原位置"
      : `置信度低于 55%，已暂放${UNCLASSIFIED_FOLDER_NAME}`
    : undefined;

  return {
    bookmarkId: bookmark.id,
    bookmarkTitle: bookmark.title,
    bookmarkUrl: bookmark.url,
    fromParentId: bookmark.parentId ?? "",
    fromIndex: bookmark.index,
    toFolderPath: path,
    confidence: classification.confidence,
    reason: appendReason(classification.reason, lowConfidenceReason, duplicateReason),
    source: classification.source,
    keepInPlace,
  };
}

function chunkBookmarks<T>(items: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function countBy<T>(items: T[], getKey: (item: T) => string | undefined) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function topKeys(counts: Map<string, number>, limit: number) {
  return new Set(
    [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
      .slice(0, Math.max(1, limit))
      .map(([key]) => key)
  );
}

function getProtectedTopLevelFolders(habitProfile?: FolderHabitProfile | null) {
  const folders = new Set<string>();
  for (const folder of habitProfile?.preferredTopLevelFolders ?? []) {
    const value = folder.trim();
    if (value) folders.add(value);
  }
  for (const rule of habitProfile?.folderRules ?? []) {
    const value = rule.folderPath[0]?.trim();
    if (value) folders.add(value);
  }
  return [...folders];
}

function compactClassificationResults(
  results: Map<string, ClassificationResult>,
  settings: Settings,
  habitProfile?: FolderHabitProfile | null
) {
  const validResults = [...results.values()].filter((result) => {
    const first = result.categoryPath?.[0];
    return first && !isUnclassifiedFolderName(first);
  });
  const topLevelCounts = countBy(validResults, (result) => result.categoryPath?.[0]);
  const hasTopLevelOverflow = topLevelCounts.size > settings.maxTopLevelFolders;
  const protectedTopLevels = getProtectedTopLevelFolders(habitProfile).filter((folder) => topLevelCounts.has(folder));
  const allowedTopLevels = topKeys(
    topLevelCounts,
    hasTopLevelOverflow && settings.maxTopLevelFolders > 1
      ? settings.maxTopLevelFolders - 1
      : settings.maxTopLevelFolders
  );
  for (const folder of protectedTopLevels.slice(0, Math.max(1, settings.maxTopLevelFolders - 1))) {
    allowedTopLevels.add(folder);
  }
  while (allowedTopLevels.size > Math.max(1, settings.maxTopLevelFolders - 1) && hasTopLevelOverflow) {
    const removable = [...allowedTopLevels].reverse().find((folder) => !protectedTopLevels.includes(folder));
    if (!removable) break;
    allowedTopLevels.delete(removable);
  }
  const overflowTopLevel = settings.maxTopLevelFolders > 1 ? "其他" : [...allowedTopLevels][0] ?? "其他";

  for (const result of validResults) {
    const first = result.categoryPath?.[0];
    if (!first || allowedTopLevels.has(first)) continue;
    result.categoryPath = [overflowTopLevel];
    result.category = overflowTopLevel;
    result.reason = [result.reason, "长尾分类已合并，避免创建过多一级文件夹"].filter(Boolean).join("；");
  }

  if (!settings.allowNestedFolders || settings.maxNestingLevel < 2 || settings.maxSubfoldersPerFolder <= 0) {
    for (const result of results.values()) {
      if (!result.categoryPath?.length) continue;
      result.categoryPath = [result.categoryPath[0]];
      result.category = result.categoryPath[0];
    }
    return;
  }

  const grouped = new Map<string, ClassificationResult[]>();
  for (const result of results.values()) {
    const first = result.categoryPath?.[0];
    const second = result.categoryPath?.[1];
    if (!first || !second) continue;
    if (!grouped.has(first)) grouped.set(first, []);
    grouped.get(first)?.push(result);
  }

  for (const [first, group] of grouped) {
    const subCounts = countBy(group, (result) => result.categoryPath?.[1]);
    const allowedSubfolders = topKeys(subCounts, settings.maxSubfoldersPerFolder);

    for (const result of group) {
      const second = result.categoryPath?.[1];
      if (!second || allowedSubfolders.has(second)) continue;
      result.categoryPath = [first];
      result.category = first;
      result.reason = [result.reason, "细分子类已合并到父文件夹，减少整理负担"].filter(Boolean).join("；");
    }
  }
}

function extractCategoryScheme(results: Map<string, ClassificationResult>) {
  const topLevelSet = new Set<string>();
  for (const result of results.values()) {
    const first = result.categoryPath?.[0];
    if (first && !isUnclassifiedFolderName(first)) {
      topLevelSet.add(first);
    }
  }
  return [...topLevelSet];
}

export async function generateMovePlans(): Promise<MovePlan[]> {
  const bookmarks = await getAllBookmarks();
  const urlBookmarks = bookmarks.filter((bookmark) => bookmark.url);
  return generateMovePlansForBookmarks(urlBookmarks);
}

export async function generateMovePlansForBookmarks(
  urlBookmarks: Awaited<ReturnType<typeof getAllBookmarks>>
): Promise<MovePlan[]> {
  const result = await generateMovePlanPreviewForBookmarks(urlBookmarks);
  return result.movePlans;
}

export async function generateMovePlanPreviewForBookmarks(
  urlBookmarks: Awaited<ReturnType<typeof getAllBookmarks>>,
  organizeMode: OrganizeMode = "quick",
  options: { signal?: AbortSignal; onProgress?: PreviewProgressReporter; progressStartedAt?: number; model?: string } = {}
): Promise<{ movePlans: MovePlan[]; tokenUsage?: TokenUsage }> {
  const [settings, habitProfile, folderTree, whitelistEntries, fixedRules, preferenceProfile] = await Promise.all([
    getSettings(),
    getFolderHabitProfile(),
    getBookmarkTree(),
    getBookmarkWhitelist(),
    getFixedDomainRules(),
    getStoredFolderHabitProfile(),
  ]);
  const whitelist = buildWhitelistIndex(folderTree, whitelistEntries);
  urlBookmarks = filterAvailableBookmarks(urlBookmarks, whitelist);
  const existingFolderPaths = getAvailableFolderPaths(folderTree, whitelist);
  const provider = options.model?.trim()
    ? { ...settings.provider, model: options.model.trim() }
    : settings.provider;
  const hasHostPermission = await hasRequiredHostPermission();
  const canUseAI = isAIProviderAuthorized(provider) && hasHostPermission;
  const aiUnavailableReason = !provider.apiKey
    ? "未配置 API Key，无法调用 AI"
    : !isAIProviderAuthorized(provider)
      ? AI_DATA_AUTHORIZATION_REQUIRED_MESSAGE
      : HOST_PERMISSION_REQUIRED_MESSAGE;
  const results = new Map<string, ClassificationResult>();
  const failureReasons = new Map<string, string>();
  const tokenUsage = createTokenUsage();
  const emitProgress = createProgressEmitter(options.onProgress, options.progressStartedAt);
  let completedBatches = 0;
  let processedBookmarks = 0;
  let totalBatches = 0;

  const reportProgress = async (phase: PreviewTaskProgress["phase"], currentBatchSize?: number) => {
    await emitProgress({
      phase,
      completedBatches,
      totalBatches,
      processedBookmarks,
      totalBookmarks: urlBookmarks.length,
      currentBatchSize,
    });
  };

  if (urlBookmarks.length && canUseAI) {
    // 阶段一：采样首次分类，建立统一分类体系
    const sampleSize = Math.min(30, urlBookmarks.length);
    const sample = urlBookmarks.slice(0, sampleSize);
    const restBookmarks = urlBookmarks.slice(sampleSize);
    const sampleBatches = chunkBookmarks(sample, 20);
    const restBatches = chunkBookmarks(restBookmarks, 20);
    let existingCategories: string[] = [];
    totalBatches = sampleBatches.length + restBatches.length;

    const classifyBatch = async (batch: typeof urlBookmarks, existingCategoriesForBatch?: string[]) => {
      throwIfAborted(options.signal);
      await reportProgress("preparing", batch.length);
      const aiBookmarks = await prepareBookmarksForAI(batch, settings.sendFullUrl, organizeMode, options.signal);
      throwIfAborted(options.signal);
      try {
        const requestedIds = new Set(batch.map((b) => b.id));
        const aiResults = await classifyWithAI(provider, aiBookmarks, {
          allowNestedFolders: settings.allowNestedFolders,
          maxTopLevelFolders: settings.maxTopLevelFolders,
          maxSubfoldersPerFolder: settings.maxSubfoldersPerFolder,
          habitProfile,
          customPrompt: settings.customPrompt,
          existingCategories: existingCategoriesForBatch?.length ? existingCategoriesForBatch : undefined,
          existingFolderPaths,
          signal: options.signal,
          onTokenUsage: (usage) => addTokenUsage(tokenUsage, usage),
          onStage: (stage) => reportProgress(stage, batch.length),
        });
        throwIfAborted(options.signal);
        const bookmarkById = new Map(batch.map((bookmark) => [bookmark.id, bookmark]));
        // 只要 AI 成功返回建议就建立印象索引，不等待用户确认移动。
        await upsertBatchImpressions(aiResults.flatMap((result) => {
          const bookmark = bookmarkById.get(result.id);
          if (!bookmark?.url || !requestedIds.has(result.id)) return [];
          return [{
            url: bookmark.url,
            bookmarkId: bookmark.id,
            keywords: result.keywords,
            summary: result.reason,
            folderSnapshot: result.categoryPath?.length ? result.categoryPath.join(" / ") : undefined,
            source: "ai_organize" as const,
          }];
        })).catch(() => undefined);
        appendMetadataReasons(aiResults, aiBookmarks);
        for (const result of aiResults) {
          if (requestedIds.has(result.id)) results.set(result.id, result);
        }

        const metadataReasons = new Map(aiBookmarks.map((bookmark) => [bookmark.id, metadataReason(bookmark)]));
        for (const b of batch) {
          if (!requestedIds.has(b.id)) continue;
          if (!results.has(b.id)) {
            failureReasons.set(b.id, appendReason("AI 未返回此书签的分类结果", metadataReasons.get(b.id)));
          }
        }
      } catch (error) {
        throwIfAborted(options.signal);
        const reason = classificationFailureReason(error);
        const metadataReasons = new Map(aiBookmarks.map((bookmark) => [bookmark.id, metadataReason(bookmark)]));
        for (const b of batch) failureReasons.set(b.id, appendReason(reason, metadataReasons.get(b.id)));
      }

      completedBatches += 1;
      processedBookmarks += batch.length;
      await reportProgress("parsing_results");
    };

    // 先分类采样
    for (const batch of sampleBatches) {
      await classifyBatch(batch);
    }

    // 提取已有的分类体系
    existingCategories = extractCategoryScheme(results);

    // 阶段二：用已有分类体系约束后续批次
    for (const batch of restBatches) {
      await classifyBatch(batch, existingCategories);
    }
  } else if (urlBookmarks.length) {
    for (const bookmark of urlBookmarks) {
      failureReasons.set(bookmark.id, aiUnavailableReason);
    }
  }

  if (!canUseAI) processedBookmarks = urlBookmarks.length;
  await reportProgress("generating_preview");
  compactClassificationResults(results, settings, habitProfile);

  const seenUrls = new Map<string, string>();

  const movePlans = urlBookmarks.map((bookmark) => {
    const normalizedUrl = bookmark.url ? sanitizeUrl(bookmark.url) : "";
    const firstSameUrl = normalizedUrl ? seenUrls.get(normalizedUrl) : undefined;
    if (normalizedUrl && !firstSameUrl) seenUrls.set(normalizedUrl, bookmark.title);

    const duplicateReason = firstSameUrl ? `可能与「${firstSameUrl}」重复` : undefined;
    const plan = buildMovePlan(
      bookmark,
      results.get(bookmark.id) ?? fallbackResult(bookmark.id, failureReasons.get(bookmark.id) || undefined),
      settings,
      duplicateReason
    );
    if (isProtectedTargetPath(plan.toFolderPath, folderTree, whitelist)) {
      return { ...plan, keepInPlace: true, reason: "目标文件夹在白名单中，已保持原位" };
    }
    const snapshot = { ...plan, sourceFolderPath: bookmark.path,
      expectedTargetId: collectFolderPaths(folderTree).find((folder) => JSON.stringify(folder.path) === JSON.stringify(plan.toFolderPath))?.id ?? null,
      policyFingerprint: classificationPolicyFingerprint(settings),
    };
    return { ...snapshot, preferenceFingerprint: getPreferenceFingerprint(snapshot, preferenceProfile, fixedRules) };
  });

  return {
    movePlans,
    tokenUsage: tokenUsage.totalTokens > 0 ? tokenUsage : undefined,
  };
}

function uniqueFolderCount(plans: MovePlan[]) {
  return new Set(
    plans.map((plan) => normalizeFolderPath(plan.toFolderPath, Math.max(1, plan.toFolderPath.length)).join("/"))
  ).size;
}

function privacySummary(settings: Settings) {
  return [
    settings.sendFullUrl
      ? "已按设置允许向 AI 发送完整 URL"
      : "默认仅向 AI 发送去除 query/hash 后的 URL",
    "会向 AI 发送现有文件夹路径名称，用于优先复用目录并避免同义目录",
    "浏览历史不会发送给 AI",
    "API Key 仅保存到 chrome.storage.local",
    "整理前已保存完整书签备份",
  ];
}

async function saveBackupHistoryBestEffort(backup: BookmarkBackup) {
  try {
    await saveBackupToHistory(backup);
  } catch {
    // 整理前的 lastBackup 是撤销所需的关键保护点；历史列表写入失败不应阻断整理流程。
  }
}

async function cleanupEmptyFolders(folderIds: Set<string>): Promise<number> {
  let removedCount = 0;

  // 按层级深度排序：先处理深层文件夹，再处理浅层
  // 通过获取每个文件夹的信息来确定深度
  const foldersWithDepth: Array<{ id: string; depth: number }> = [];

  for (const id of folderIds) {
    let depth = 0;
    let currentId: string | undefined = id;
    while (currentId && !isRootFolder(currentId)) {
      const folder = await getBookmark(currentId);
      if (!folder || !isBookmarkFolder(folder as BrowserBookmarkNode)) break;
      currentId = folder.parentId;
      depth += 1;
    }
    foldersWithDepth.push({ id, depth });
  }

  // 按深度降序排列，深层文件夹先处理
  foldersWithDepth.sort((a, b) => b.depth - a.depth);

  const processed = new Set<string>();

  for (const { id } of foldersWithDepth) {
    if (processed.has(id) || isRootFolder(id)) continue;

    try {
      const folder = await getBookmark(id);
      if (!folder || !isBookmarkFolder(folder as BrowserBookmarkNode)) continue;
      if (await isFolderEmpty(id)) {
        await removeFolder(id);
        removedCount++;
        processed.add(id);

        // 父文件夹可能也变空了，加入待检查队列
        if (folder?.parentId && !isRootFolder(folder.parentId)) {
          folderIds.add(folder.parentId);
        }
      }
    } catch {
      // 删除失败（可能文件夹已不存在或有其他问题），忽略
    }
  }

  return removedCount;
}

async function cleanupAllEmptyFolders(): Promise<number> {
  const folders = await findAllFolderSnapshots();
  return cleanupEmptyFolders(new Set(folders.map((folder) => folder.id)));
}

async function findAllFolderIds(): Promise<Set<string>> {
  const tree = await getBookmarkTree();
  const folderIds = new Set<string>();

  const rootFolderIds = getBookmarkRootFolderIds(tree);

  function collectFolders(nodes: BrowserBookmarkNode[]) {
    for (const node of nodes) {
      if (isBookmarkFolder(node) && node.id && !isRootFolder(node.id, rootFolderIds)) {
        folderIds.add(node.id);
      }
      if (node.children) {
        collectFolders(node.children as BrowserBookmarkNode[]);
      }
    }
  }

  collectFolders(tree);
  return folderIds;
}

async function findAllFolderSnapshots(): Promise<Array<{ id: string; path: string[] }>> {
  return collectFolderPaths(await getBookmarkTree());
}

export async function executeMovePlans(
  plans: MovePlan[],
  tokenUsage?: TokenUsage,
  options: { cleanupAllEmptyFolders?: boolean; reportKind?: OrganizeReport["kind"]; model?: string } = {}
): Promise<OrganizeReport> {
  const [tree, settings] = await Promise.all([getBookmarkTree(), getSettings()]);
  plans = [...new Map(plans.map((plan) => [plan.bookmarkId, plan])).values()];
  const effectivePlans: MovePlan[] = plans.map((plan) => ({ ...plan,
    executionStatus: plan.keepInPlace ? "kept" : "unchanged",
    executedTargetParentId: undefined,
  }));
  const backupStats = getBookmarkTreeStats(tree);

  // 记录执行前的文件夹
  const foldersBefore = await findAllFolderIds();
  const backup: BookmarkBackup = {
    id: `backup-${Date.now()}`,
    kind: "organize",
    createdAt: Date.now(),
    tree,
    ...backupStats,
    movePlan: effectivePlans,
  };

  await saveLastBackup(backup);
  await saveBackupHistoryBestEffort(backup);

  const failedItems: FailedMove[] = [];
  let movedCount = 0;
  const sourceFolderIds = new Set<string>();
  const affectedFolderIds = new Set<string>();

  for (const [planIndex, plan] of plans.entries()) {
    if (plan.keepInPlace) continue;
    try {
      const currentProtection = await getCurrentWhitelist();
      const nodes = flattenBookmarkTree(currentProtection.tree);
      const [liveSettings, liveProfile, liveRules] = await Promise.all([getSettings(), getStoredFolderHabitProfile(), getFixedDomainRules()]);
      const changeReason = getPlanChangeReason(plan, nodes.find((node) => node.id === plan.bookmarkId), nodes.filter((node) => node.type === "folder"), liveSettings, liveProfile, liveRules);
      if (changeReason) throw new Error(changeReason);
      if (plan.preferenceFingerprint === undefined && getPreferenceConflict(plan, liveProfile, liveRules)) {
        throw new Error("旧建议与明确偏好冲突，请重新审核或手动指定目录");
      }
      const protectionReason = currentProtection.index.reasonById.get(plan.bookmarkId);
      if (protectionReason || isProtectedTargetPath(plan.toFolderPath, currentProtection.tree, currentProtection.index)) {
        effectivePlans[planIndex] = {
          ...plan,
          keepInPlace: true,
          executionStatus: "failed",
          reason: protectionReason ?? "目标文件夹在白名单中，已保持原位",
        };
        failedItems.push({ bookmarkId: plan.bookmarkId, bookmarkTitle: plan.bookmarkTitle, reason: protectionReason ?? "目标目录已受保护，未执行" });
        continue;
      }
      const parentId = await ensureFolderPath(
        plan.toFolderPath,
        Math.max(settings.maxNestingLevel, plan.toFolderPath.length)
      );
      if (parentId === plan.fromParentId) {
        affectedFolderIds.add(parentId);
        continue;
      }
      // 先持久化本项的目标，页面中断时仍可依据真实位置安全撤销。
      effectivePlans[planIndex] = { ...plan, executionStatus: "pending", executedTargetParentId: parentId };
      await saveLastBackup({ ...backup, movePlan: effectivePlans });
      await moveBookmark(plan.bookmarkId, parentId);
      effectivePlans[planIndex] = { ...plan, executionStatus: "moved", executedTargetParentId: parentId };
      movedCount += 1;
      affectedFolderIds.add(parentId);
      if (plan.fromParentId) {
        sourceFolderIds.add(plan.fromParentId);
        affectedFolderIds.add(plan.fromParentId);
      }
    } catch (error) {
      if (effectivePlans[planIndex].executionStatus !== "moved") {
        effectivePlans[planIndex] = { ...plan, executionStatus: "failed" };
      }
      failedItems.push({
        bookmarkId: plan.bookmarkId,
        bookmarkTitle: plan.bookmarkTitle,
        reason: error instanceof Error ? error.message : "移动失败",
      });
    }
  }

  // 用户确认后把最终目录同步进印象索引；手动调整过的书签额外追加目录词。
  await upsertBatchImpressions(effectivePlans.flatMap((plan) => {
    if (!plan.bookmarkUrl || plan.executionStatus === "failed") return [];
    return [{
      url: plan.bookmarkUrl,
      bookmarkId: plan.bookmarkId,
      keywords: plan.source === "manual" ? plan.toFolderPath : undefined,
      folderSnapshot: plan.toFolderPath.length ? plan.toFolderPath.join(" / ") : undefined,
      source: plan.source === "manual" ? "user_edit" as const : "ai_organize" as const,
    }];
  })).catch(() => undefined);

  // 清理源文件夹中变空的
  let removedFolders = 0;
  if (sourceFolderIds.size > 0) {
    removedFolders = await cleanupEmptyFolders(sourceFolderIds);
  }

  // 清理新建的目标文件夹中为空的（可能是移动失败导致的）
  const foldersAfterMove = await findAllFolderSnapshots();
  const createdTargetFolderIds = new Set(
    foldersAfterMove.filter((folder) => !foldersBefore.has(folder.id)).map((folder) => folder.id)
  );
  if (createdTargetFolderIds.size > 0) {
    removedFolders += await cleanupEmptyFolders(createdTargetFolderIds);
  }
  const createdTargetFolders = (await findAllFolderSnapshots()).filter(
    (folder) => !foldersBefore.has(folder.id)
  );
  const completedBackup = { ...backup, createdTargetFolders };
  await saveLastBackup(completedBackup);
  await saveBackupHistoryBestEffort(completedBackup);

  if (options.cleanupAllEmptyFolders) {
    removedFolders += await cleanupAllEmptyFolders();
  }
  await sortFoldersAndAncestorsChildrenFoldersFirst([...affectedFolderIds]);

  const report: OrganizeReport = {
    id: `report-${Date.now()}`,
    kind: options.reportKind ?? "organize",
    createdAt: Date.now(),
    movedCount,
    folderCount: uniqueFolderCount(effectivePlans.filter((plan) => !plan.keepInPlace)),
    keptCount: effectivePlans.filter((plan) => plan.executionStatus === "kept" || plan.executionStatus === "unchanged").length,
    createdFolderCount: createdTargetFolders.length,
    reusedFolderCount: new Set(effectivePlans.filter((plan) => !plan.keepInPlace && !failedItems.some((item) => item.bookmarkId === plan.bookmarkId)).map((plan) => JSON.stringify(plan.toFolderPath)).filter((path) => !createdTargetFolders.some((folder) => JSON.stringify(folder.path) === path))).size,
    removedFolders,
    failedItems,
    movePlan: effectivePlans,
    privacySummary: privacySummary(settings),
    ...(tokenUsage
      ? { model: (options.model?.trim() || settings.provider.model?.trim()) || undefined }
      : options.model?.trim()
        ? { model: options.model.trim() }
        : {}),
    tokenUsage,
  };

  await saveReportToHistory(report);
  return report;
}

export async function undoLastOrganize(): Promise<OrganizeReport | null> {
  const backup = await getLastBackup();
  if (!backup) return null;
  const movePlan = backup.movePlan ?? [];
  if (movePlan.length === 0) return null;

  const failedItems: FailedMove[] = [];
  let movedCount = 0;

  for (const plan of movePlan) {
    if (plan.keepInPlace || (plan.executionStatus && plan.executionStatus !== "moved" && plan.executionStatus !== "pending")) continue;
    try {
      const currentBookmark = await getBookmark(plan.bookmarkId);
      if (!currentBookmark) throw new Error("书签已不存在，无法撤销");
      if (currentBookmark.title !== plan.bookmarkTitle || currentBookmark.url !== plan.bookmarkUrl) {
        throw new Error("书签标题或 URL 已变化，未撤销用户后续修改");
      }
      if (currentBookmark.parentId === plan.fromParentId) continue;
      if (plan.executedTargetParentId && currentBookmark.parentId !== plan.executedTargetParentId) {
        throw new Error("书签已被再次移动，未撤销用户后续修改");
      }
      if (!plan.executedTargetParentId) {
        const currentPath = findFolderPathById(await getBookmarkTree(), currentBookmark.parentId ?? "");
        if (!currentPath || !isSameFolderPath(currentPath, plan.toFolderPath)) {
          throw new Error("书签已离开原整理目标，未执行旧记录撤销");
        }
      }
      let targetParentId = plan.fromParentId;
      // 检查原文件夹是否仍然存在（可能被清理逻辑删除了）
      const existing = await getBookmark(targetParentId);
      if (!existing) {
        const folderPath = findFolderPathById(backup.tree, targetParentId);
        if (folderPath && folderPath.length > 0) {
          targetParentId = await ensureFolderPath(folderPath);
        } else {
          // 无法恢复原文件夹时，回退到当前浏览器可写入的默认书签根目录。
          targetParentId = await getDefaultBookmarkParentId();
        }
      }
      // 不指定 index，让书签添加到文件夹末尾，避免 Index out of bounds
      if (currentBookmark?.parentId === targetParentId) {
        continue;
      }
      await moveBookmark(plan.bookmarkId, targetParentId, undefined, true);
      movedCount += 1;
    } catch (error) {
      failedItems.push({
        bookmarkId: plan.bookmarkId,
        bookmarkTitle: plan.bookmarkTitle,
        reason: error instanceof Error ? error.message : "撤销失败",
      });
    }
  }

  const removedFolders = await cleanupEmptyFolders(new Set((backup.createdTargetFolders ?? []).map((folder) => folder.id)));

  const report: OrganizeReport = {
    id: `undo-${Date.now()}`,
    kind: "undo",
    createdAt: Date.now(),
    movedCount,
    folderCount: uniqueFolderCount(movePlan),
    removedFolders,
    failedItems,
    movePlan,
    privacySummary: ["已按最近一次备份尝试移回原文件夹；不会恢复文件夹内的原有排序"],
    undone: true,
  };

  await saveReportToHistory(report);
  return report;
}

export async function reapplyLastOrganize(): Promise<OrganizeReport | null> {
  const backup = await getLastBackup();
  if (!backup) return null;
  const movePlan = backup.movePlan ?? [];
  if (movePlan.length === 0) return null;

  const current = await getAllBookmarks();
  const reapplyPlans = movePlan.map((plan) => {
    const bookmark = current.find((item) => item.id === plan.bookmarkId);
    const originalPath = plan.sourceFolderPath ?? findFolderPathById(backup.tree, plan.fromParentId);
    const atOriginalPath = bookmark && originalPath && isSameFolderPath(bookmark.path, originalPath);
    return bookmark && atOriginalPath ? { ...plan, fromParentId: bookmark.parentId ?? "", sourceFolderPath: originalPath,
      keepInPlace: plan.keepInPlace || Boolean(plan.executionStatus && plan.executionStatus !== "moved") } : plan;
  });
  return executeMovePlans(reapplyPlans, undefined, {
    reportKind: "reapply",
  });
}

async function createPendingRecommendationInternal(bookmark: chrome.bookmarks.BookmarkTreeNode) {
  if (!bookmark.url) return null;

  const [settings, currentBookmark, tree, habitProfile] = await Promise.all([
    getSettings(),
    getBookmark(bookmark.id),
    getBookmarkTree(),
    getFolderHabitProfile(),
  ]);
  if (!currentBookmark?.url) return null;
  const initialWhitelist = buildWhitelistIndex(tree, await getBookmarkWhitelist());
  if (initialWhitelist.protectedBookmarkIds.has(bookmark.id)) return null;

  const currentFolderPath = currentBookmark.parentId
    ? findFolderPathById(tree, currentBookmark.parentId)?.filter(Boolean) ?? []
    : [];
  const existingFolderPaths = getAvailableFolderPaths(tree, initialWhitelist);
  const bookmarkNode = {
    id: currentBookmark.id,
    parentId: currentBookmark.parentId,
    title: currentBookmark.title,
    url: currentBookmark.url,
    path: currentFolderPath,
    type: "url" as const,
  };

  let classification = fallbackResult(bookmark.id, "分类依据不足，需要手动判断");
  let runtimeError: Pick<PendingRecommendation, "errorCode" | "reason"> | null = null;

  const fixed = await matchFixedDomainRule(currentBookmark.url);
  if (fixed) {
    classification = fixed.invalid || (!settings.allowNestedFolders && fixed.rule.folderPath.length > 1) || fixed.rule.folderPath.length > settings.maxNestingLevel ? fallbackResult(bookmark.id, "固定规则目录已变化或受保护，请重新指定目录") : {
      id: bookmark.id, category: fixed.rule.folderPath.join(" / "), categoryPath: fixed.rule.folderPath,
      confidence: 1, source: "rule", decision: "existing_folder", reason: "使用你明确固定的域名规则（未调用 AI）",
    };
  } else if (!settings.provider.apiKey) {
    runtimeError = {
      errorCode: "missing_api_key",
      reason: "未配置 API Key，尚未进行内容分类。请完成 AI 设置后重试。",
    };
  } else if (!isAIProviderAuthorized(settings.provider)) {
    runtimeError = {
      errorCode: "ai_not_authorized",
      reason: AI_DATA_AUTHORIZATION_REQUIRED_MESSAGE,
    };
  } else if (!(await hasRequiredHostPermission())) {
    runtimeError = {
      errorCode: "host_permission",
      reason: HOST_PERMISSION_REQUIRED_MESSAGE + " 请从推荐页点击重试并允许授权。",
    };
  } else {
    let aiBookmark: BookmarkForAI | undefined;
    try {
      [aiBookmark] = await prepareBookmarksForAI([bookmarkNode], settings.sendFullUrl, "quick");
      const [aiResult] = await classifyWithAI(settings.provider, [aiBookmark], {
        allowNestedFolders: settings.allowNestedFolders,
        maxTopLevelFolders: settings.maxTopLevelFolders,
        maxSubfoldersPerFolder: settings.maxSubfoldersPerFolder,
        habitProfile,
        customPrompt: settings.customPrompt,
        existingFolderPaths,
      });
      if (!aiResult) {
        runtimeError = {
          errorCode: "invalid_response",
          reason: "AI 未返回此书签的有效分类结果，请重试。",
        };
      } else {
        aiResult.reason = appendReason(aiResult.reason, metadataReason(aiBookmark));
        classification = aiResult;
        await upsertBatchImpressions([{
          url: currentBookmark.url,
          bookmarkId: currentBookmark.id,
          keywords: aiResult.keywords,
          summary: aiResult.reason,
          folderSnapshot: aiResult.categoryPath?.length ? aiResult.categoryPath.join(" / ") : undefined,
          source: "ai_recommend",
        }]).catch(() => undefined);
      }
    } catch (error) {
      const reason = classificationFailureReason(error);
      runtimeError = {
        errorCode: /格式|JSON|解析/.test(reason) ? "invalid_response" : "provider_error",
        reason: appendReason(reason, aiBookmark ? metadataReason(aiBookmark) : undefined, "书签已保持原位，可稍后重试"),
      };
    }
  }

  const latestBookmark = await getBookmark(currentBookmark.id);
  if (!latestBookmark?.url) return null;
  const latestProtection = await getCurrentWhitelist();
  const latestTree = latestProtection.tree;
  if (latestProtection.index.protectedBookmarkIds.has(latestBookmark.id)) return null;
  const latestFolderPath = latestBookmark.parentId
    ? findFolderPathById(latestTree, latestBookmark.parentId)?.filter(Boolean) ?? currentFolderPath
    : currentFolderPath;
  const latestFolderPaths = getAvailableFolderPaths(latestTree, latestProtection.index);
  if (latestBookmark.title !== currentBookmark.title || latestBookmark.url !== currentBookmark.url || latestBookmark.parentId !== currentBookmark.parentId || !isSameFolderPath(currentFolderPath, latestFolderPath)) {
    classification = fallbackResult(bookmark.id, "分类期间书签已变化，请重新判断");
    runtimeError = null;
  }

  let kind: PendingRecommendation["kind"];
  let suggestedFolderPath: string[] = [];
  let reason = classification.reason;

  if (runtimeError) {
    kind = "error";
    reason = runtimeError.reason;
  } else if (isUnclassifiedResult(classification)) {
    kind = "manual_review";
    reason = appendReason(
      classification.reason,
      classification.confidence < 0.55 ? "分类依据置信度低于 55%" : undefined,
      "内容或用途仍不明确，已保持原位"
    );
  } else {
    suggestedFolderPath = normalizeCategoryPath(
      classification.categoryPath,
      settings.allowNestedFolders,
      settings.maxNestingLevel
    );

    if (isProtectedTargetPath(suggestedFolderPath, latestTree, latestProtection.index)) return null;

    if (isSameFolderPath(latestFolderPath, suggestedFolderPath)) {
      await updatePendingRecommendations((recommendations) =>
        recommendations.filter((item) => item.bookmarkId !== latestBookmark.id)
      );
      return null;
    }

    const targetExists = folderPathExists(latestFolderPaths, suggestedFolderPath);
    kind = targetExists ? "move" : "create_folder";
    if (!targetExists) {
      reason = appendReason(
        classification.reason,
        "内容可判断，但现有目录没有对应路径；接受后将创建该目录再归档"
      );
    }
  }

  const recommendation: PendingRecommendation = {
    id: "rec-" + Date.now() + "-" + latestBookmark.id,
    bookmarkId: latestBookmark.id,
    bookmarkTitle: latestBookmark.title,
    bookmarkUrl: latestBookmark.url,
    createdAt: Date.now(),
    suggestedFolderPath,
    currentFolderPath: latestFolderPath,
    sourceParentId: latestBookmark.parentId,
    source: classification.source,
    expectedTargetId: collectFolderPaths(latestTree).find((folder) => JSON.stringify(folder.path) === JSON.stringify(suggestedFolderPath))?.id,
    confidence: classification.confidence,
    reason,
    kind,
    errorCode: runtimeError?.errorCode,
  };
  const [currentProfile, currentRules] = await Promise.all([getStoredFolderHabitProfile(), getFixedDomainRules()]);
  const preferencePlan = { bookmarkUrl: recommendation.bookmarkUrl, toFolderPath: suggestedFolderPath,
    expectedTargetId: recommendation.expectedTargetId, source: recommendation.source };
  const conflict = getPreferenceConflict(preferencePlan, currentProfile, currentRules);
  recommendation.preferenceFingerprint = getPreferenceFingerprint(preferencePlan, currentProfile, currentRules);
  recommendation.requiresIndividualReview = Boolean(conflict);
  if (conflict) recommendation.reason = appendReason(recommendation.reason, conflict);

  const matchesRecommendationSource = (candidate: typeof latestBookmark | null) =>
    candidate?.url && candidate.url === latestBookmark.url && candidate.title === latestBookmark.title &&
    candidate.parentId === latestBookmark.parentId;
  const savedRecommendations = await updatePendingRecommendations(async (recommendations) => {
    if (!matchesRecommendationSource(await getBookmark(latestBookmark.id))) return recommendations;
    return [recommendation, ...recommendations.filter((item) => item.bookmarkId !== latestBookmark.id)];
  });
  if (!savedRecommendations.includes(recommendation)) return null;

  const savedBookmark = await getBookmark(latestBookmark.id);
  const savedProtection = await getCurrentWhitelist();
  const savedFolderPath = savedBookmark?.parentId
    ? findFolderPathById(savedProtection.tree, savedBookmark.parentId)
    : [];
  if (!matchesRecommendationSource(savedBookmark) || !savedFolderPath || !isSameFolderPath(latestFolderPath, savedFolderPath) ||
      savedProtection.index.protectedBookmarkIds.has(latestBookmark.id) ||
      isProtectedTargetPath(suggestedFolderPath, savedProtection.tree, savedProtection.index)) {
    await updatePendingRecommendations((recommendations) => recommendations.filter((item) => item.id !== recommendation.id));
    return null;
  }

  return recommendation;
}

const pendingRecommendationTasks = new Map<string, Promise<PendingRecommendation | null>>();

export function getPendingRecommendationAnalysisBookmarkIds(): string[] {
  return [...pendingRecommendationTasks.keys()];
}

export function createPendingRecommendation(bookmark: chrome.bookmarks.BookmarkTreeNode) {
  const runningTask = pendingRecommendationTasks.get(bookmark.id);
  if (runningTask) return runningTask;

  let task: Promise<PendingRecommendation | null>;
  task = createPendingRecommendationInternal(bookmark).finally(() => {
    if (pendingRecommendationTasks.get(bookmark.id) === task) {
      pendingRecommendationTasks.delete(bookmark.id);
    }
  });
  pendingRecommendationTasks.set(bookmark.id, task);
  return task;
}
