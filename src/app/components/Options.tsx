import { PageHeading } from "./PageHeading";
import { Select } from "./Select";
import { Switch } from "./Switch";
import { AIProtocolFields } from "./AIProtocolFields";
import { ModelOptionsList } from "./ModelOptionsList";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  FolderTree,
  KeyRound,
  PanelRight,
  RotateCcw,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type { AIProviderConfig, AIProviderType, Settings } from "../types";
import { AI_PROVIDER_OPTIONS, AI_PROVIDER_PROFILES, modelListUrlFor, protocolFor, getAIOutputTokenLimit, listAIModels, testAIConnection, type AIModelOption } from "../services/aiProvider";
import { requestHistoryPermission } from "../services/history";
import { canOpenExtensionSidebar } from "../services/sidePanel";
import { requestClearPreviewTask } from "../services/previewTask";
import { ensureRequiredHostPermission } from "../services/hostPermissions";
import {
  clearPreviewPlan,
  DEFAULT_CLASSIFY_PROMPT,
  DEFAULT_SETTINGS,
  getModelCatalog,
  MODEL_CATALOG_TTL_MS,
  saveModelCatalog,
} from "../services/storage";
import { useAppStore } from "../store/useAppStore";

/** 把缓存时间描述成「刚刚 / X 分钟前 / X 小时前」，超过 24 小时标记为可能过期 */
function formatCatalogAge(fetchedAt: number): string {
  const elapsed = Date.now() - fetchedAt;
  if (elapsed < 60 * 1000) return "刚刚更新";
  const minutes = Math.floor(elapsed / (60 * 1000));
  if (minutes < 60) return `${minutes} 分钟前更新`;
  const hours = Math.floor(minutes / 60);
  return elapsed < MODEL_CATALOG_TTL_MS
    ? `${hours} 小时前更新`
    : `${hours} 小时前更新，可能已过期`;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const next = canonicalizeValue(record[key]);
      if (next !== undefined) normalized[key] = next;
    }
    return normalized;
  }
  return value;
}

/** 忽略对象键顺序与 undefined 字段差异，准确判断草稿是否相对已保存设置发生改动。 */
export function areSettingsEqual(left: Settings, right: Settings): boolean {
  return JSON.stringify(canonicalizeValue(left)) === JSON.stringify(canonicalizeValue(right));
}

export function Options() {
  const navigate = useNavigate();
  const { settings, loadSettings, saveSettings } = useAppStore();
  const [draft, setDraft] = useState<Settings>(DEFAULT_SETTINGS);
  const [testStatus, setTestStatus] = useState<"idle" | "testing" | "success" | "error">("idle");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [previewCleanupError, setPreviewCleanupError] = useState("");
  const [models, setModels] = useState<AIModelOption[]>([]);
  const [modelStatus, setModelStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [modelMessage, setModelMessage] = useState("");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelFiltering, setModelFiltering] = useState(false);
  const isDirty = !areSettingsEqual(draft, settings);
  const sidebarAvailable = canOpenExtensionSidebar();
  const settingsSaved = message === "设置已保存" && !isDirty && !previewCleanupError;
  const [highlightedModel, setHighlightedModel] = useState(0);
  const modelPicker = useRef<HTMLDivElement>(null);
  const modelInput = useRef<HTMLInputElement>(null);
  const displayedModels = modelFiltering
    ? models.filter((model) => model.id.toLowerCase().includes(draft.provider.model.trim().toLowerCase()))
    : models;
  const modelRequest = useRef<AbortController | null>(null);
  const currentProvider = useRef(draft.provider);
  currentProvider.current = draft.provider;
  const providerProfile = AI_PROVIDER_PROFILES[draft.provider.type];
  const usesResponses = protocolFor(draft.provider) === "responses";
  const effectiveTemperature = draft.provider.sendTemperature === false || !providerProfile.supportsTemperature
    ? undefined : draft.provider.temperature ?? providerProfile.defaultTemperature;
  const defaultOutputTokens = getAIOutputTokenLimit(draft.provider);
  const inheritedOutputPlaceholder = defaultOutputTokens === undefined
    ? "继承默认（按任务自动）"
    : `继承默认：${defaultOutputTokens}`;
  const effectiveTokenParam = usesResponses ? "max_output_tokens"
    : draft.provider.tokenParam && draft.provider.tokenParam !== "auto"
      ? draft.provider.tokenParam : providerProfile.tokenParam;

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    setSaveError("");
  }, [draft]);

  useEffect(() => {
    modelRequest.current?.abort();
    modelRequest.current = null;
    setModelMenuOpen(false);
    setModelStatus("idle");
    setModelMessage("");
    setModels([]);

    // 切换 provider / endpoint / API Key 时，优先展示匹配的本地缓存
    let cancelled = false;
    const provider = draft.provider;
    if (provider.apiKey.trim()) {
      // 用户正在输入不完整地址时不读取缓存，也不把无效 URL 变成未处理异常。
      let catalogUrl: string;
      try { catalogUrl = modelListUrlFor(provider); } catch { return; }
      void getModelCatalog(provider.type, catalogUrl).then((cached) => {
        if (cancelled || !cached) return;
        setModels(cached.models);
        setModelStatus("success");
        setModelMessage(`${cached.models.length} 个缓存模型，${formatCatalogAge(cached.fetchedAt)}`);
      });
    }

    return () => {
      cancelled = true;
      modelRequest.current?.abort();
    };
  }, [draft.provider.type, draft.provider.apiKey, draft.provider.endpoint, draft.provider.modelsPath]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!modelPicker.current?.contains(event.target as Node)) setModelMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [modelMenuOpen]);


  const openModelMenu = () => {
    setModelFiltering(false);
    setHighlightedModel(0);
    setModelMenuOpen(models.length > 0);
  };

  const chooseModel = (id: string) => {
    updateProviderConfig("model", id);
    setModelMenuOpen(false);
    modelInput.current?.focus();
  };

  const handleDetectModels = async () => {
    const provider = draft.provider;
    const controller = new AbortController();
    modelRequest.current?.abort();
    modelRequest.current = controller;
    const isCurrent = () => !controller.signal.aborted &&
      currentProvider.current.type === provider.type &&
      currentProvider.current.apiKey === provider.apiKey &&
      currentProvider.current.endpoint === provider.endpoint &&
      currentProvider.current.modelsPath === provider.modelsPath;
    setModels([]);
    setModelMenuOpen(false);
    setModelStatus("loading");
    setModelMessage("");
    try {
      await ensureRequiredHostPermission();
      if (!isCurrent()) return;
      const available = await listAIModels(provider, controller.signal);
      if (!isCurrent()) return;
      setModels(available);
      setModelStatus("success");
      setModelMessage(`已获取 ${available.length} 个模型`);
      void saveModelCatalog({
        providerType: provider.type,
        endpoint: modelListUrlFor(provider),
        fetchedAt: Date.now(),
        models: available,
      });
    } catch (error) {
      if (!isCurrent()) return;
      // 网络或鉴权失败时，降级展示上次成功检测的列表（可能已过期）
      let catalogUrl: string;
      try { catalogUrl = modelListUrlFor(provider); } catch {
        setModelStatus("error");
        setModelMessage(error instanceof Error ? error.message : "请检查 Base URL 和模型列表路径");
        return;
      }
      const stale = await getModelCatalog(provider.type, catalogUrl, { allowStale: true });
      if (!isCurrent()) return;
      const reason = error instanceof Error ? error.message : "模型检测失败，请稍后重试或手动输入模型名称";
      if (stale?.models.length) {
        setModels(stale.models);
        setModelStatus("error");
        setModelMessage(`${reason} 已展示上次缓存的 ${stale.models.length} 个模型（${formatCatalogAge(stale.fetchedAt)}）。`);
        return;
      }
      setModelStatus("error");
      setModelMessage(reason);
    }
  };

  const updateProvider = (type: AIProviderType) => {
    const defaults = AI_PROVIDER_PROFILES[type];
    setDraft((current) => {
      const providerConfigs = {
        ...current.providerConfigs,
        [current.provider.type]: current.provider,
      };
      const savedConfig = providerConfigs[type];
      const provider = savedConfig
        ? { ...savedConfig, type }
        : {
            type,
            apiKey: "",
            model: defaults.model,
            endpoint: defaults.endpoint,
            temperature: defaults.defaultTemperature,
            maxTokens: undefined,
            tokenParam: "auto" as const,
            jsonMode: "auto" as const,
            enabled: false,
            testedAt: undefined,
          };
      return {
        ...current,
        provider,
        providerConfigs: {
          ...providerConfigs,
          [type]: provider,
        },
      };
    });
    setTestStatus("idle");
    setMessage("");
  };

  const updateProviderConfig = <Key extends keyof AIProviderConfig>(
    key: Key,
    value: AIProviderConfig[Key]
  ) => {
    setDraft((current) => {
      const requiresRetest = key !== "enabled" && key !== "testedAt";
      const provider = { ...current.provider, [key]: value,
        ...(requiresRetest ? { enabled: false, testedAt: undefined } : {}),
      };
      return {
        ...current,
        provider,
        providerConfigs: {
          ...current.providerConfigs,
          [provider.type]: provider,
        },
      };
    });
    setTestStatus("idle");
    setMessage("");
  };

  const handleTestConnection = async () => {
    const providerToTest = draft.provider;
    setTestStatus("testing");
    setMessage("");
    try {
      await ensureRequiredHostPermission();
      if (currentProvider.current !== providerToTest) return;
      await testAIConnection(providerToTest);
      if (currentProvider.current !== providerToTest) return;
      setTestStatus("success");
      setDraft((current) => {
        const provider = { ...current.provider, testedAt: Date.now() };
        return {
          ...current,
          provider,
          providerConfigs: {
            ...current.providerConfigs,
            [provider.type]: provider,
          },
        };
      });
    } catch (error) {
      if (currentProvider.current !== providerToTest) return;
      setTestStatus("error");
      setMessage(error instanceof Error ? error.message : "连接失败，请检查配置");
    }
  };

  const handleHistoryToggle = async (enabled: boolean) => {
    if (!enabled) {
      setDraft((current) => ({ ...current, enableHistory: false }));
      return;
    }
    const granted = await requestHistoryPermission();
    const nextDraft = { ...draft, enableHistory: granted };
    setDraft(nextDraft);
    if (!granted) {
      await saveSettings(nextDraft);
      setMessage("未授予浏览历史权限，常访问书签已保持关闭");
    }
  };

  const handleSave = async () => {
    if (saving) return false;
    setSaving(true);
    setSaveError("");
    try {
      if (isDirty) {
        const nextDraft = {
          ...draft,
          providerConfigs: {
            ...draft.providerConfigs,
            [draft.provider.type]: draft.provider,
          },
        };
        setDraft(nextDraft);
        await saveSettings(nextDraft);
      }
      const cleanupResults = await Promise.allSettled([clearPreviewPlan(), requestClearPreviewTask()]);
      const failedCleanup = cleanupResults.find((result) => result.status === "rejected");
      if (failedCleanup) {
        const detail = failedCleanup.reason instanceof Error ? `：${failedCleanup.reason.message}` : "";
        setPreviewCleanupError(`设置已保存，但清理旧整理任务失败${detail}`);
        return false;
      }
      setPreviewCleanupError("");
      setMessage("设置已保存");
      return true;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "保存设置失败，请重试");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    setDraft(settings);
    setTestStatus("idle");
    setMessage("");
    setSaveError("");
  };

  const handleStartOrganize = async () => {
    if (await handleSave()) navigate("/preview");
  };

  return (
    <div className="extension-page extension-page--settings">
      <div className="extension-page__inner">
        <div className="extension-page__header">
          <PageHeading title="设置" />
        </div>

        <section className="extension-section settings-section settings-section--provider settings-simple">
          <div className="settings-simple__header">
            <span className="settings-disclosure__icon settings-disclosure__icon--ai">
              <Sparkles aria-hidden="true" />
            </span>
            <div>
              <h2 className="extension-section__title">连接 AI 服务</h2>
            </div>
            <span role="status" className={`provider-overview__state${testStatus === "error" ? " is-error" : testStatus === "success" || draft.provider.testedAt ? " is-ready" : ""}`}>
              {testStatus === "testing" ? "连接中" : testStatus === "error" ? "连接失败" : testStatus === "success" || draft.provider.testedAt ? "连接可用" : "尚未测试"}
            </span>
          </div>

          <div className="extension-form provider-form settings-simple__form">
            <div className="extension-field">
              <label>AI 服务</label>
              <Select
                aria-label="AI 服务"
                value={draft.provider.type}
                onChange={(next) => updateProvider(next as AIProviderType)}
                options={AI_PROVIDER_OPTIONS.map((provider) => ({ value: provider.type, label: provider.label }))}
              />
            </div>

            <div className="extension-field">
              <div className="extension-field__label-with-icon">
                <KeyRound aria-hidden="true" />
                <label htmlFor="settings-api-key">API Key</label>
                <span>仅保存在本地</span>
              </div>
              <input
                id="settings-api-key"
                type="password"
                value={draft.provider.apiKey}
                onChange={(event) => updateProviderConfig("apiKey", event.target.value)}
                placeholder="输入服务商提供的 API Key"
                autoComplete="off"
                className="extension-control"
              />
            </div>

            <div className="extension-field">
              <label htmlFor="settings-model">模型</label>
              <div
                ref={modelPicker}
                className="organize-model-picker__control"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setModelMenuOpen(false);
                }}
              >
                <input
                  ref={modelInput}
                  id="settings-model"
                  type="text"
                  autoComplete="off"
                  value={draft.provider.model}
                  onClick={openModelMenu}
                  onChange={(event) => {
                    updateProviderConfig("model", event.target.value);
                    setModelFiltering(true);
                    setHighlightedModel(0);
                    setModelMenuOpen(models.length > 0);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      if (!models.length) return;
                      event.preventDefault();
                      if (!modelMenuOpen) {
                        openModelMenu();
                      } else if (displayedModels.length) {
                        const direction = event.key === "ArrowDown" ? 1 : -1;
                        setHighlightedModel((current) => (current + direction + displayedModels.length) % displayedModels.length);
                      }
                    } else if (event.key === "Enter" && modelMenuOpen && displayedModels[highlightedModel]) {
                      event.preventDefault();
                      chooseModel(displayedModels[highlightedModel].id);
                    } else if (event.key === "Escape") {
                      setModelMenuOpen(false);
                    }
                  }}
                  placeholder={providerProfile.model}
                  className="extension-control organize-model-picker__input"
                  role="combobox"
                  aria-expanded={modelMenuOpen}
                  aria-controls="settings-model-options"
                  aria-autocomplete="list"
                  aria-activedescendant={modelMenuOpen && displayedModels[highlightedModel]
                    ? `settings-model-option-${highlightedModel}` : undefined}
                />
                <button
                  type="button"
                  className={`organize-model-picker__toggle${modelMenuOpen ? " is-open" : ""}`}
                  disabled={!models.length}
                  aria-label={modelMenuOpen ? "收起模型列表" : "展开模型列表"}
                  aria-expanded={modelMenuOpen}
                  aria-controls="settings-model-options"
                  onClick={() => {
                    modelInput.current?.focus();
                    if (modelMenuOpen) setModelMenuOpen(false);
                    else openModelMenu();
                  }}
                >
                  <ChevronDown aria-hidden="true" />
                </button>
                {modelMenuOpen && (
                  <ModelOptionsList id="settings-model-options" highlightedIndex={highlightedModel}>
                    {displayedModels.length ? displayedModels.map((model, index) => (
                      <li
                        id={`settings-model-option-${index}`}
                        key={model.id}
                        role="option"
                        aria-selected={model.id === draft.provider.model}
                        className={`organize-model-picker__option${model.id === draft.provider.model ? " is-selected" : ""}${index === highlightedModel ? " is-highlighted" : ""}`}
                        onMouseEnter={() => setHighlightedModel(index)}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => chooseModel(model.id)}
                      >
                        <span>{model.id}</span>
                        <Check aria-hidden="true" />
                      </li>
                    )) : <li className="organize-model-picker__empty">未找到匹配模型，可直接使用当前输入值</li>}
                  </ModelOptionsList>
                )}
              </div>
            </div>

            <div className="settings-connection-actions">
              <button
                type="button"
                onClick={() => void handleDetectModels()}
                disabled={!draft.provider.apiKey.trim() || modelStatus === "loading"}
                className="extension-page__wide-secondary extension-page__wide-secondary--blue provider-test-button"
              >
                <RefreshCw aria-hidden="true" />
                {modelStatus === "loading" ? "检测中..." : "检测模型"}
              </button>
              <button type="button" onClick={handleTestConnection} disabled={!draft.provider.apiKey.trim() || testStatus === "testing"} className="extension-page__wide-secondary provider-test-button">
                <FlaskConical aria-hidden="true" />
                {testStatus === "testing" ? "正在连接..." : "测试连接"}
              </button>
            </div>
            {modelMessage && (
              <p className="settings-model-status" role={modelStatus === "error" ? "alert" : "status"} aria-live="polite">
                {modelMessage}
              </p>
            )}

            <div className="extension-switch-row">
              <div>
                <div id="settings-ai-consent" className="extension-switch-row__title">允许 AI 分类</div>
                <div id="settings-ai-consent-details" className="extension-switch-row__hint">发送标题、{draft.sendFullUrl ? "完整" : "脱敏"} URL、目录及网页元数据；移动前需确认。</div>
              </div>
              <Switch
                aria-labelledby="settings-ai-consent"
                aria-describedby="settings-ai-consent-details"
                checked={Boolean(draft.provider.enabled)}
                disabled={!draft.provider.testedAt && testStatus !== "success"}
                onCheckedChange={(checked) => updateProviderConfig("enabled", checked)}
              />
            </div>

            <button type="button" onClick={() => void handleStartOrganize()} disabled={saving || !draft.provider.enabled} className="extension-page__wide-secondary extension-page__wide-secondary--blue">
              <Sparkles aria-hidden="true" />开始整理
            </button>

            {testStatus === "error" && (
              <div className="extension-status extension-status--error">
                <AlertCircle aria-hidden="true" />
                <span>
                  <strong>连接失败</strong>
                  <small>{message || "请检查 API Key；技术参数可在高级设置中调整。"}</small>
                </span>
              </div>
            )}
          </div>
        </section>

        <div className="settings-navigation">
        <section className="extension-section settings-section settings-section--expert">
          <details className="settings-disclosure">
            <summary className="settings-disclosure__summary">
              <span className="settings-disclosure__intro">
                <span className="settings-disclosure__icon settings-disclosure__icon--expert">
                  <SlidersHorizontal aria-hidden="true" />
                </span>
                <span>
                  <h2 className="extension-section__title">高级设置</h2>
                </span>
              </span>
              <ChevronRight className="settings-disclosure__chevron" aria-hidden="true" />
            </summary>
            <div className="settings-disclosure__body">
              <div className="extension-form provider-form">
                <div className="extension-field">
                  <label htmlFor="provider-endpoint">Base URL</label>
                  <input
                    id="provider-endpoint"
                    type="url"
                    value={draft.provider.endpoint ?? ""}
                    onChange={(event) => updateProviderConfig("endpoint", event.target.value)}
                    placeholder={providerProfile.endpoint}
                    className="extension-control"
                  />
                </div>

                <AIProtocolFields config={draft.provider} idPrefix="provider" onChange={updateProviderConfig} />

                <div className="provider-form__grid">
                  <div className="extension-field">
                    <label htmlFor="provider-temperature">Temperature</label>
                    <input
                      id="provider-temperature"
                      type="number"
                      min="0"
                      max="2"
                      step="0.1"
                      value={effectiveTemperature ?? ""}
                      disabled={!providerProfile.supportsTemperature || draft.provider.sendTemperature === false}
                      onChange={(event) => updateProviderConfig(
                        "temperature",
                        event.target.value === "" ? undefined : Number(event.target.value)
                      )}
                      placeholder="不发送"
                      className="extension-control"
                    />
                    {providerProfile.supportsTemperature && (
                      <label className="provider-temperature-toggle">
                        <input type="checkbox" checked={draft.provider.sendTemperature !== false}
                          onChange={(event) => updateProviderConfig("sendTemperature", event.target.checked)} />
                        发送 Temperature（模型不支持时关闭）
                      </label>
                    )}
                  </div>
                  <div className="extension-field">
                    <label htmlFor="provider-max-tokens">默认回复上限（tokens）</label>
                    <input
                      id="provider-max-tokens"
                      type="number"
                      min={usesResponses ? 16 : 1}
                      step="1"
                      value={draft.provider.maxTokens ?? ""}
                      onChange={(event) => updateProviderConfig(
                        "maxTokens",
                        event.target.value === "" ? undefined : Number(event.target.value)
                      )}
                      placeholder="按任务自动"
                      className="extension-control"
                    />
                  </div>
                  <div className="extension-field">
                    <label htmlFor="provider-token-param">Token 参数</label>
                    <Select
                      id="provider-token-param"
                      value={usesResponses ? "auto" : draft.provider.tokenParam ?? "auto"}
                      disabled={usesResponses}
                      onChange={(next) => updateProviderConfig(
                        "tokenParam",
                        next as AIProviderConfig["tokenParam"]
                      )}
                      options={[
                        { value: "auto", label: `自动（${usesResponses ? "max_output_tokens" : providerProfile.tokenParam}）` },
                        { value: "max_tokens", label: "max_tokens" },
                        { value: "max_completion_tokens", label: "max_completion_tokens" },
                      ]}
                    />
                  </div>
                  <div className="extension-field">
                    <label htmlFor="provider-json-mode">JSON mode</label>
                    <Select
                      id="provider-json-mode"
                      value={draft.provider.jsonMode ?? "auto"}
                      disabled={!providerProfile.supportsJsonMode}
                      onChange={(next) => updateProviderConfig(
                        "jsonMode",
                        next as AIProviderConfig["jsonMode"]
                      )}
                      options={[
                        { value: "auto", label: "按任务自动" },
                        { value: "on", label: "始终开启" },
                        { value: "off", label: "始终关闭" },
                      ]}
                    />
                  </div>
                </div>

                <div className="extension-field">
                  <strong>按任务覆盖回复上限（可选）</strong>
                </div>
                <div className="provider-form__grid">
                  <div className="extension-field">
                    <label htmlFor="provider-classification-max-tokens">书签分类上限（tokens）</label>
                    <input
                      id="provider-classification-max-tokens"
                      type="number"
                      min={usesResponses ? 16 : 1}
                      step="1"
                      value={draft.provider.classificationMaxTokens ?? ""}
                      onChange={(event) => updateProviderConfig(
                        "classificationMaxTokens",
                        event.target.value === "" ? undefined : Number(event.target.value)
                      )}
                      placeholder={inheritedOutputPlaceholder}
                      className="extension-control"
                    />
                  </div>
                  <div className="extension-field">
                    <label htmlFor="provider-impression-max-tokens">用途识别上限（tokens）</label>
                    <input
                      id="provider-impression-max-tokens"
                      type="number"
                      min={usesResponses ? 16 : 1}
                      step="1"
                      value={draft.provider.impressionMaxTokens ?? ""}
                      onChange={(event) => updateProviderConfig(
                        "impressionMaxTokens",
                        event.target.value === "" ? undefined : Number(event.target.value)
                      )}
                      placeholder={inheritedOutputPlaceholder}
                      className="extension-control"
                    />
                  </div>
                </div>

                <div className="extension-field">
                  <div className="extension-field__label-row">
                    <label>自定义 Prompt</label>
                    <button
                      type="button"
                      className="extension-text-button"
                      onClick={() => setDraft({ ...draft, customPrompt: DEFAULT_CLASSIFY_PROMPT })}
                    >
                      <RotateCcw className="w-3 h-3" />
                      恢复默认
                    </button>
                  </div>
                  <textarea
                    value={draft.customPrompt ?? DEFAULT_CLASSIFY_PROMPT}
                    onChange={(event) => setDraft({ ...draft, customPrompt: event.target.value })}
                    placeholder={DEFAULT_CLASSIFY_PROMPT}
                    rows={8}
                    className="extension-control extension-textarea"
                  />
                  <p>请保留输出 schema 中的 id、categoryPath、confidence 和 reason。</p>
                </div>

                <div className="extension-summary-panel provider-summary">
                  <div className="provider-summary__chips" aria-label="当前请求配置">
                    <span>{effectiveTokenParam}</span>
                    <span>{providerProfile.supportsJsonMode ? "JSON 可用" : "Prompt JSON"}</span>
                    <span>{effectiveTemperature === undefined ? "无 temperature" : `temperature ${effectiveTemperature}`}</span>
                  </div>
                </div>
              </div>
            </div>
          </details>
        </section>

        <section className="extension-section settings-section">
          <details className="settings-disclosure">
            <summary className="settings-disclosure__summary">
              <span className="settings-disclosure__intro">
                <span className="settings-disclosure__icon">
                  <FolderTree aria-hidden="true" />
                </span>
                <span>
                  <h2 className="extension-section__title">整理选项</h2>
                </span>
              </span>
              <ChevronRight className="settings-disclosure__chevron" aria-hidden="true" />
            </summary>
            <div className="settings-disclosure__body">
            <div className="extension-settings-list">
              <div className="extension-switch-row">
                <div>
                  <div className="extension-switch-row__title">允许嵌套文件夹</div>
                </div>
                <Switch
                  aria-label="允许嵌套文件夹"
                  checked={draft.allowNestedFolders}
                  onCheckedChange={(checked) => setDraft({ ...draft, allowNestedFolders: checked })}
                />
              </div>

              {draft.allowNestedFolders && (
                <div className="extension-field">
                  <label>最大嵌套层级</label>
                  <Select
                    value={String(draft.maxNestingLevel)}
                    onChange={(next) => setDraft({ ...draft, maxNestingLevel: Number(next) })}
                    options={[
                      { value: "1", label: "1 级" },
                      { value: "2", label: "2 级" },
                      { value: "3", label: "3 级" },
                    ]}
                  />
                </div>
              )}

              <div className="extension-field">
                <label>一级文件夹数量上限</label>
                <Select
                  value={String(draft.maxTopLevelFolders)}
                  onChange={(next) => setDraft({ ...draft, maxTopLevelFolders: Number(next) })}
                  options={[
                    { value: "4", label: "4 个" },
                    { value: "6", label: "6 个" },
                    { value: "8", label: "8 个" },
                    { value: "10", label: "10 个" },
                    { value: "12", label: "12 个" },
                  ]}
                />
              </div>

              {draft.allowNestedFolders && draft.maxNestingLevel > 1 && (
                <div className="extension-field">
                  <label>每个一级文件夹的子文件夹上限</label>
                  <Select
                    value={String(draft.maxSubfoldersPerFolder)}
                    onChange={(next) => setDraft({ ...draft, maxSubfoldersPerFolder: Number(next) })}
                    options={[
                      { value: "0", label: "不创建子文件夹" },
                      { value: "2", label: "2 个" },
                      { value: "3", label: "3 个" },
                      { value: "4", label: "4 个" },
                      { value: "6", label: "6 个" },
                    ]}
                  />
                </div>
              )}

              <div className="extension-field">
                <label>无法可靠分类时</label>
                <Select
                  value={draft.unclassifiedHandling}
                  onChange={(next) => setDraft({ ...draft, unclassifiedHandling: next as Settings["unclassifiedHandling"] })}
                  options={[
                    { value: "preserveSourcePath", label: "保持原位置（推荐）" },
                    { value: "collect", label: "全部放入“未分类”文件夹" },
                  ]}
                />
              </div>

              <div className="extension-switch-row">
                <div>
                  <div className="extension-switch-row__title">发送完整 URL</div>
                  <div className="extension-switch-row__hint">包含查询参数和 # 片段，可能含敏感信息</div>
                </div>
                <Switch
                  aria-label="发送完整 URL"
                  checked={draft.sendFullUrl}
                  onCheckedChange={(checked) => setDraft({ ...draft, sendFullUrl: checked })}
                />
              </div>
            </div>
            </div>
          </details>
        </section>

        <section className="extension-section settings-section">
          <details className="settings-disclosure">
            <summary className="settings-disclosure__summary">
              <span className="settings-disclosure__intro">
                <span className="settings-disclosure__icon">
                  <ShieldCheck aria-hidden="true" />
                </span>
                <span>
                  <h2 className="extension-section__title">隐私与权限</h2>
                </span>
              </span>
              <ChevronRight className="settings-disclosure__chevron" aria-hidden="true" />
            </summary>
            <div className="settings-disclosure__body">
            <div className="extension-settings-list">
              <div className="extension-switch-row">
                <div>
                  <div className="extension-switch-row__title">启用常访问书签</div>
                  <div className="extension-switch-row__hint">需要浏览历史权限，数据仅本地处理</div>
                </div>
                <Switch
                  aria-label="启用常访问书签"
                  checked={draft.enableHistory}
                  onCheckedChange={(checked) => void handleHistoryToggle(checked)}
                />
              </div>

              <div className="extension-privacy">
                <ul className="extension-copy-list">
                  <li>API Key 仅保存到浏览器本地</li>
                  <li>默认不发送完整 URL 到 AI</li>
                  <li>浏览历史不会发送给 AI</li>
                  <li>所有书签移动都在用户确认后执行</li>
                </ul>
              </div>
            </div>
            </div>
          </details>
        </section>

        <section className="extension-section settings-section settings-action-entry">
          <div className="settings-action-entry__row">
            <div className="settings-disclosure__intro">
              <span className="settings-disclosure__icon">
                <PanelRight aria-hidden="true" />
              </span>
              <span>
                <h2 id="settings-action-entry-label" className="extension-section__title">打开方式</h2>
                <p id="settings-action-entry-desc" className="settings-action-entry__desc">点击扩展图标时打开</p>
              </span>
            </div>
            <div
              id="settings-action-entry"
              className="settings-action-entry__segmented"
              role="radiogroup"
              aria-labelledby="settings-action-entry-label"
              aria-describedby="settings-action-entry-desc"
            >
              {([
                { value: "popup", label: "弹窗" },
                { value: "sidebar", label: "侧边栏" },
              ] as const).map((option, index, list) => {
                const currentEntry = sidebarAvailable ? draft.actionEntry : "popup";
                const active = currentEntry === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    tabIndex={active ? 0 : -1}
                    disabled={!sidebarAvailable}
                    className={`settings-action-entry__option${active ? " is-active" : ""}`}
                    onClick={() => setDraft({ ...draft, actionEntry: option.value })}
                    onKeyDown={(event) => {
                      if (!sidebarAvailable) return;
                      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                      event.preventDefault();
                      const step = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
                      const nextIndex = (index + step + list.length) % list.length;
                      const nextOption = list[nextIndex];
                      setDraft({ ...draft, actionEntry: nextOption.value });
                      const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
                      buttons?.[nextIndex]?.focus();
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
          {!sidebarAvailable && <p className="settings-action-entry__hint">当前浏览器不支持直接打开侧边栏，将使用弹窗。</p>}
        </section>

        </div>

        {message && !settingsSaved && testStatus !== "error" && (
          <div className="extension-status extension-status--success">
            <Check className="w-4 h-4 extension-status__icon" />
            <span className="text-sm extension-status__text">{message}</span>
          </div>
        )}

        <div className={`settings-save-bar${isDirty ? " is-dirty" : ""}`}>
          <div className="settings-save-bar__inner">
            <div className="settings-save-bar__status" role="status" aria-live="polite">
              {saveError || previewCleanupError ? (
                <span className="settings-save-bar__badge is-error">
                  <AlertCircle aria-hidden="true" />
                  {saveError || previewCleanupError}
                </span>
              ) : isDirty ? (
                <span className="settings-save-bar__badge is-dirty">
                  <span className="settings-save-bar__dot" aria-hidden="true" />
                  有未保存的更改
                </span>
              ) : settingsSaved ? (
                <span className="settings-save-bar__badge is-saved">
                  <Check aria-hidden="true" />
                  设置已保存
                </span>
              ) : (
                <span className="settings-save-bar__badge is-clean">所有设置已同步</span>
              )}
            </div>
            <div className="settings-save-bar__actions">
              {isDirty && (
                <button
                  type="button"
                  onClick={handleDiscard}
                  disabled={saving}
                  className="extension-page__wide-secondary settings-save-bar__discard"
                >
                  还原
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || (!isDirty && !previewCleanupError)}
                className="extension-page__wide-primary settings-save-bar__submit"
                aria-live="polite"
              >
                {saving ? "保存中…" : settingsSaved ? <><Check className="w-4 h-4" />已保存</> :
                  !isDirty && previewCleanupError ? "重试清理" : "保存设置"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
