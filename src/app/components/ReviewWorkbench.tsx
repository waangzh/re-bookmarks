import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRight, CheckCircle2, ChevronDown, Folder, FolderPlus, RefreshCw, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import type { MovePlan, PreviewFrameworkDecision, PreviewPlanDecision, PreviewRiskItem, Settings, TokenUsage } from "../types";
import { buildPreviewRiskAnalysis, derivePreviewReview, pathKey } from "../services/previewReview";
import { getPlanSummary } from "../services/previewSafety";
import { AIUsageBar } from "./AIUsageBar";
import { PreviewDialog } from "./PreviewDialog";

type Analysis = ReturnType<typeof buildPreviewRiskAnalysis>;
type Review = ReturnType<typeof derivePreviewReview>;
export type ReviewDecisionSnapshot = {
  plans: Record<string, PreviewPlanDecision | undefined>;
  frameworks?: Record<string, PreviewFrameworkDecision | undefined>;
};

type ReviewToast = {
  id: number;
  message: string;
  undo?: ReviewDecisionSnapshot;
  undoScope?: string;
};

type Props = {
  analysis: Analysis;
  review: Review;
  frameworks: Record<string, PreviewFrameworkDecision>;
  decisions?: Record<string, PreviewPlanDecision>;
  busy: boolean;
  cacheMessage: string;
  summary: ReturnType<typeof getPlanSummary>;
  tree: ReactNode;
  treeQuery: string;
  onTreeQuery: (query: string) => void;
  folderCount: number;
  tokenUsage?: TokenUsage;
  model: string;
  unclassifiedHandling: Settings["unclassifiedHandling"];
  onDecision: (ids: string[], decision: PreviewPlanDecision) => void;
  onFramework: (group: Analysis["frameworkGroups"][number], decision: PreviewFrameworkDecision) => void;
  onRestore?: (snapshot: ReviewDecisionSnapshot) => void;
  onEdit: (plan: MovePlan) => void;
  onRegenerate: () => void;
  onConfirm: () => void;
  onKeepRemaining: () => void;
};

const TOAST_AUTO_DISMISS_MS = 4500;
const DISCLOSURE_CLOSE_MS = 160;

function getUndoScope(snapshot: ReviewDecisionSnapshot, review: Review, analysis: Analysis) {
  const targets = review.items
    .filter(({ plan }) => Object.hasOwn(snapshot.plans, plan.bookmarkId))
    .map(({ plan }) => [plan.bookmarkId, plan.toFolderPath, plan.expectedTargetId, plan.source]);
  const groups = analysis.frameworkGroups
    .filter((group) => snapshot.frameworks && Object.hasOwn(snapshot.frameworks, group.key))
    .map((group) => [group.key, group.items.map((item) => item.plan.bookmarkId)]);
  return JSON.stringify([targets, groups]);
}

const matches = (item: PreviewRiskItem, query: string) =>
  [item.plan.bookmarkTitle, item.plan.bookmarkUrl, pathKey(item.sourcePath), pathKey(item.plan.toFolderPath)]
    .join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

const reviewReasonLabels: Record<string, string> = {
  "将跨一级目录移动": "跨一级目录",
  "模型提供的分类依据较弱": "分类依据较弱",
  "目标属于拟新增一级文件夹": "拟新增一级目录",
  "与用户明确固定的域名规则冲突，需要单独确认": "固定域名规则冲突",
  "该分类曾被你明确拒绝，需要单独确认": "曾明确拒绝此分类",
};

function Progress({ label, done, total }: { label: string; done: number; total: number }) {
  return <div className="review-progress">
    <p><span>{label}</span><span>{done} / {total}</span></p>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(total, 1)}
      aria-valuenow={total ? done : 1} aria-valuetext={total ? `已完成 ${done} / ${total}` : "无需审核"}>
      <span style={{ width: `${total ? done / total * 100 : 100}%` }} />
    </div>
  </div>;
}

/** 保留原生 details/summary 语义的同时，为展开与收起提供跨浏览器平滑过渡。 */
function ReviewDisclosure({ className = "", summary, children }: { className?: string; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
  }, []);

  const toggle = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!open || closing) {
      setClosing(false);
      setOpen(true);
      return;
    }
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setOpen(false);
      return;
    }
    setClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
      setClosing(false);
    }, DISCLOSURE_CLOSE_MS);
  };

  return (
    <details className={`${className} review-disclosure${closing ? " is-closing" : ""}`.trim()} open={open}>
      <summary onClick={(event) => { event.preventDefault(); toggle(); }}>
        {summary}
      </summary>
      <div className="review-disclosure__panel">
        <div className="review-disclosure__inner">{children}</div>
      </div>
    </details>
  );
}

export function ReviewWorkbench(props: Props) {
  const { analysis, review, frameworks, busy, onDecision, onEdit } = props;
  const [showAll, setShowAll] = useState(false);
  const [selectedReviewIds, setSelectedReviewIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [keepOpen, setKeepOpen] = useState(false);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [pendingToast, setToast] = useState<ReviewToast | null>(null);
  const [toastPaused, setToastPaused] = useState(false);
  const toastSequence = useRef(0);
  const workspace = useRef<HTMLDivElement>(null);
  const awaiting = new Set(review.pending.map((item) => item.plan.bookmarkId));
  const pendingFrameworks = review.pendingFrameworks.length;
  const pendingCount = review.pending.length;
  const remaining = pendingCount > 0 || pendingFrameworks > 0;
  const decisionItems = review.items.filter((item) => item.level !== "auto" && item.level !== "keep");
  const pendingItems = review.pending.filter((item) =>
    !analysis.frameworkGroups.some((group) => group.items.includes(item) && frameworks[group.key] !== "approve")
  );
  const visibleReview = showAll ? pendingItems : pendingItems.slice(0, 2);
  const pendingIds = new Set(pendingItems.map((item) => item.plan.bookmarkId));
  const selectedPendingIds = [...selectedReviewIds].filter((id) => pendingIds.has(id));
  const selectedReviewCount = selectedPendingIds.length;
  const allReviewSelected = pendingItems.length > 0 && selectedReviewCount === pendingItems.length;
  const safeItems = review.items.filter((item) => item.level === "auto" || item.level === "keep");
  const decidedItems = review.items.filter((item) => !awaiting.has(item.plan.bookmarkId));
  const weakCount = analysis.keep.filter((item) => item.plan.source !== "manual" && item.plan.confidence < 0.55).length;
  const undoIsStale = pendingToast?.undo && pendingToast.undoScope !== getUndoScope(pendingToast.undo, review, analysis);
  const toast = undoIsStale ? null : pendingToast;

  useEffect(() => {
    if (undoIsStale && !busy) setToast(null);
  }, [busy, undoIsStale]);

  useEffect(() => {
    if (!pendingToast || toastPaused) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [pendingToast, toastPaused]);

  const showToast = (message: string, undo?: ReviewDecisionSnapshot, announcement = message) => {
    toastSequence.current += 1;
    setToastPaused(false);
    setToast({ id: toastSequence.current, message, undo, undoScope: undo && getUndoScope(undo, review, analysis) });
    setNotice(announcement);
  };

  const handleUndoToast = () => {
    if (!toast?.undo || !props.onRestore || busy) return;
    props.onRestore(toast.undo);
    setToast(null);
    setNotice("已撤销刚才的审核决定。");
  };

  const decide = (ids: string[], choice: PreviewPlanDecision) => {
    const previousPlans = Object.fromEntries(ids.map((id) => [id, props.decisions?.[id]]));
    onDecision(ids, choice);
    setSelectedReviewIds((previous) => {
      const next = new Set(previous);
      ids.forEach((id) => next.delete(id));
      return next;
    });
    const label = ids.length > 1
      ? `${choice === "move" ? "已批准移动" : "已保留原位"} ${ids.length} 条`
      : choice === "move" ? "已加入待执行清单" : "已保留在原目录";
    showToast(label, { plans: previousPlans }, choice === "move" ? "已加入待执行清单，尚未移动书签。" : "已保留在原目录。");
  };

  const decideFramework = (group: Analysis["frameworkGroups"][number], decision: PreviewFrameworkDecision) => {
    const previousFramework = frameworks[group.key];
    const previousPlans = Object.fromEntries(group.items.map((item) => [item.plan.bookmarkId, props.decisions?.[item.plan.bookmarkId]]));
    props.onFramework(group, decision);
    showToast(
      decision === "approve" ? `已采用目录「${group.topLevel}」` : `已暂不新建「${group.topLevel}」`,
      { frameworks: { [group.key]: previousFramework }, plans: previousPlans }
    );
  };

  const toggleReviewSelection = (bookmarkId: string) => {
    setSelectedReviewIds((previous) => {
      const next = new Set(previous);
      if (next.has(bookmarkId)) next.delete(bookmarkId);
      else next.add(bookmarkId);
      return next;
    });
  };
  const toggleAllReviewSelection = () => {
    setSelectedReviewIds(() => {
      if (allReviewSelected) return new Set();
      return new Set(pendingItems.map((item) => item.plan.bookmarkId));
    });
  };
  const continueReview = () => {
    if (!remaining) { props.onConfirm(); return; }
    setShowAll(true);
    // 展开隐藏条目后定位到真正的下一项，并将键盘焦点移入工作区。
    window.requestAnimationFrame(() => {
      const next = workspace.current?.querySelector<HTMLElement>("[data-review-pending]");
      next?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
      next?.focus({ preventScroll: true });
    });
  };
  const renderItem = (item: PreviewRiskItem, editable = true, selectable = false) => {
    const { plan } = item;
    const choice = review.effective[plan.bookmarkId];
    const selected = selectedReviewIds.has(plan.bookmarkId) && pendingIds.has(plan.bookmarkId);
    const riskLabels = item.level === "review"
      ? item.reasons.map((reason) => reviewReasonLabels[reason] ?? reason)
      : [];
    const sourceLabel = pathKey(item.sourcePath) || "当前根目录";
    const targetLabel = pathKey(plan.toFolderPath) || "保持原位";
    const sameRoute = Boolean(plan.keepInPlace || sourceLabel === targetLabel);
    const targetMuted = choice === "keep" || item.level === "keep";
    const showActions = editable && item.level !== "keep";
    return <article key={plan.bookmarkId} className={`review-card review-item${selected ? " is-selected" : ""}`} tabIndex={-1}
      data-review-pending={awaiting.has(plan.bookmarkId) ? "" : undefined}
      aria-label={`${plan.bookmarkTitle}，${choice === "move" ? "已批准移动" : choice === "keep" ? "确定保留" : "待决定"}`}>
      <div className="review-card__top">
        <div className="review-card__labels">
          {selectable && <label className="review-select"><input type="checkbox" checked={selected} disabled={busy}
            onChange={() => toggleReviewSelection(plan.bookmarkId)} aria-label={`选择 ${plan.bookmarkTitle}`} /></label>}
          {choice && <span className={`review-tag ${choice === "move" ? "review-tag--approved" : "review-tag--safe"}`}>{choice === "move" ? "已批准移动" : "确定保留"}</span>}
          {riskLabels.map((label) => <span key={label} className="review-tag review-tag--risk">{label}</span>)}
          {!choice && riskLabels.length === 0 && <span className="review-tag">一级目录内调整</span>}
        </div>
      </div>
      <h3>{plan.bookmarkTitle}</h3>
      {plan.bookmarkUrl && <a className="review-url" href={plan.bookmarkUrl} target="_blank" rel="noopener noreferrer">{plan.bookmarkUrl}</a>}
      {sameRoute ? (
        <div className="review-route review-route--single">
          <div><span>目录</span><strong>{sourceLabel}</strong></div>
        </div>
      ) : (
        <div className={`review-route${targetMuted ? " is-muted-target" : ""}`}>
          <div><span>原位</span><strong>{sourceLabel}</strong></div>
          <div><span>建议</span><strong>{targetLabel}</strong></div>
        </div>
      )}
      <div className="review-item__tools">
        <ReviewDisclosure className="review-evidence" summary={<>查看依据 <ChevronDown size={14} aria-hidden="true" /></>}>
          <p>{item.reasons.join("；")}</p>
          {plan.reason && <p>{plan.reason}</p>}
          <p>{plan.source === "manual" ? "来源：人工修改，仍需确认此次移动。" : `来源：${plan.source === "rule" ? "分类规则" : "AI 建议"}。模型自评 ${Number.isFinite(plan.confidence) ? plan.confidence.toFixed(2) : "未知"}，仅作排序参考，不代表正确率。`}</p>
        </ReviewDisclosure>
        <button type="button" className="review-text-button" disabled={busy} onClick={() => onEdit(plan)}>修改目标目录 <ArrowRight size={13} aria-hidden="true" /></button>
      </div>
      {showActions && <div className="review-actions" aria-label={`${plan.bookmarkTitle} 的处理方式`}>
        <button type="button" className={choice === "keep" ? "is-selected" : ""} aria-pressed={choice === "keep"}
          disabled={busy} onClick={() => decide([plan.bookmarkId], "keep")}>保留原位</button>
        <button type="button" className={choice === "move" ? "is-selected is-selected-move" : "review-primary"}
          aria-pressed={choice === "move"} disabled={busy} onClick={() => decide([plan.bookmarkId], "move")}>同意移动</button>
      </div>}
    </article>;
  };

  const hasFrameworks = analysis.frameworkGroups.length > 0;
  const showKeepRemaining = remaining && (pendingCount > 1 || pendingFrameworks > 0);

  return <div className="review-workbench">
    <section className="review-overview" aria-label="变更概览">
      <div className="review-overview__heading">
        <span>{review.total} 条书签</span>
        <button type="button" className="review-toolbar__button" disabled={busy} onClick={() => setRegenerateOpen(true)}>
          <RefreshCw size={13} aria-hidden="true" /> 重新整理
        </button>
      </div>
      <div className="review-metrics">
        <div className={review.approvedPlans.length > 0 ? "is-blue" : ""}><strong>{review.approvedPlans.length}</strong><span>已批准移动</span></div>
        <div className={review.keepCount > 0 ? "is-green" : ""}><strong>{review.keepCount}</strong><span>确定保留</span></div>
        <div className={remaining ? "is-amber" : ""}><strong>{pendingCount}</strong><span>待你决定</span></div>
      </div>
      <div className="review-overview__foot"><span>原建议移动 {props.summary.moveCount} 条</span><span>低依据 {weakCount} 条已安全保留</span></div>
    </section>

    <div className="review-queue" ref={workspace} aria-busy={busy}>
      {(hasFrameworks || !remaining) && (
        <div className="review-section-heading">
          <h2>需要你的判断</h2>
          <span className={`review-tag ${remaining ? "review-tag--risk" : "review-tag--safe"}`}>{remaining ? `${pendingCount} 条待决定` : "审核已完成"}</span>
        </div>
      )}
      {hasFrameworks && <Progress label="目录结构" done={analysis.frameworkGroups.length - pendingFrameworks} total={analysis.frameworkGroups.length} />}
      {hasFrameworks && decisionItems.length > 0 && <Progress label="书签变更" done={decisionItems.length - pendingCount} total={decisionItems.length} />}
      {review.pendingFrameworks.map((group) => <article key={group.key} className="review-card review-framework-card" tabIndex={-1} data-review-pending="" aria-label={`新一级目录 ${group.topLevel}`}>
        <div className="review-card__top">
          <span className="review-tag"><FolderPlus size={13} aria-hidden="true" /> 新一级目录</span>
          <span className="review-framework-meta">{group.items.length} 条建议，{group.targetPathCount} 个目录</span>
        </div>
        <h3>{group.topLevel}</h3>
        <div className="review-route review-route--folders">{[...new Set(group.items.map((item) => pathKey(item.plan.toFolderPath)))].map((path) => <div key={path}><Folder size={14} aria-hidden="true" /><strong>{path}</strong></div>)}</div>
        <p className="review-muted">仅采用目录结构，其中书签将在下一步逐条确认</p>
        <div className="review-actions">
          <button type="button" disabled={busy} onClick={() => decideFramework(group, "keep")}>不采用，保留原位</button>
          <button type="button" disabled={busy} className="review-primary" onClick={() => decideFramework(group, "approve")}>采用此目录</button>
        </div>
        <ReviewDisclosure className="review-evidence review-framework-adjust" summary={<>调整目录名与层级 <ChevronDown size={14} aria-hidden="true" /></>}>
          <p>逐条修改建议路径后，重新确认新的目录结构。</p>
          {group.items.map((item) => <button type="button" className="review-text-button" key={item.plan.bookmarkId} disabled={busy} onClick={() => onEdit(item.plan)}>修改 {item.plan.bookmarkTitle} 的目标 <ArrowRight size={13} aria-hidden="true" /></button>)}
        </ReviewDisclosure>
      </article>)}
      {pendingItems.length > 0 && <>
        <div className="review-section-heading review-section-heading--review">
          <div>
            <h2>待你决定</h2>
            {hasFrameworks
              ? <span className="review-subcount">{pendingItems.length} 条</span>
              : <span className="review-tag review-tag--risk">{pendingItems.length} 条待决定</span>}
          </div>
          {pendingItems.length > 1 && (
            <button type="button" className="review-select-all" disabled={busy} onClick={toggleAllReviewSelection}>
              {allReviewSelected ? "取消全选" : "全选待决定"}
            </button>
          )}
        </div>
        {!hasFrameworks && decisionItems.length > 1 && <Progress label="书签变更" done={decisionItems.length - pendingCount} total={decisionItems.length} />}
        {selectedReviewCount > 0 && <div className="review-bulk-actions" role="group" aria-label="批量处理所选待决定书签">
          <span>已选 {selectedReviewCount} 条</span>
          <button type="button" disabled={busy} onClick={() => decide(selectedPendingIds, "keep")}>保留所选</button>
          <button type="button" className="review-primary" disabled={busy} onClick={() => decide(selectedPendingIds, "move")}>同意移动所选</button>
        </div>}
        {visibleReview.map((item) => renderItem(item, true, pendingItems.length > 1))}
        {pendingItems.length > 2 && <button type="button" className="review-fold" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? "收起其余建议" : `查看其余 ${pendingItems.length - 2} 条待决定`} <ChevronDown size={14} aria-hidden="true" />
        </button>}
      </>}
      {!remaining && <div className="review-complete"><CheckCircle2 size={18} aria-hidden="true" /><div><strong>所有建议均已处理</strong><p>可在下方核对执行清单并应用本次变更</p></div></div>}
    </div>

    <ReviewDisclosure
      className="review-safe"
      summary={<><span className="review-safe__badge" aria-hidden="true"><ShieldCheck size={17} /></span><span className="review-safe__title"><strong>已安全处理的建议</strong><small>低风险 {analysis.auto.length} 条，默认保留 {analysis.keep.length} 条</small></span><ChevronDown size={16} aria-hidden="true" /></>}
    >
      <div className="review-safe__body">
        <label className="review-search">
          <span className="sr-only">搜索安全建议</span>
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索标题、URL 或目录" />
        </label>
        {analysis.auto.some((item) => review.effective[item.plan.bookmarkId] === "move") && <button type="button" className="review-text-button review-safe__cancel-auto" disabled={busy}
          onClick={() => decide(analysis.auto.filter((item) => review.effective[item.plan.bookmarkId] === "move").map((item) => item.plan.bookmarkId), "keep")}>取消全部低风险自动建议</button>}
        <div className="review-secondary-list">{safeItems.filter((item) => matches(item, query)).map((item) => renderItem(item))}</div>
        {!safeItems.some((item) => matches(item, query)) && <p className="review-muted review-empty-hint">没有匹配的建议。</p>}
        <div className="review-safe__foot">
          <Link to="/manage" className="review-text-button">疑似重复与链接问题，前往书签管理独立核实 <ArrowRight size={13} aria-hidden="true" /></Link>
        </div>
      </div>
    </ReviewDisclosure>

    <div className="review-supplement-group">
      <ReviewDisclosure
        className="review-details"
        summary={<><strong>执行清单与目标树</strong> <span>{review.approvedPlans.length} 条移动</span><ChevronDown size={15} aria-hidden="true" /></>}
      >
        <div className="review-details__body">
          <label className="review-search">
            <span className="sr-only">搜索实际移动的目标树</span>
            <Search size={14} aria-hidden="true" />
            <input value={props.treeQuery} onChange={(event) => props.onTreeQuery(event.target.value)} placeholder="搜索书签标题、URL 或目标目录" />
          </label>
          <p className="review-muted">{props.folderCount} 个匹配目标目录；修改目标后须重新审核</p>
          <div className="preview-tree">{props.tree}</div>
          {!review.approvedPlans.length && <p className="review-muted">没有已批准的移动，书签保持原位。</p>}
          <ReviewDisclosure className="review-evidence review-sub-disclosure" summary={<>已决定的全部条目（{decidedItems.length}）<ChevronDown size={14} aria-hidden="true" /></>}>
            <div className="review-secondary-list">{decidedItems.map((item) => renderItem(item))}</div>
          </ReviewDisclosure>
          {analysis.frameworkGroups.some((group) => frameworks[group.key]) && <ReviewDisclosure className="review-evidence review-sub-disclosure" summary={<>已决定的目录结构 <ChevronDown size={14} aria-hidden="true" /></>}>
            {analysis.frameworkGroups.filter((group) => frameworks[group.key]).map((group) => <div key={group.key} className="review-structure-decision">
              <p>{group.topLevel}，{frameworks[group.key] === "approve" ? "已采用" : "不新建"}</p>
              <button type="button" className="review-text-button" disabled={busy} onClick={() => decideFramework(group, frameworks[group.key] === "approve" ? "keep" : "approve")}>更改目录决定（重新审核其中书签）</button>
            </div>)}
          </ReviewDisclosure>}
        </div>
      </ReviewDisclosure>
      <div className="review-strategy">
        <div className="review-strategy__main">
          <strong>无法可靠分类时</strong>
          <span>{props.unclassifiedHandling === "collect" ? "集中至「未分类」，本次低依据保留原位" : "保留原位置"}</span>
        </div>
        <Link to="/options">查看设置 <ArrowRight size={13} aria-hidden="true" /></Link>
      </div>
      {props.tokenUsage && (
        <AIUsageBar
          variant="grouped"
          usage={props.tokenUsage}
          model={props.model}
          itemCount={review.items.length}
        />
      )}
      <ReviewDisclosure className="review-details" summary={<><strong>方案详情与执行说明</strong> <ChevronDown size={15} aria-hidden="true" /></>}>
        <div className="review-details__body review-details__notes">
          {props.cacheMessage && <p>{props.cacheMessage}</p>}
          {(!props.tokenUsage || !props.model) && <p>本次模型：{props.model || "缓存未记录"}</p>}
          <p>整理前创建完整本地备份，失败则停止。只执行批准的移动，执行后前往报告查看成功与失败详情。</p>
          <p>会清理本次移动后变空的源目录、空祖先与新建空目录；撤销可移回原目录，但不恢复原排序。</p>
          <p>删除或变化项会在执行前再次校验；已不存在的书签不计入有效参与数。</p>
          <button type="button" className="review-text-button" disabled={busy} onClick={props.onRegenerate}>重新选择书签 <ArrowRight size={13} aria-hidden="true" /></button>
        </div>
      </ReviewDisclosure>
    </div>
    <p className="sr-only" role="status" aria-live="polite">{notice}</p>

    <footer className="review-footer">
      {toast && (
        <div
          key={toast.id}
          className="review-toast"
          role="status"
          onMouseEnter={() => setToastPaused(true)}
          onMouseLeave={() => setToastPaused(false)}
          onFocus={() => setToastPaused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setToastPaused(false);
          }}
        >
          <CheckCircle2 className="review-toast__icon" size={16} aria-hidden="true" />
          <span className="review-toast__text">{toast.message}</span>
          {toast.undo && props.onRestore && (
            <button type="button" className="review-toast__undo" disabled={busy} onClick={handleUndoToast}>
              <RotateCcw size={13} aria-hidden="true" />
              撤销
            </button>
          )}
          <button type="button" className="review-toast__close" aria-label="关闭提示" onClick={() => setToast(null)}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="review-footer__meta">
        <span>{review.approvedPlans.length} 条移动已批准</span>
        <strong className={remaining ? "is-pending" : "is-ready"}>{remaining ? `待定 ${pendingCount} 条${pendingFrameworks ? `，${pendingFrameworks} 个目录` : ""}` : "可进行最终确认"}</strong>
      </div>
      <button type="button" className="review-primary" disabled={busy || (!remaining && !review.approvedPlans.length)}
        onClick={continueReview}>{busy ? "正在保存与校验…" : remaining ? "继续审核" : review.approvedPlans.length ? `检查并应用（${review.approvedPlans.length} 条）` : "全部保留原位"}<ArrowRight size={16} aria-hidden="true" /></button>
      {showKeepRemaining && <button type="button" className="review-text-button review-footer__secondary" disabled={busy} onClick={() => setKeepOpen(true)}>其余待定全部保留原位</button>}
      {!remaining && !review.approvedPlans.length && <Link className="review-text-button review-footer__secondary" to="/home">返回首页</Link>}
    </footer>
    {keepOpen && <PreviewDialog label="保留其余待定项" title="将其余待定项保留原位？"
      description={`剩余 ${pendingCount} 条书签将保持原位，${pendingFrameworks} 个待确认目录不新建。已经批准的其他移动保持不变。`}
      busy={busy} onClose={() => setKeepOpen(false)} actions={<>
        <button className="extension-page__wide-secondary" data-dialog-return disabled={busy} onClick={() => setKeepOpen(false)}>继续审核</button>
        <button className="extension-page__wide-primary" disabled={busy} onClick={() => {
          const previousFrameworks = Object.fromEntries(review.pendingFrameworks.map((group) => [group.key, frameworks[group.key]]));
          const previousPlans = Object.fromEntries(review.pending.map((item) => [item.plan.bookmarkId, props.decisions?.[item.plan.bookmarkId]]));
          props.onKeepRemaining();
          setKeepOpen(false);
          showToast(
            "其余待定项已保留原位",
            { frameworks: previousFrameworks, plans: previousPlans },
            "其余待定项已明确保留原位。"
          );
        }}>确认保留原位</button>
      </>}><p>此操作仅保存审核决定，不会移动或删除书签。</p></PreviewDialog>}
    {regenerateOpen && <PreviewDialog label="重新整理方案" title="重新整理这批书签？"
      description="当前审核决定、目标目录调整和待定项会被清除，需要重新选择书签并生成方案。书签本身不会被移动。"
      busy={busy} onClose={() => setRegenerateOpen(false)} actions={<>
        <button className="extension-page__wide-secondary" data-dialog-return disabled={busy} onClick={() => setRegenerateOpen(false)}>继续审核</button>
        <button className="extension-page__wide-primary" disabled={busy} onClick={() => { setRegenerateOpen(false); props.onRegenerate(); }}>重新整理</button>
      </>} />}
  </div>;
}
