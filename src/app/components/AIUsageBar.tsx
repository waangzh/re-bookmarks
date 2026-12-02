import { useEffect, useRef, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import type { TokenUsage } from "../types";

type AIUsageBarProps = {
  usage: TokenUsage;
  model?: string;
  itemCount?: number;
  variant?: "standalone" | "grouped";
  defaultOpen?: boolean;
};

const tokenFormatter = new Intl.NumberFormat("zh-CN");

export function formatTokenCount(value: number) {
  return Number.isFinite(value) ? tokenFormatter.format(Math.max(0, Math.round(value))) : "0";
}

export function AIUsageBar({
  usage,
  model,
  itemCount,
  variant = "standalone",
  defaultOpen = false,
}: AIUsageBarProps) {
  const [open, setOpen] = useState(defaultOpen);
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
      setOpen(false);
      setClosing(false);
      closeTimerRef.current = null;
    }, 160);
  };

  const promptTokens = Math.max(0, Math.round(usage.promptTokens || 0));
  const completionTokens = Math.max(0, Math.round(usage.completionTokens || 0));
  const sumTokens = promptTokens + completionTokens;
  const totalTokens = Math.max(0, Math.round(usage.totalTokens || sumTokens));
  const inputShare = sumTokens > 0 ? Math.round((promptTokens / sumTokens) * 100) : 0;
  const outputShare = sumTokens > 0 ? 100 - inputShare : 0;

  const trimmedModel = model?.trim() || "";
  const requestCount = usage.requestCount && usage.requestCount > 0 ? Math.round(usage.requestCount) : undefined;
  const validItemCount = itemCount && itemCount > 0 ? Math.round(itemCount) : undefined;

  const batchLabel = requestCount && validItemCount
    ? `${requestCount} 批 / ${validItemCount} 项`
    : requestCount
      ? `${requestCount} 批`
      : validItemCount
        ? `共 ${validItemCount} 项`
        : "未记录";

  const hasCachedField = usage.cachedTokens !== undefined && Number.isFinite(usage.cachedTokens);
  const cachedTokens = hasCachedField ? Math.max(0, Math.round(usage.cachedTokens!)) : undefined;
  const cacheRate = cachedTokens !== undefined && promptTokens > 0
    ? Math.min(100, Math.round((cachedTokens / promptTokens) * 100))
    : 0;
  const hasCacheHit = (cachedTokens ?? 0) > 0;

  return (
    <details
      open={open}
      className={`ai-usage-bar ai-usage-bar--${variant}${closing ? " is-closing" : ""}`}
    >
      <summary
        className="ai-usage-bar__summary"
        onClick={(event) => {
          event.preventDefault();
          toggle();
        }}
      >
        <span className="ai-usage-bar__lead">
          <Sparkles className="ai-usage-bar__icon" size={14} aria-hidden="true" />
          <strong className="ai-usage-bar__title">AI 调用明细</strong>
          {trimmedModel && (
            <span className="ai-usage-bar__model" title={trimmedModel}>
              {trimmedModel}
            </span>
          )}
        </span>
        <span className="ai-usage-bar__meta">
          {sumTokens > 0 && (
            <span
              className="ai-usage-bar__meter"
              aria-hidden="true"
              title={`输入 ${inputShare}% / 输出 ${outputShare}%`}
            >
              <span className="ai-usage-bar__meter-in" style={{ width: `${inputShare}%` }} />
              <span className="ai-usage-bar__meter-out" style={{ width: `${outputShare}%` }} />
            </span>
          )}
          <span
            className="ai-usage-bar__total"
            aria-label={`总消耗 ${formatTokenCount(totalTokens)} tokens`}
          >
            {formatTokenCount(totalTokens)}
            {!trimmedModel ? " tokens" : ""}
          </span>
        </span>
        <ChevronDown className="ai-usage-bar__chevron" size={14} aria-hidden="true" />
      </summary>
      <div className="ai-usage-bar__panel">
        <div className="ai-usage-bar__inner">
          <dl className="ai-usage-bar__grid">
            <div className="ai-usage-bar__cell">
              <dt>
                <span className="ai-usage-bar__dot ai-usage-bar__dot--in" aria-hidden="true" />
                输入
              </dt>
              <dd>
                {formatTokenCount(promptTokens)}
                <span className="ai-usage-bar__sub">({inputShare}%)</span>
              </dd>
            </div>
            <div className="ai-usage-bar__cell">
              <dt>
                <span className="ai-usage-bar__dot ai-usage-bar__dot--out" aria-hidden="true" />
                输出
              </dt>
              <dd>
                {formatTokenCount(completionTokens)}
                <span className="ai-usage-bar__sub">({outputShare}%)</span>
              </dd>
            </div>
            <div className="ai-usage-bar__cell">
              <dt>请求批次</dt>
              <dd className={!requestCount && !validItemCount ? "is-muted" : undefined}>
                {batchLabel}
              </dd>
            </div>
            <div className="ai-usage-bar__cell">
              <dt>缓存命中</dt>
              {cachedTokens !== undefined ? (
                <dd className={hasCacheHit ? "is-hit" : undefined}>
                  {formatTokenCount(cachedTokens)}
                  <span className="ai-usage-bar__sub">({cacheRate}%)</span>
                </dd>
              ) : (
                <dd className="is-muted">未返回</dd>
              )}
            </div>
          </dl>
        </div>
      </div>
    </details>
  );
}
