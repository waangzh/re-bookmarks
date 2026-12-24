import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router";
import { TopNotice, TopNotices } from "./TopNotice";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FileUp,
  Folder,
  Globe2,
  Grid2X2,
  History,
  FolderInput,
  Link2Off,
  LoaderCircle,
  Plus,
  Search,
  Settings,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import type { BookmarkImpressionMeta, BookmarkLinkHealthReport, BookmarkNode, FrequentBookmark, PreviewTaskCache } from "../types";
import { getFrequentBookmarks, hasHistoryPermission } from "../services/history";
import { getBookmarkFaviconUrl } from "../services/bookmarks";
import { getSemanticIndexMap } from "../services/semanticIndex";
import { SearchKeywordDropdown } from "./SearchKeywordDropdown";
import { ScrollEdges } from "./ScrollEdges";
import { getImpressionMatchIcon, isImpressionMatch, searchBookmarksByImpression } from "../services/impressionSearch";
import { useDeepImpressionSearch } from "../hooks/useDeepImpressionSearch";
import { useDuplicateBookmarkIgnores, useLinkHealthBookmarkIgnores } from "../hooks/useDuplicateBookmarkIgnores";
import { ensureRequiredHostPermission } from "../services/hostPermissions";
import { countDuplicateGroups, getLinkHealthProblemResults } from "../services/bookmarkTasks";
import { saveCurrentPage } from "../services/currentPage";
import { getHomeTasks, getOrganizeAction } from "../services/homeTasks";
import { getIgnoredManualTaskBookmarkIds, getLinkHealthReport, getPreviewPlan } from "../services/storage";
import { getPreviewTask } from "../services/previewTask";
import { sanitizeUrl } from "../services/rules";
import { useAppStore } from "../store/useAppStore";
import { filterAvailableBookmarks, getCurrentWhitelist, whitelistFingerprint, type WhitelistIndex } from "../services/whitelist";

// 首页状态在子页面往返期间保留，避免返回时丢失滚动位置与展开的工具列表
const HOME_TOOLS_OPEN_KEY = "remarks.home.toolsOpen";
const HOME_SCROLL_KEY = "remarks.home.scrollY";
const HOME_RETURN_KEY = "remarks.home.returning";

function readHomeScroll(): number {
  try {
    const raw = sessionStorage.getItem(HOME_SCROLL_KEY);
    const value = raw ? Number(raw) : 0;
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

/** 只有从首页离开再返回时才恢复位置，避免从其它页面首次进入时误用旧值 */
function consumeHomeReturn(): number {
  try {
    if (sessionStorage.getItem(HOME_RETURN_KEY) !== "1") return 0;
    sessionStorage.removeItem(HOME_RETURN_KEY);
    return readHomeScroll();
  } catch {
    return 0;
  }
}

type PreviewState = "none" | "running" | "ready";
type CurrentPageState = {
  title: string;
  url: string;
  saved: boolean;
  savedPaths: string[];
  related: BookmarkNode[];
  windowId?: number;
};

function getDomain(url?: string) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function MiniFavicon({ title, url }: { title: string; url?: string }) {
  const [failed, setFailed] = useState(false);
  const faviconUrl = url && !failed ? getBookmarkFaviconUrl(url, 16) : "";

  return (
    <span className="sidebar-favicon" aria-hidden="true" title={title}>
      <Globe2 className="sidebar-favicon__fallback" />
      {faviconUrl && <img src={faviconUrl} alt="" draggable={false} onError={() => setFailed(true)} />}
    </span>
  );
}

// 当前网页卡片：优先显示站点图标，取不到时退回地球图标
function CurrentPageIcon({ title, url }: { title?: string; url?: string }) {
  const [failed, setFailed] = useState(false);
  const faviconUrl = url && !failed ? getBookmarkFaviconUrl(url, 32) : "";

  return (
    <span className="home-current__icon" aria-hidden="true" title={title || undefined}>
      {faviconUrl ? <img src={faviconUrl} alt="" draggable={false} onError={() => setFailed(true)} /> : <Globe2 aria-hidden="true" />}
    </span>
  );
}

export async function getCurrentPage(bookmarks: BookmarkNode[]): Promise<CurrentPageState | null> {
  if (typeof chrome === "undefined" || !chrome.tabs?.query) return null;

  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }

      const tab = tabs[0];
      if (!tab?.url || !/^https?:|^file:/.test(tab.url)) {
        resolve(null);
        return;
      }

      const currentUrl = sanitizeUrl(tab.url);
      const currentDomain = getDomain(tab.url);
      const savedBookmarks = bookmarks.filter((bookmark) => bookmark.url && sanitizeUrl(bookmark.url) === currentUrl);
      const related = currentDomain ? bookmarks
        .filter((bookmark) => bookmark.url && getDomain(bookmark.url) === currentDomain && sanitizeUrl(bookmark.url) !== currentUrl)
        .slice(0, 3) : [];

      resolve({
        title: tab.title || currentDomain || "当前网页",
        url: tab.url,
        saved: savedBookmarks.length > 0,
        savedPaths: [...new Set(savedBookmarks.map((bookmark) => bookmark.path.join(" / ") || "根目录"))],
        related,
        windowId: tab.windowId,
      });
    });
  });
}

const DEFAULT_POPUP_RECENT_LIMIT = 2;
const DEFAULT_SIDEBAR_RECENT_LIMIT = 5;

export function getHomeRecentLimit(compact: boolean): number {
  return compact ? DEFAULT_POPUP_RECENT_LIMIT : DEFAULT_SIDEBAR_RECENT_LIMIT;
}

type HomeTaskTone = "amber" | "red" | "blue";

/**
 * 统一首页“下一步建议”、“其他待办”与任务中心“全部待办”的任务图标与语义色调，
 * 并与“更多工具”中对应功能的图标保持一致。
 */
export function getHomeTaskVisual(kind: string): { icon: typeof Sparkles; tone: HomeTaskTone; spin?: boolean } {
  switch (kind) {
    case "running":
      return { icon: LoaderCircle, tone: "blue", spin: true };
    case "failed":
      return { icon: AlertTriangle, tone: "red" };
    case "preview":
      return { icon: Sparkles, tone: "blue" };
    case "report":
      return { icon: FileText, tone: "red" };
    case "archive":
      return { icon: FolderInput, tone: "amber" };
    case "duplicate":
      return { icon: Copy, tone: "amber" };
    case "links":
      return { icon: Link2Off, tone: "amber" };
    case "healthy":
      return { icon: CheckCircle2, tone: "blue" };
    case "local":
      return { icon: Folder, tone: "blue" };
    default:
      return { icon: Sparkles, tone: "blue" };
  }
}

export function SidebarHome({ showAllTasks = false, compact = false }: { showAllTasks?: boolean; compact?: boolean }) {
  const { settings, bookmarks, pendingRecommendations, lastReport, loadAll, loading, error } = useAppStore();
  const { entries: duplicateIgnores } = useDuplicateBookmarkIgnores();
  const { entries: linkHealthIgnores } = useLinkHealthBookmarkIgnores();
  const [previewState, setPreviewState] = useState<PreviewState>("none");
  const [previewIdentity, setPreviewIdentity] = useState("");
  const [previewTask, setPreviewTask] = useState<PreviewTaskCache | null>(null);
  const [currentPage, setCurrentPage] = useState<CurrentPageState | null>(null);
  const [linkHealthReport, setLinkHealthReport] = useState<BookmarkLinkHealthReport | null>(null);
  const [ignoredManualTaskBookmarkIds, setIgnoredManualTaskBookmarkIds] = useState<string[]>([]);
  const [ignoredManualTaskLoaded, setIgnoredManualTaskLoaded] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [savingUrl, setSavingUrl] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<{ url: string; error?: string; created?: boolean } | null>(null);
  const [ready, setReady] = useState(false);
  const [whitelistIndex, setWhitelistIndex] = useState<WhitelistIndex | null>(null);
  const [query, setQuery] = useState("");
  const [searchNotice, setSearchNotice] = useState<{ query: string; message: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const startingSearch = useRef(false);
  const navigate = useNavigate();
  // 记住「更多工具」的展开状态与离开时的滚动位置，返回首页时还原
  const [toolsOpen, setToolsOpen] = useState(() => {
    try {
      return sessionStorage.getItem(HOME_TOOLS_OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [dismissedTask, setDismissedTask] = useState("");
  const [frequentBookmarks, setFrequentBookmarks] = useState<FrequentBookmark[]>([]);
  const [semanticIndex, setSemanticIndex] = useState<Record<string, BookmarkImpressionMeta>>({});
  const [historyGranted, setHistoryGranted] = useState(false);

  // 点击工具链接时立即快照滚动位置，并标记「从首页离开」
  const rememberHomeScroll = () => {
    try {
      sessionStorage.setItem(HOME_SCROLL_KEY, String(window.scrollY));
      sessionStorage.setItem(HOME_RETURN_KEY, "1");
    } catch {
      // 忽略存储失败
    }
  };

  // 记录工具列表展开状态
  useEffect(() => {
    try {
      sessionStorage.setItem(HOME_TOOLS_OPEN_KEY, toolsOpen ? "1" : "0");
    } catch {
      // 隐私模式等场景下 sessionStorage 不可用，忽略即可
    }
  }, [toolsOpen]);

  // 滚动时持续记录位置（点击链接时另有即时快照）
  useEffect(() => {
    const saveScroll = () => {
      try {
        sessionStorage.setItem(HOME_SCROLL_KEY, String(window.scrollY));
      } catch {
        // 忽略存储失败
      }
    };
    window.addEventListener("scroll", saveScroll, { passive: true });
    return () => window.removeEventListener("scroll", saveScroll);
  }, []);

  // 返回首页时还原上次的滚动位置；没有记录则回到顶部。只执行一次
  const restoredRef = useRef(false);
  useEffect(() => {
    if (!ready || restoredRef.current) return;
    restoredRef.current = true;
    const target = consumeHomeReturn();
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo(0, target);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  useEffect(() => {
    let alive = true;
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      setHistoryGranted(false);
      setFrequentBookmarks([]);
      if (!settings.enableHistory) return;
      try {
        if (!await hasHistoryPermission() || !alive || request !== revision) return;
        const items = await getFrequentBookmarks();
        if (alive && request === revision) { setHistoryGranted(true); setFrequentBookmarks(items); }
      } catch { /* 首页继续使用本地最近收藏，不阻断任务。 */ }
    };
    void refresh();
    // 当前 @types/chrome 的 permissions 事件缺少通用 Event 的清理方法。
    const permissionEvents = [chrome.permissions?.onRemoved, chrome.permissions?.onAdded] as Array<chrome.events.Event<() => void> | undefined>;
    permissionEvents.forEach((event) => event?.addListener(refresh));
    return () => {
      alive = false;
      permissionEvents.forEach((event) => event?.removeListener(refresh));
    };
  }, [settings.enableHistory, bookmarks]);

  useEffect(() => { setSaveNotice(null); }, [currentPage?.url]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    let alive = true;
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      try {
        const [cache, task, report, protection, ignored] = await Promise.all([
          getPreviewPlan(), getPreviewTask(), getLinkHealthReport(), getCurrentWhitelist(), getIgnoredManualTaskBookmarkIds(),
        ]);
        if (!alive || request !== revision) return;
        setWhitelistIndex(protection.index);
        setLinkHealthReport(report);
        setPreviewTask(task);
        setPreviewIdentity(task?.id ?? cache?.id ?? "");
        setIgnoredManualTaskBookmarkIds(ignored);
        setIgnoredManualTaskLoaded(true);
        void getSemanticIndexMap().then((index) => { if (alive && request === revision) setSemanticIndex(index); }).catch(() => undefined);
        setPreviewState(task?.status === "running" ? "running" : task?.status === "failed" ? "none" :
          ((cache?.whitelistFingerprint === whitelistFingerprint(protection.entries) && cache.movePlan.length) || task?.movePlan?.length) ? "ready" : "none");
        setRefreshError("");
        setReady(true);
      } catch (cause) {
        if (alive) setRefreshError(cause instanceof Error ? cause.message : "任务加载失败，请重新打开首页");
      }
    };
    const changed = (_changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local") return;
      void refresh();
      void loadAll();
    };
    const bookmarksChanged = () => { void refresh(); void loadAll(); };
    void refresh();
    chrome.storage?.onChanged?.addListener(changed);
    chrome.bookmarks?.onCreated?.addListener(bookmarksChanged);
    chrome.bookmarks?.onRemoved?.addListener(bookmarksChanged);
    chrome.bookmarks?.onChanged?.addListener(bookmarksChanged);
    chrome.bookmarks?.onMoved?.addListener(bookmarksChanged);
    return () => {
      alive = false;
      chrome.storage?.onChanged?.removeListener(changed);
      chrome.bookmarks?.onCreated?.removeListener(bookmarksChanged);
      chrome.bookmarks?.onRemoved?.removeListener(bookmarksChanged);
      chrome.bookmarks?.onChanged?.removeListener(bookmarksChanged);
      chrome.bookmarks?.onMoved?.removeListener(bookmarksChanged);
    };
  }, [loadAll]);

  useEffect(() => {
    let alive = true;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void getCurrentPage(bookmarks).then((page) => { if (alive && request === revision) setCurrentPage(page); });
    };
    const tabs = typeof chrome === "undefined" ? undefined : chrome.tabs;
    const windows = typeof chrome === "undefined" ? undefined : chrome.windows;
    refresh();
    tabs?.onActivated?.addListener(refresh);
    tabs?.onUpdated?.addListener(refresh);
    windows?.onFocusChanged?.addListener(refresh);
    return () => {
      alive = false;
      tabs?.onActivated?.removeListener(refresh);
      tabs?.onUpdated?.removeListener(refresh);
      windows?.onFocusChanged?.removeListener(refresh);
    };
  }, [bookmarks]);

  const actionableBookmarks = useMemo(() => whitelistIndex
    ? filterAvailableBookmarks(bookmarks, whitelistIndex) : bookmarks, [bookmarks, whitelistIndex]);

  const model = useMemo(() => getHomeTasks({
    bookmarks: actionableBookmarks, recommendations: pendingRecommendations,
    ignoredIds: ignoredManualTaskBookmarkIds, task: previewTask, hasPreview: previewState === "ready",
    failedCount: lastReport?.failedItems.length ?? 0,
    duplicateGroups: duplicateIgnores && whitelistIndex
      ? countDuplicateGroups(bookmarks, duplicateIgnores, whitelistIndex.protectedBookmarkIds) : 0,
    linkProblems: linkHealthReport && linkHealthIgnores
      ? getLinkHealthProblemResults(linkHealthReport, actionableBookmarks, linkHealthIgnores).length : 0,
  }), [actionableBookmarks, bookmarks, duplicateIgnores, whitelistIndex, pendingRecommendations, ignoredManualTaskBookmarkIds, previewTask, previewState, lastReport, linkHealthReport, linkHealthIgnores]);
  const action = getOrganizeAction(settings, previewTask, previewState === "ready");
  const busy = loading || !ready || !ignoredManualTaskLoaded;
  const primary = model.tasks[0] ?? (bookmarks.length === 0 ? {
    kind: "empty", title: "从第一个收藏开始", description: "收藏当前网页，或导入已有书签。搜索、编辑与本地维护都无需连接 AI。", cta: "导入已有书签", to: "/import",
  } : !settings.provider.apiKey.trim() || !settings.provider.enabled ? {
    kind: "local", title: "先从本地书签开始", description: "无需连接 AI，也能搜索、管理书签和检查重复项。需要智能分类时再配置模型。", cta: "查看我的书签", to: "/manage",
  } : {
    kind: "healthy", title: "当前没有待办事项", description: "暂时没有待审核建议或已检测出的异常。想让收藏更好找？可以生成一次整理方案。", cta: "生成整理方案", to: "/preview",
  });
  const taskKey = `${primary.kind}:${primary.title}:${primary.kind === "preview" ? previewIdentity : ""}`;
  const deferred = dismissedTask === taskKey;
  const taskProgress = !busy && primary.kind === "running" ? previewTask?.progress : undefined;
  const batchProgress = taskProgress && taskProgress.totalBatches > 0 ? taskProgress : undefined;
  const currentSaveNotice = saveNotice?.url === currentPage?.url ? saveNotice : null;
  const savingCurrentPage = Boolean(currentPage && savingUrl === currentPage.url);
  const queryText = query.trim();
  const searchableBookmarks = useMemo(() => bookmarks.flatMap((bookmark) => bookmark.url ? [{
    id: bookmark.id,
    title: bookmark.title,
    url: bookmark.url,
    folderPath: bookmark.path.join(" / "),
  }] : []), [bookmarks]);
  const existingTopFolders = useMemo(() => {
    const names = new Set<string>();
    bookmarks.forEach((bookmark) => {
      const top = bookmark.path[0];
      if (top) names.add(top);
    });
    return [...names].slice(0, 30);
  }, [bookmarks]);

  const {
    state: deepSearchState,
    run: runDeepSearch,
    cancel: cancelDeepSearch,
    hasResult: hasDeepResult,
    running: deepSearchRunning,
  } = useDeepImpressionSearch({
    bookmarks: searchableBookmarks,
    semanticIndexMap: semanticIndex,
    existingTopFolders,
  });

  const localSearchMatches = useMemo(() => queryText
    ? searchBookmarksByImpression(queryText, searchableBookmarks, semanticIndex)
    : [], [queryText, searchableBookmarks, semanticIndex]);
  const searchIsCurrent = deepSearchState.query === queryText;
  const searching = searchIsCurrent && deepSearchRunning;
  const deepSearchActive = searchIsCurrent && hasDeepResult
    && (!deepSearchState.error || Boolean(deepSearchState.results?.length))
    && (!searching || Boolean(deepSearchState.results?.length));
  const searchMatches = deepSearchActive
    ? deepSearchState.results ?? []
    : localSearchMatches;
  const searchError = searchNotice?.query === queryText ? searchNotice.message
    : searchIsCurrent ? deepSearchState.error : "";
  const changeQuery = (value: string) => {
    setQuery(value);
    setSearchNotice(null);
  };

  // 输入变化时中止上一次深度搜索，防止旧结果覆盖新列表。
  useEffect(() => {
    if (deepSearchState.query && deepSearchState.query !== queryText) cancelDeepSearch();
  }, [cancelDeepSearch, deepSearchState.query, queryText]);

  const handleDeepSearch = async () => {
    if (!queryText || searching || startingSearch.current) return;
    setSearchNotice(null);
    if (!settings.provider.apiKey.trim() || !settings.provider.enabled) {
      setSearchNotice({ query: queryText, message: "请先在设置中连接并授权 AI 服务" });
      return;
    }
    // Firefox 必须在用户手势内请求权限，先于任何存储读取。
    startingSearch.current = true;
    try {
      await ensureRequiredHostPermission();
      if (searchRef.current?.value.trim() === queryText) runDeepSearch(queryText);
    } catch (error) {
      if (searchRef.current?.value.trim() === queryText) {
        setSearchNotice({ query: queryText, message: error instanceof Error ? error.message : "未授予网站访问权限" });
      }
    } finally {
      startingSearch.current = false;
    }
  };
  const handleSavePage = async () => {
    if (!currentPage || savingUrl) return;
    const { title, url } = currentPage;
    setSavingUrl(url);
    setSaveNotice(null);
    try {
      const { created } = await saveCurrentPage(title, url);
      setCurrentPage((page) => page?.url === url ? { ...page, saved: true } : page);
      setSaveNotice({ url, created });
      void loadAll();
    } catch (cause) {
      setSaveNotice({ url, error: cause instanceof Error ? cause.message : "收藏失败，请重试" });
    } finally {
      setSavingUrl(null);
    }
  };
  const recentLimit = getHomeRecentLimit(compact);
  const recentBookmarks = useMemo(
    () => [...bookmarks].sort((a, b) => (b.dateAdded ?? 0) - (a.dateAdded ?? 0)).slice(0, recentLimit),
    [bookmarks, recentLimit]
  );
  const visibleFrequentBookmarks = useMemo(
    () => frequentBookmarks.slice(0, recentLimit),
    [frequentBookmarks, recentLimit]
  );
  const primaryTaskVisual = getHomeTaskVisual(primary.kind);
  const TaskIcon = primaryTaskVisual.icon;
  const visibleTasks = showAllTasks ? model.tasks : model.tasks.slice(1);
  const toolEntries = [
    { to: "/manage?task=duplicate", label: "重复检测", icon: Copy },
    { to: "/manage?task=invalid", label: "失效检测", icon: Link2Off },
    { to: "/import", label: "导入书签", icon: FileUp },
    { to: "/backups", label: "书签备份", icon: Archive },
    { to: "/report", label: "整理报告", icon: FileText },
    { to: "/habits", label: "分类偏好", icon: Sparkles },
  ];

  return (
    <main className={`sidebar-home home-v2${compact ? " home-v2--compact" : ""}`}>
      <header className="home-heading">
        <Link to="/home" className="remarks-brand" aria-label="ReMarks 首页">
          <span className="remarks-brand__mark"><img src="../icons/icon48.png" alt="" /></span>
          <span><strong>ReMarks</strong></span>
        </Link>
      </header>

      {showAllTasks && <div className="home-task-intro">
        <div className="remarks-page-intro__row">
          <button
            type="button"
            className="extension-page__back"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/home"))}
            aria-label="返回上一页"
            title="返回上一页"
          >
            <ArrowLeft aria-hidden="true" />
          </button>
          <h1 className="extension-page__title">任务中心</h1>
        </div>
      </div>}
      <div className={`home-search-panel${queryText ? " home-search-panel--results" : ""}`}>
      <SearchKeywordDropdown query={query} onQueryChange={changeQuery} semanticIndex={semanticIndex} inputRef={searchRef}>
      {(inputProps) => (
        <form className="home-search" role="search" onSubmit={(event) => { event.preventDefault(); window.location.hash = query.trim() ? `/manage?search=${encodeURIComponent(query.trim())}` : "/manage"; }}>
        <Search aria-hidden="true" />
        <input {...inputProps} value={query} onChange={(event) => changeQuery(event.target.value)} onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            event.preventDefault();
            if (!event.repeat) void handleDeepSearch();
          }
        }} aria-label="搜索书签" placeholder="搜索标题、网址或用途" />
        {query && (
          <button type="button" onClick={() => { changeQuery(""); searchRef.current?.focus(); }} aria-label="清除搜索"><X aria-hidden="true" /></button>
        )}
      </form>
      )}
      </SearchKeywordDropdown>
      {queryText && (
        <div className="home-search-drawer is-expanded">
          <div className="home-search-drawer__inner">
            <section className="home-search-results" aria-label="搜索结果" aria-live="polite">
              <ScrollEdges className="home-search-results__list" resetKey={queryText}>
                <div className="scroll-edges__viewport">
                  {searchMatches.length ? searchMatches.slice(0, 5).map((result, index) => {
                    const bookmark = bookmarks.find((item) => item.id === result.bookmark.id);
                    if (!bookmark) return null;
                    const path = bookmark.path.join(" / ") || getDomain(bookmark.url);
                    return <a key={bookmark.id} href={bookmark.url} target="_blank" rel="noreferrer" className="home-search-result" style={{ "--item-index": index } as CSSProperties}><MiniFavicon title={bookmark.title} url={bookmark.url} /><span><strong title={bookmark.title}>{bookmark.title || "未命名书签"}</strong><small title={path}>{path}</small>{result.matchHint && isImpressionMatch(result) && <em className="home-search-result__match">{getImpressionMatchIcon(result)} {result.matchHint}{result.healed && <i className="impression-healed-badge"><Zap aria-hidden="true" />已记住该印象</i>}</em>}{!result.matchHint && result.displayTags.length > 0 && <span className="home-search-result__tags">{result.displayTags.slice(0, 3).map((tag) => <b key={tag}>{tag}</b>)}</span>}</span><ArrowRight aria-hidden="true" /></a>;
                  }) : <p>{loading ? "正在读取书签…" : searching ? "本地未找到匹配的书签" : "没有找到匹配的书签"}</p>}
                </div>
              </ScrollEdges>
              <div className="home-search-ai-bar">
                <button
                  type="button"
                  className="home-search-ai-row"
                  onClick={() => void handleDeepSearch()}
                  aria-disabled={searching}
                  aria-keyshortcuts="Alt+Enter"
                  title="用 AI 根据描述查找书签（Alt + Enter）"
                >
                  {searching ? (
                    <LoaderCircle className="home-action-spinner" aria-hidden="true" />
                  ) : (
                    <Sparkles aria-hidden="true" />
                  )}
                  <span className="home-search-ai-row__text">
                    <strong>
                      {searching
                        ? deepSearchState.stage === "expanding"
                          ? "正在联想相关网站…"
                          : "正在筛选更匹配的书签…"
                        : "帮我找找"}
                    </strong>
                    {!searching && <small>按用途或印象 AI 查找</small>}
                  </span>
                  {!searching && <kbd>Alt + Enter</kbd>}
                </button>
                {searching && (
                  <button type="button" className="home-search-ai-stop" onClick={cancelDeepSearch}>
                    停止
                  </button>
                )}
              </div>
              {searchMatches.length > 0 && (
                <Link to={`/manage?search=${encodeURIComponent(queryText)}`} className="home-search-more">查看全部 {searchMatches.length} 条结果 <ArrowRight aria-hidden="true" /></Link>
              )}
            </section>
            {(searchError || (searchIsCurrent && (deepSearchState.expandedTerms.length > 0 || (!searching && deepSearchState.stage !== "idle")))) && (
              <div className={`home-deep-status${searchError ? " home-deep-status--error" : ""}`} role="status">
                <span>{searchError ? `AI 查找失败：${searchError}` : searching ? "AI 已联想关键词" : "AI 查找完成"}</span>
                {!searchError && deepSearchState.expandedTerms.length > 0 && (
                  <span className="home-deep-status__terms">{deepSearchState.expandedTerms.map((term) => <b key={term}>{term}</b>)}</span>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      </div>
      <TopNotices>
        <TopNotice message={error || refreshError || ""} tone="error"
          action={<button type="button" onClick={() => window.location.reload()}>重新加载</button>} />
      </TopNotices>
      {!showAllTasks && <section className={`home-featured-task${busy ? " is-loading" : ""}`} aria-busy={busy} aria-labelledby="home-task-title">
        <div className="home-featured-task__heading"><span><TaskIcon className={primaryTaskVisual.spin ? "home-action-spinner" : undefined} aria-hidden="true" /> 下一步建议</span></div>
        {busy ? (
          <>
            <h1 id="home-task-title" className="sr-only">正在读取你的任务…</h1>
            <div className="home-skeleton-group" aria-hidden="true">
              <span className="home-skeleton-block home-skeleton-line--title" />
              <span className="home-skeleton-block home-skeleton-line--body" />
              <span className="home-skeleton-block home-skeleton-line--short" />
            </div>
          </>
        ) : (
          <>
            <h1 id="home-task-title">{deferred ? "已暂缓这项任务" : primary.title}</h1>
            <p>{deferred ? "待办仍保留在任务中心。需要时，可重新显示刚才的建议。" : primary.description}</p>
          </>
        )}

        {batchProgress && <div className="home-task-progress">
          <progress aria-label="整理批次进度" max={batchProgress.totalBatches} value={batchProgress.completedBatches} />
          <span>{batchProgress.completedBatches} / {batchProgress.totalBatches} 批</span>
        </div>}
        {busy ? (
          <div className="home-featured-task__actions" aria-hidden="true">
            <span className="home-skeleton-block home-skeleton-action" />
            <span className="home-skeleton-block home-skeleton-action--quiet" />
          </div>
        ) : <div className="home-featured-task__actions">
          {deferred ? <button type="button" className="home-primary" onClick={() => setDismissedTask("")}>重新显示建议 <ArrowRight aria-hidden="true" /></button> : <>
            <Link to={primary.to} className="home-primary">{primary.cta}<ArrowRight aria-hidden="true" /></Link>
            {model.tasks.length > 0 && !["running", "failed"].includes(primary.kind) && <button type="button" className="home-quiet-button" onClick={() => setDismissedTask(taskKey)}>稍后</button>}
          </>}
        </div>}
      </section>}
      {(showAllTasks || model.tasks.length > 1) && <section className="home-task-queue" aria-busy={busy}>
        <div className="home-section-heading"><h2>{showAllTasks ? "全部待办" : "其他待办"}</h2>{!showAllTasks && <Link to="/tasks">查看全部 <ArrowRight aria-hidden="true" /></Link>}</div>
        {busy ? (
          <>
            <span className="sr-only">正在读取任务…</span>
            <div className="home-skeleton-list" aria-hidden="true">
              {Array.from({ length: showAllTasks ? 3 : 2 }, (_, index) => (
                <span key={index} className="home-skeleton-block home-skeleton-row" />
              ))}
            </div>
          </>
        ) : visibleTasks.length > 0 && (
          <nav className="home-queue-list" aria-label={showAllTasks ? "全部待办" : "其他待办"}>
            {visibleTasks.map((task) => {
              const visual = getHomeTaskVisual(task.kind);
              const RowIcon = visual.icon;
              return (
                <Link key={task.to} to={task.to} className="home-queue-row">
                  <span className={`home-queue-row__icon home-queue-row__icon--${visual.tone}`} aria-hidden="true">
                    <RowIcon className={visual.spin ? "home-action-spinner" : undefined} aria-hidden="true" />
                  </span>
                  <span className="home-queue-row__label">{task.label}</span>
                  <ChevronRight className="home-row-chevron" aria-hidden="true" />
                </Link>
              );
            })}
          </nav>
        )}
        {!busy && !model.tasks.length && <p className="sidebar-muted-copy">{bookmarks.length ? "目前没有待办，可以继续浏览书签。" : "还没有书签，可收藏网页或导入已有书签。"}</p>}
      </section>}
      {!showAllTasks && model.tasks.length <= 1 && <Link to="/tasks" className="home-task-center-link">查看任务中心 <ChevronRight aria-hidden="true" /></Link>}
      <section className="home-current" aria-label="当前网页">
        <div className="home-current__row">
          <CurrentPageIcon title={currentPage?.title} url={currentPage?.url} />
          <div className="home-current__main">
            <small>当前网页</small>
            <strong title={currentPage?.title}>{currentPage ? currentPage.title || getDomain(currentPage.url) : "打开网页后可查看收藏状态"}</strong>
            {currentPage && <span title={currentPage.savedPaths.join("、") || currentPage.url}>{currentPage.savedPaths.join("、") || getDomain(currentPage.url)}</span>}
          </div>
          {currentPage && (currentPage.saved ? (
            <Link to={`/manage?search=${encodeURIComponent(sanitizeUrl(currentPage.url))}`} className="home-current__saved" title="按忽略 query / hash 匹配，点击查看或编辑">
              <CheckCircle2 aria-hidden="true" />已收藏
            </Link>
          ) : (
            <button type="button" className="home-current__save" disabled={Boolean(savingUrl) || !/^https?:\/\//i.test(currentPage.url)} onClick={() => void handleSavePage()}>
              {savingCurrentPage ? <LoaderCircle className="home-action-spinner" aria-hidden="true" /> : <Plus aria-hidden="true" />}
              {savingCurrentPage ? "收藏中" : "收藏"}
            </button>
          ))}
        </div>
        {(currentSaveNotice?.error || (currentSaveNotice?.created && currentPage?.saved)) && (
          <p className={`home-current__notice${currentSaveNotice.error ? " home-current__notice--error" : ""}`} role="status">
            {currentSaveNotice.error || <Link to="/recommendations">选择归档目录 <ChevronRight aria-hidden="true" /></Link>}
          </p>
        )}
      </section>
      <section className="home-regular">
        <div className="home-section-heading"><h2>常用操作</h2></div>
        <nav className="home-quick-list" aria-label="常用操作">
          {(primary.kind === "healthy" || primary.to !== action.to) && (
            <Link to={primary.kind === "healthy" ? "/history" : action.to} className="home-quick">
              <span className="home-quick__mark" aria-hidden="true">{primary.kind === "healthy" ? <History aria-hidden="true" /> : <Sparkles aria-hidden="true" />}</span>
              <strong>{primary.kind === "healthy" ? "常访问书签" : action.label}</strong>
              <ChevronRight className="home-row-chevron" aria-hidden="true" />
            </Link>
          )}
          <Link to="/manage" className="home-quick">
            <span className="home-quick__mark" aria-hidden="true"><Folder aria-hidden="true" /></span>
            <strong>管理书签</strong>
            <ChevronRight className="home-row-chevron" aria-hidden="true" />
          </Link>
        </nav>
      </section>
      {currentPage && currentPage.related.length > 0 && <details className="home-related"><summary>同网站的 {currentPage.related.length} 个书签</summary>{currentPage.related.map((bookmark) => <a key={bookmark.id} href={bookmark.url} target="_blank" rel="noreferrer" className="home-recent-row"><MiniFavicon title={bookmark.title} url={bookmark.url} /><span>{bookmark.title}</span><ChevronRight aria-hidden="true" /></a>)}</details>}
      <section className="home-regular">
        <div className="home-section-heading"><h2>{historyGranted ? "常访问书签" : "最近收藏"}</h2><Link to={historyGranted ? "/history" : "/manage"}>查看全部 <ArrowRight aria-hidden="true" /></Link></div>
        {(historyGranted ? visibleFrequentBookmarks : recentBookmarks).map((bookmark) => <a key={bookmark.id} href={bookmark.url} target="_blank" rel="noreferrer" className="home-recent-row"><MiniFavicon title={bookmark.title} url={bookmark.url} /><span>{bookmark.title || "未命名书签"}</span><small>{getDomain(bookmark.url)}</small></a>)}
        {!(historyGranted ? visibleFrequentBookmarks.length : recentBookmarks.length) && (busy ? (
          <>
            <span className="sr-only">正在读取书签…</span>
            <div className="home-skeleton-list" aria-hidden="true">
              {Array.from({ length: compact ? 2 : 3 }, (_, index) => (
                <span key={index} className="home-skeleton-block home-skeleton-row--compact" />
              ))}
            </div>
          </>
        ) : <p className="sidebar-muted-copy">{historyGranted ? "暂时没有已收藏网站的访问记录" : "收藏网页后，会在这里显示"}</p>)}
      </section>
      <div className="home-tools">
        <button type="button" className="home-tools__toggle" onClick={() => setToolsOpen((open) => !open)} aria-expanded={toolsOpen} aria-controls="home-tool-list"><Grid2X2 aria-hidden="true" /><strong>更多工具</strong><ChevronDown aria-hidden="true" /></button>
        {toolsOpen && <nav id="home-tool-list" className="home-tool-list" aria-label="更多工具" onClickCapture={rememberHomeScroll}>{toolEntries.map(({ to, label, icon: Icon }) => <Link key={to} to={to}><Icon aria-hidden="true" /><span>{label}</span><ChevronRight aria-hidden="true" /></Link>)}<Link to="/more"><Grid2X2 aria-hidden="true" /><span>查看全部工具</span><ChevronRight aria-hidden="true" /></Link></nav>}
        <Link to="/options" className="home-tools__toggle home-tools__settings" onClick={rememberHomeScroll}><Settings aria-hidden="true" /><strong>设置</strong><ChevronRight aria-hidden="true" /></Link>
      </div>
    </main>
  );
}
