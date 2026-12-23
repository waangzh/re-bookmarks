import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode, type RefObject } from "react";
import { Clock, PencilLine, Plus, X } from "lucide-react";
import type { BookmarkImpressionMeta } from "../types";
import { getTopImpressionKeywords } from "../services/semanticIndex";
import { getStorageValue, setStorageValue, STORAGE_KEYS } from "../services/storage";
import { ScrollEdges } from "./ScrollEdges";

type SearchInputProps = InputHTMLAttributes<HTMLInputElement> & { ref: RefObject<HTMLInputElement> };

type SearchKeywordDropdownProps = {
  query: string;
  onQueryChange: (query: string) => void;
  semanticIndex: Record<string, BookmarkImpressionMeta>;
  inputRef?: RefObject<HTMLInputElement>;
  className?: string;
  onOpenChange?: (open: boolean) => void;
  children: (inputProps: SearchInputProps) => ReactNode;
};

const CLOSE_TRANSITION_MS = 230;

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

export function SearchKeywordDropdown({
  query,
  onQueryChange,
  semanticIndex,
  inputRef,
  className = "",
  onOpenChange,
  children,
}: SearchKeywordDropdownProps) {
  const localInputRef = useRef<HTMLInputElement>(null);
  const searchRef = inputRef ?? localInputRef;
  const shellRef = useRef<HTMLDivElement>(null);
  const newKeywordRef = useRef<HTMLInputElement>(null);
  const dropdownId = useId();
  const [focused, setFocused] = useState(false);
  const [savedKeywords, setSavedKeywords] = useState<string[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const [newKeyword, setNewKeyword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);

  const hasQuery = Boolean(query.trim());
  const open = focused && !hasQuery;
  const wasOpenRef = useRef(open);
  const hadQueryRef = useRef(hasQuery);
  const skipEnterTransition = open && hadQueryRef.current;

  const automaticKeywords = useMemo(() => getTopImpressionKeywords(semanticIndex, 6), [semanticIndex]);
  const keywords = savedKeywords ?? automaticKeywords;

  useEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (open && editing) {
      newKeywordRef.current?.focus({ preventScroll: true });
    }
  }, [editing, open]);

  useEffect(() => {
    const prevOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    hadQueryRef.current = hasQuery;

    if (open) {
      setClosing(false);
      return;
    }
    if (hasQuery || !prevOpen || prefersReducedMotion()) {
      setClosing(false);
      return;
    }

    setClosing(true);
    const timer = window.setTimeout(() => setClosing(false), CLOSE_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [hasQuery, open]);

  useEffect(() => {
    let alive = true;
    const load = () => void getStorageValue<unknown>(STORAGE_KEYS.homeSearchKeywords, null).then((value) => {
      if (alive) setSavedKeywords(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : null);
    });
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[STORAGE_KEYS.homeSearchKeywords]) load();
    };
    load();
    const storageChanged = typeof chrome === "undefined" ? undefined : chrome.storage?.onChanged;
    storageChanged?.addListener(changed);
    return () => { alive = false; storageChanged?.removeListener(changed); };
  }, []);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        setFocused(true);
      }
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, [searchRef]);

  useEffect(() => {
    if (!focused) return;
    const close = (event: PointerEvent) => {
      if (!shellRef.current?.contains(event.target as Node)) {
        setEditing(false);
        setError("");
        setFocused(false);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [focused]);

  const saveKeywords = async () => {
    const next = [...draft, newKeyword].map((keyword) => keyword.trim()).filter(Boolean);
    if (new Set(next.map((keyword) => keyword.toLocaleLowerCase())).size !== next.length) {
      setError("标签不能重复");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await setStorageValue(STORAGE_KEYS.homeSearchKeywords, next);
      setSavedKeywords(next);
      if (shellRef.current?.contains(document.activeElement)) searchRef.current?.focus();
      setEditing(false);
    } catch {
      setError("保存失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  const addKeyword = () => {
    if (!newKeyword.trim()) return;
    setDraft((current) => [...current, newKeyword.trim()]);
    setNewKeyword("");
  };

  const removeKeyword = async (index: number) => {
    if (saving) return;
    const next = keywords.filter((_, i) => i !== index);
    setSaving(true);
    setError("");
    if (shellRef.current?.contains(document.activeElement)) searchRef.current?.focus();
    try {
      await setStorageValue(STORAGE_KEYS.homeSearchKeywords, next);
      setSavedKeywords(next);
    } catch {
      setError("删除失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  const renderDrawer = open || (closing && !hasQuery);

  return (
    <div
      ref={shellRef}
      className={`home-search-shell${open ? " home-search-shell--open" : ""}${closing && !open ? " home-search-shell--closing" : ""}${className ? ` ${className}` : ""}`}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setEditing(false);
          setError("");
          setFocused(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          if (editing) {
            setEditing(false);
            setError("");
            searchRef.current?.focus();
            return;
          }
          onQueryChange("");
          searchRef.current?.focus();
          setFocused(false);
          return;
        }
        if (editing || query.trim() || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        if (!open) { setFocused(true); return; }
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".home-search-suggestion, .home-search-edit"));
        if (!buttons.length) return;
        const activeButton = (document.activeElement as HTMLElement | null)?.closest(".home-search-suggestion-row")?.querySelector<HTMLButtonElement>(".home-search-suggestion") ?? (document.activeElement as HTMLButtonElement);
        const index = buttons.indexOf(activeButton);
        const next = index < 0 ? (event.key === "ArrowDown" ? 0 : buttons.length - 1) : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
    >
      {children({
        ref: searchRef,
        onClick: () => setFocused(true),
        role: "combobox",
        "aria-expanded": open,
        "aria-controls": open ? dropdownId : undefined,
        "aria-haspopup": "dialog",
        "aria-autocomplete": "none",
        autoComplete: "off",
      })}
      {renderDrawer && (
        <div
          className={`home-search-drawer${open ? " is-expanded" : " is-closing"}${skipEnterTransition ? " is-instant" : ""}`}
          aria-hidden={!open || undefined}
        >
          <div className="home-search-drawer__inner">
            {editing ? (
              <div
                id={open ? dropdownId : undefined}
                className="home-search-dropdown home-search-dropdown--editing"
                role={open ? "dialog" : undefined}
                aria-label={open ? "快捷搜索标签" : undefined}
              >
                <div className="home-keyword-editor">
                  <ScrollEdges className="home-keyword-editor__scroll">
                    <div className="scroll-edges__viewport">
                      {draft.length > 0 ? (
                        draft.map((keyword, index) => (
                          <div className="home-keyword-editor__row" key={index}>
                            <input
                              aria-label={`编辑标签 ${index + 1}`}
                              value={keyword}
                              maxLength={40}
                              tabIndex={open ? undefined : -1}
                              onChange={(event) => setDraft((current) => current.map((item, i) => (i === index ? event.target.value : item)))}
                            />
                            <button
                              type="button"
                              className="home-keyword-editor__remove"
                              tabIndex={open ? undefined : -1}
                              aria-label={`删除标签 ${keyword || index + 1}`}
                              title={`删除标签 ${keyword || index + 1}`}
                              onClick={() => setDraft((current) => current.filter((_, i) => i !== index))}
                            >
                              <X aria-hidden="true" />
                            </button>
                          </div>
                        ))
                      ) : (
                        <p className="home-keyword-editor__empty">暂无快捷标签，可在下方输入并添加</p>
                      )}
                    </div>
                  </ScrollEdges>
                  <div className="home-keyword-editor__footer">
                    <div className="home-keyword-editor__row home-keyword-editor__row--new">
                      <input
                        ref={newKeywordRef}
                        aria-label="新标签"
                        placeholder="输入新标签"
                        maxLength={40}
                        value={newKeyword}
                        tabIndex={open ? undefined : -1}
                        onChange={(event) => setNewKeyword(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            addKeyword();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="home-keyword-editor__add"
                        tabIndex={open ? undefined : -1}
                        disabled={saving || !newKeyword.trim()}
                        onClick={addKeyword}
                      >
                        <Plus aria-hidden="true" />添加
                      </button>
                    </div>
                    {error && <p className="home-keyword-editor__error" role="alert">{error}</p>}
                    <div className="home-keyword-editor__actions">
                      <button
                        type="button"
                        className="home-keyword-editor__cancel"
                        tabIndex={open ? undefined : -1}
                        disabled={saving}
                        onClick={() => { searchRef.current?.focus(); setEditing(false); setError(""); }}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="home-keyword-editor__save"
                        tabIndex={open ? undefined : -1}
                        disabled={saving}
                        onClick={() => void saveKeywords()}
                      >
                        {saving ? "保存中…" : "保存"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <ScrollEdges id={open ? dropdownId : undefined} className="home-search-dropdown" role={open ? "dialog" : undefined} aria-label={open ? "快捷搜索标签" : undefined}>
                <div className="scroll-edges__viewport">
                  {keywords.length > 0 ? (
                    keywords.map((keyword, index) => (
                      <div
                        className="home-search-suggestion-row"
                        key={keyword}
                        style={{ "--item-index": index } as CSSProperties}
                      >
                        <button
                          className="home-search-suggestion"
                          type="button"
                          tabIndex={open ? undefined : -1}
                          onClick={() => {
                            onQueryChange(keyword);
                            searchRef.current?.focus();
                          }}
                        >
                          <Clock aria-hidden="true" />
                          <span>{keyword}</span>
                        </button>
                        <button
                          className="home-search-suggestion__remove"
                          type="button"
                          tabIndex={open ? undefined : -1}
                          disabled={saving}
                          aria-label={`删除标签 ${keyword}`}
                          title={`删除标签 ${keyword}`}
                          onClick={() => void removeKeyword(index)}
                        >
                          <X aria-hidden="true" />
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="home-search-dropdown__empty">暂无快捷标签，可添加常用搜索词</p>
                  )}
                  {error && <p className="home-search-dropdown__error" role="alert">{error}</p>}
                  <div className="home-search-dropdown__footer">
                    <button
                      className="home-search-edit"
                      type="button"
                      tabIndex={open ? undefined : -1}
                      style={{ "--item-index": Math.min(keywords.length, 6) } as CSSProperties}
                      onClick={() => {
                        setDraft([...keywords]);
                        setNewKeyword("");
                        setError("");
                        setEditing(true);
                      }}
                    >
                      <PencilLine aria-hidden="true" />
                      <span>编辑标签</span>
                    </button>
                  </div>
                </div>
              </ScrollEdges>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
