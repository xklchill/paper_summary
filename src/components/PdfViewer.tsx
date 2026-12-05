import { memo, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  DEFAULT_HIGHLIGHT_COLOR,
  type PdfHighlight,
  type PdfHighlightRect,
} from '@/types';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const COMPACT_SCALE = 1.15;
/** Closer to typical in-browser PDF reading width */
const READING_SCALE = 1.65;
const CLICK_MOVE_TOLERANCE = 6;

export interface PdfHighlightDraft {
  page: number;
  text: string;
  rects: PdfHighlightRect[];
  color: string;
}

interface PdfViewerProps {
  url: string | null;
  fileName?: string;
  highlights?: PdfHighlight[];
  activeHighlightId?: string | null;
  busy?: boolean;
  onCreateHighlight?: (draft: PdfHighlightDraft) => void;
  onUpdateHighlightNote?: (id: string, note: string) => void;
  onDeleteHighlight?: (id: string) => void;
  onActiveHighlightChange?: (id: string | null) => void;
}

interface PendingSelection {
  page: number;
  text: string;
  rects: PdfHighlightRect[];
  anchor: { left: number; top: number };
}

interface HoverTip {
  id: string;
  left: number;
  top: number;
}

function paintHighlightLayer(
  layer: HTMLElement,
  highlights: PdfHighlight[],
  activeId: string | null | undefined,
) {
  layer.replaceChildren();
  for (const highlight of highlights) {
    for (const rect of highlight.rects) {
      const mark = document.createElement('div');
      mark.className = 'pdf-highlight-mark';
      if (highlight.id === activeId) mark.classList.add('is-active');
      mark.dataset.highlightId = highlight.id;
      mark.style.left = `${rect.x * 100}%`;
      mark.style.top = `${rect.y * 100}%`;
      mark.style.width = `${rect.w * 100}%`;
      mark.style.height = `${rect.h * 100}%`;
      mark.style.background = highlight.color || DEFAULT_HIGHLIGHT_COLOR;
      layer.appendChild(mark);
    }
  }
}

function pointInRect(x: number, y: number, rect: PdfHighlightRect): boolean {
  return x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h;
}

function findHighlightAtPoint(
  pagesRoot: HTMLElement,
  highlights: PdfHighlight[],
  clientX: number,
  clientY: number,
): PdfHighlight | null {
  const pageEls = pagesRoot.querySelectorAll<HTMLElement>('.pdf-page');
  for (const pageEl of pageEls) {
    const box = pageEl.getBoundingClientRect();
    if (
      clientX < box.left ||
      clientX > box.right ||
      clientY < box.top ||
      clientY > box.bottom ||
      box.width <= 0 ||
      box.height <= 0
    ) {
      continue;
    }
    const page = Number(pageEl.dataset.page);
    if (!Number.isFinite(page)) continue;
    const nx = (clientX - box.left) / box.width;
    const ny = (clientY - box.top) / box.height;
    const pageHighlights = highlights.filter((h) => h.page === page);
    for (let i = pageHighlights.length - 1; i >= 0; i -= 1) {
      const highlight = pageHighlights[i];
      if (highlight.rects.some((rect) => pointInRect(nx, ny, rect))) {
        return highlight;
      }
    }
  }
  return null;
}

function selectionRectsForPage(
  range: Range,
  pageEl: HTMLElement,
): PdfHighlightRect[] {
  const pageBox = pageEl.getBoundingClientRect();
  if (pageBox.width <= 0 || pageBox.height <= 0) return [];

  const rects: PdfHighlightRect[] = [];
  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width < 1 || rect.height < 1) continue;
    const overlapLeft = Math.max(rect.left, pageBox.left);
    const overlapTop = Math.max(rect.top, pageBox.top);
    const overlapRight = Math.min(rect.right, pageBox.right);
    const overlapBottom = Math.min(rect.bottom, pageBox.bottom);
    if (overlapRight - overlapLeft < 1 || overlapBottom - overlapTop < 1) continue;

    rects.push({
      x: (overlapLeft - pageBox.left) / pageBox.width,
      y: (overlapTop - pageBox.top) / pageBox.height,
      w: (overlapRight - overlapLeft) / pageBox.width,
      h: (overlapBottom - overlapTop) / pageBox.height,
    });
  }
  return mergeCloseRects(rects);
}

/** Merge nearly-collinear fragment rects so overlays look like continuous lines. */
function mergeCloseRects(rects: PdfHighlightRect[]): PdfHighlightRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: PdfHighlightRect[] = [];
  for (const rect of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - rect.y) < 0.008 &&
      Math.abs(prev.h - rect.h) < 0.012 &&
      rect.x <= prev.x + prev.w + 0.012
    ) {
      const right = Math.max(prev.x + prev.w, rect.x + rect.w);
      const bottom = Math.max(prev.y + prev.h, rect.y + rect.h);
      const left = Math.min(prev.x, rect.x);
      const top = Math.min(prev.y, rect.y);
      prev.x = left;
      prev.y = top;
      prev.w = right - left;
      prev.h = bottom - top;
    } else {
      merged.push({ ...rect });
    }
  }
  return merged;
}

function truncate(text: string, max = 160): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, max - 1)}…`;
}

export const PdfViewer = memo(function PdfViewer({
  url,
  fileName,
  highlights = [],
  activeHighlightId = null,
  busy = false,
  onCreateHighlight,
  onUpdateHighlightNote,
  onDeleteHighlight,
  onActiveHighlightChange,
}: PdfViewerProps) {
  const pagesRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const renderGenRef = useRef(0);
  const compactScaleRef = useRef(COMPACT_SCALE);
  const highlightsRef = useRef(highlights);
  const activeHighlightIdRef = useRef(activeHighlightId);
  const openInspectAfterActiveRef = useRef(false);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);

  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(COMPACT_SCALE);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchStatus, setSearchStatus] = useState('');
  const [fullText, setFullText] = useState('');
  const [pending, setPending] = useState<PendingSelection | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [hoverCursor, setHoverCursor] = useState(false);

  highlightsRef.current = highlights;
  activeHighlightIdRef.current = activeHighlightId;

  const inspected = inspectId
    ? highlights.find((h) => h.id === inspectId) ?? null
    : null;
  const hovered = hoverTip
    ? highlights.find((h) => h.id === hoverTip.id) ?? null
    : null;

  const openInspector = (highlight: PdfHighlight) => {
    setPending(null);
    setHoverTip(null);
    setInspectId(highlight.id);
    setNoteDraft(highlight.note);
    onActiveHighlightChange?.(highlight.id);
  };

  const closeInspector = () => {
    setInspectId(null);
    setNoteDraft('');
  };

  useEffect(() => {
    let cancelled = false;
    let loaded: pdfjs.PDFDocumentProxy | null = null;

    async function load() {
      setDoc(null);
      setPageCount(0);
      setError(null);
      setSearchStatus('');
      setFullText('');
      setExpanded(false);
      setScale(COMPACT_SCALE);
      setPending(null);
      setHoverTip(null);
      closeInspector();
      compactScaleRef.current = COMPACT_SCALE;
      if (pagesRef.current) pagesRef.current.innerHTML = '';

      if (!url) return;

      setLoading(true);
      try {
        const loadingTask = pdfjs.getDocument({ url });
        loaded = await loadingTask.promise;
        if (cancelled) {
          await loaded.destroy();
          return;
        }
        setDoc(loaded);
        setPageCount(loaded.numPages);
      } catch {
        if (!cancelled) {
          setError('无法解析 PDF 文件。请确认文件未损坏，或尝试重新上传。');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
      if (loaded) {
        void loaded.destroy();
      }
    };
  }, [url]);

  useEffect(() => {
    if (!doc || !pagesRef.current) return;

    const gen = ++renderGenRef.current;
    const container = pagesRef.current;
    container.innerHTML = '';
    setRendering(true);
    setError(null);
    setSearchStatus('');
    setPending(null);

    const tasks: pdfjs.RenderTask[] = [];
    const textLayers: pdfjs.TextLayer[] = [];

    async function renderAll() {
      const texts: string[] = [];
      try {
        for (let pageNum = 1; pageNum <= doc!.numPages; pageNum += 1) {
          if (gen !== renderGenRef.current) return;

          const page = await doc!.getPage(pageNum);
          const viewport = page.getViewport({ scale });
          const outputScale = window.devicePixelRatio || 1;

          const pageEl = document.createElement('div');
          pageEl.className = 'pdf-page';
          pageEl.dataset.page = String(pageNum);
          pageEl.setAttribute('aria-label', `第 ${pageNum} 页`);
          pageEl.style.width = `${viewport.width}px`;
          pageEl.style.height = `${viewport.height}px`;
          pageEl.style.setProperty('--scale-factor', String(scale));

          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          if (!context) continue;

          canvas.width = Math.floor(viewport.width * outputScale);
          canvas.height = Math.floor(viewport.height * outputScale);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;

          const label = document.createElement('div');
          label.className = 'pdf-page-label';
          label.textContent = `${pageNum} / ${doc!.numPages}`;

          const highlightLayer = document.createElement('div');
          highlightLayer.className = 'pdf-highlight-layer';
          highlightLayer.setAttribute('aria-hidden', 'true');

          const textLayerDiv = document.createElement('div');
          textLayerDiv.className = 'textLayer';

          pageEl.appendChild(label);
          pageEl.appendChild(canvas);
          pageEl.appendChild(highlightLayer);
          pageEl.appendChild(textLayerDiv);
          container.appendChild(pageEl);

          const transform =
            outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

          const task = page.render({
            canvasContext: context,
            viewport,
            transform,
          });
          tasks.push(task);
          await task.promise;

          if (gen !== renderGenRef.current) return;

          const textContent = await page.getTextContent();
          const textLayer = new pdfjs.TextLayer({
            textContentSource: textContent,
            container: textLayerDiv,
            viewport,
          });
          textLayers.push(textLayer);
          await textLayer.render();

          if (gen !== renderGenRef.current) return;

          const pageHighlights = highlightsRef.current.filter((h) => h.page === pageNum);
          paintHighlightLayer(highlightLayer, pageHighlights, activeHighlightIdRef.current);

          const text = textContent.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ');
          texts.push(text);
        }

        if (gen === renderGenRef.current) {
          setFullText(texts.join('\n'));
          setRendering(false);
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('Rendering cancelled')) {
          return;
        }
        if (gen === renderGenRef.current) {
          setError('渲染 PDF 失败');
          setRendering(false);
        }
      }
    }

    void renderAll();

    return () => {
      renderGenRef.current += 1;
      for (const task of tasks) {
        try {
          task.cancel();
        } catch {
          /* ignore */
        }
      }
      for (const layer of textLayers) {
        try {
          layer.cancel();
        } catch {
          /* ignore */
        }
      }
    };
  }, [doc, scale]);

  useEffect(() => {
    const root = pagesRef.current;
    if (!root) return;
    const focusId = inspectId ?? activeHighlightId;
    for (const pageEl of root.querySelectorAll<HTMLElement>('.pdf-page')) {
      const pageNum = Number(pageEl.dataset.page);
      const layer = pageEl.querySelector<HTMLElement>('.pdf-highlight-layer');
      if (!layer || !Number.isFinite(pageNum)) continue;
      paintHighlightLayer(
        layer,
        highlights.filter((h) => h.page === pageNum),
        focusId,
      );
    }
  }, [highlights, activeHighlightId, inspectId]);

  useEffect(() => {
    if (!activeHighlightId || !pagesRef.current || rendering) return;
    const highlight = highlights.find((h) => h.id === activeHighlightId);
    if (!highlight) return;
    const pageEl = pagesRef.current.querySelector(`[data-page="${highlight.page}"]`);
    pageEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });

    if (openInspectAfterActiveRef.current) {
      openInspectAfterActiveRef.current = false;
      openInspector(highlight);
    }
  }, [activeHighlightId, highlights, rendering, pageCount]);

  useEffect(() => {
    if (!inspectId) return;
    if (!highlights.some((h) => h.id === inspectId)) {
      closeInspector();
    }
  }, [highlights, inspectId]);

  useEffect(() => {
    if (!expanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pending) {
        setPending(null);
        return;
      }
      if (inspectId) {
        closeInspector();
        return;
      }
      setExpanded(false);
      setScale(compactScaleRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded, pending, inspectId]);

  useEffect(() => {
    const onScroll = () => {
      setPending(null);
      setHoverTip(null);
    };
    const wrap = wrapRef.current;
    wrap?.addEventListener('scroll', onScroll, { passive: true });
    return () => wrap?.removeEventListener('scroll', onScroll);
  }, [url]);

  const toggleExpanded = () => {
    setPending(null);
    setHoverTip(null);
    if (expanded) {
      setExpanded(false);
      setScale(compactScaleRef.current);
    } else {
      compactScaleRef.current = scale;
      setExpanded(true);
      setScale(READING_SCALE);
    }
  };

  const handleSearch = () => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      setSearchStatus('请输入搜索关键词');
      return;
    }
    if (!fullText.toLowerCase().includes(q)) {
      setSearchStatus('全文未找到匹配内容');
      return;
    }

    const pages = fullText.split('\n');
    const hitPages: number[] = [];
    pages.forEach((text, idx) => {
      if (text.toLowerCase().includes(q)) hitPages.push(idx + 1);
    });

    setSearchStatus(
      hitPages.length > 0
        ? `找到匹配，出现在第 ${hitPages.slice(0, 8).join('、')}${hitPages.length > 8 ? '…' : ''} 页`
        : '全文未找到匹配内容',
    );

    const first = hitPages[0];
    if (first && pagesRef.current) {
      const el = pagesRef.current.querySelector(`[data-page="${first}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const buildPendingFromSelection = (): PendingSelection | null => {
    if (!onCreateHighlight || !pagesRef.current) return null;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (text.length < 2) return null;

    const range = selection.getRangeAt(0);
    const pageEls = Array.from(pagesRef.current.querySelectorAll<HTMLElement>('.pdf-page'));
    let bestPage: HTMLElement | null = null;
    let bestRects: PdfHighlightRect[] = [];
    let bestArea = 0;

    for (const pageEl of pageEls) {
      const rects = selectionRectsForPage(range, pageEl);
      const area = rects.reduce((sum, r) => sum + r.w * r.h, 0);
      if (area > bestArea) {
        bestPage = pageEl;
        bestRects = rects;
        bestArea = area;
      }
    }

    if (!bestPage || bestRects.length === 0) return null;
    const page = Number(bestPage.dataset.page);
    if (!Number.isFinite(page)) return null;

    const wrapBox = wrapRef.current?.getBoundingClientRect();
    const lastClient = range.getBoundingClientRect();
    return {
      page,
      text,
      rects: bestRects,
      anchor: {
        left: wrapBox
          ? lastClient.left - wrapBox.left + (wrapRef.current?.scrollLeft ?? 0)
          : lastClient.left,
        top: wrapBox
          ? lastClient.bottom - wrapBox.top + (wrapRef.current?.scrollTop ?? 0) + 8
          : lastClient.bottom + 8,
      },
    };
  };

  const handlePointerDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    pointerDownRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (inspectId || pending || !pagesRef.current) {
      setHoverCursor(false);
      if (!inspectId) setHoverTip(null);
      return;
    }
    const hit = findHighlightAtPoint(
      pagesRef.current,
      highlightsRef.current,
      e.clientX,
      e.clientY,
    );
    setHoverCursor(Boolean(hit));
    if (!hit) {
      setHoverTip(null);
      return;
    }
    setHoverTip({
      id: hit.id,
      left: Math.min(e.clientX + 14, window.innerWidth - 320),
      top: Math.min(e.clientY + 16, window.innerHeight - 140),
    });
  };

  const handlePointerUp = (e: ReactMouseEvent<HTMLDivElement>) => {
    const down = pointerDownRef.current;
    pointerDownRef.current = null;

    const selectionPending = buildPendingFromSelection();
    if (selectionPending) {
      setHoverTip(null);
      setPending(selectionPending);
      return;
    }

    setPending(null);

    if (!pagesRef.current || !down) return;
    const moved =
      Math.abs(e.clientX - down.x) > CLICK_MOVE_TOLERANCE ||
      Math.abs(e.clientY - down.y) > CLICK_MOVE_TOLERANCE;
    if (moved) return;

    const hit = findHighlightAtPoint(
      pagesRef.current,
      highlightsRef.current,
      e.clientX,
      e.clientY,
    );
    if (hit) {
      openInspector(hit);
    }
  };

  const handlePointerLeave = () => {
    setHoverTip(null);
    setHoverCursor(false);
  };

  const confirmHighlight = () => {
    if (!pending || !onCreateHighlight) return;
    openInspectAfterActiveRef.current = true;
    onCreateHighlight({
      page: pending.page,
      text: pending.text,
      rects: pending.rects,
      color: DEFAULT_HIGHLIGHT_COLOR,
    });
    setPending(null);
    window.getSelection()?.removeAllRanges();
  };

  const saveInspectNote = () => {
    if (!inspected || !onUpdateHighlightNote) return;
    onUpdateHighlightNote(inspected.id, noteDraft);
  };

  const deleteInspected = () => {
    if (!inspected || !onDeleteHighlight) return;
    onDeleteHighlight(inspected.id);
    closeInspector();
  };

  if (!url) {
    return (
      <div className="pdf-empty" role="status">
        尚未上传 PDF。可在上方操作栏中上传附件。
      </div>
    );
  }

  return (
    <div className={`pdf-viewer${expanded ? ' pdf-viewer-expanded' : ''}`}>
      <div className="pdf-toolbar" role="toolbar" aria-label="PDF 阅读工具栏">
        <div className="pdf-toolbar-group">
          <span className="pdf-page-indicator" aria-live="polite">
            {pageCount > 0 ? `共 ${pageCount} 页 · 连续滚动` : '—'}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={toggleExpanded}
            aria-pressed={expanded}
            aria-label={expanded ? '恢复原样' : '放大到正常阅读大小'}
          >
            {expanded ? '恢复原样' : '放大阅读'}
          </button>
        </div>

        <div className="pdf-toolbar-group">
          <button
            type="button"
            className="btn"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.1).toFixed(2))))}
            aria-label="缩小"
          >
            −
          </button>
          <span className="pdf-zoom">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className="btn"
            onClick={() => setScale((s) => Math.min(3, Number((s + 0.1).toFixed(2))))}
            aria-label="放大"
          >
            +
          </button>
        </div>

        <form
          className="pdf-search"
          onSubmit={(e) => {
            e.preventDefault();
            handleSearch();
          }}
        >
          <label className="sr-only" htmlFor="pdf-search-input">
            全文搜索
          </label>
          <input
            id="pdf-search-input"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="全文搜索…"
          />
          <button type="submit" className="btn">
            搜索
          </button>
        </form>
      </div>

      {fileName ? <p className="pdf-filename">{fileName}</p> : null}
      {onCreateHighlight ? (
        <p className="pdf-hint">
          划选文字可添加摘录；悬停已有高亮可预览，点击可编辑备注或删除。
        </p>
      ) : null}
      {searchStatus ? <p className="pdf-search-status">{searchStatus}</p> : null}

      {loading ? <p className="muted">正在加载 PDF…</p> : null}
      {rendering && !loading ? <p className="muted">正在渲染页面，可边滚边看…</p> : null}
      {error ? <p className="error-text">{error}</p> : null}

      <div
        ref={wrapRef}
        className={`pdf-canvas-wrap pdf-continuous${hoverCursor ? ' is-over-highlight' : ''}`}
        tabIndex={0}
        aria-label="PDF 连续阅读区域"
        onMouseDown={handlePointerDown}
        onMouseMove={handlePointerMove}
        onMouseUp={handlePointerUp}
        onMouseLeave={handlePointerLeave}
      >
        <div ref={pagesRef} className="pdf-pages" />
        {pending ? (
          <div
            className="pdf-highlight-popover"
            style={{ left: pending.anchor.left, top: pending.anchor.top }}
            role="dialog"
            aria-label="保存摘录"
            onMouseDown={(e) => e.stopPropagation()}
            onMouseUp={(e) => e.stopPropagation()}
          >
            <span className="pdf-highlight-popover-page">第 {pending.page} 页</span>
            <button type="button" className="btn btn-primary" onClick={confirmHighlight}>
              添加摘录
            </button>
            <button type="button" className="btn" onClick={() => setPending(null)}>
              取消
            </button>
          </div>
        ) : null}
      </div>

      {hovered && hoverTip && !inspectId && !pending ? (
        <div
          className="pdf-highlight-tooltip"
          style={{ left: hoverTip.left, top: hoverTip.top }}
          role="tooltip"
        >
          <div className="pdf-highlight-tooltip-page">第 {hovered.page} 页</div>
          <p className="pdf-highlight-tooltip-quote">{truncate(hovered.text)}</p>
          {hovered.note ? (
            <p className="pdf-highlight-tooltip-note">{truncate(hovered.note, 120)}</p>
          ) : (
            <p className="pdf-highlight-tooltip-empty">暂无备注</p>
          )}
          <p className="pdf-highlight-tooltip-hint">点击编辑或删除</p>
        </div>
      ) : null}

      {inspected ? (
        <div
          className={`pdf-excerpt-editor${expanded ? ' is-expanded' : ''}`}
          role="dialog"
          aria-label="编辑摘录"
          onMouseDown={(e) => e.stopPropagation()}
          onMouseUp={(e) => e.stopPropagation()}
        >
          <header className="pdf-excerpt-editor-header">
            <div>
              <strong>摘录</strong>
              <span className="muted"> · 第 {inspected.page} 页</span>
            </div>
            <button type="button" className="btn" onClick={closeInspector} disabled={busy}>
              关闭
            </button>
          </header>
          <blockquote className="pdf-excerpt-editor-quote">{inspected.text}</blockquote>
          <label className="pdf-excerpt-editor-label" htmlFor="pdf-excerpt-note">
            备注
          </label>
          <textarea
            id="pdf-excerpt-note"
            rows={5}
            value={noteDraft}
            disabled={busy || !onUpdateHighlightNote}
            placeholder="写一句为什么划这句…"
            onChange={(e) => setNoteDraft(e.target.value)}
          />
          <div className="pdf-excerpt-editor-actions">
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={busy || !onDeleteHighlight}
              onClick={deleteInspected}
            >
              删除摘录
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                busy || !onUpdateHighlightNote || noteDraft === inspected.note
              }
              onClick={saveInspectNote}
            >
              保存备注
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
});
