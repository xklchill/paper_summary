import { memo, useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const COMPACT_SCALE = 1.15;
/** Closer to typical in-browser PDF reading width */
const READING_SCALE = 1.65;

interface PdfViewerProps {
  url: string | null;
  fileName?: string;
}

export const PdfViewer = memo(function PdfViewer({ url, fileName }: PdfViewerProps) {
  const pagesRef = useRef<HTMLDivElement>(null);
  const renderGenRef = useRef(0);
  const compactScaleRef = useRef(COMPACT_SCALE);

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

    const tasks: pdfjs.RenderTask[] = [];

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

          pageEl.appendChild(label);
          pageEl.appendChild(canvas);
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
    };
  }, [doc, scale]);

  useEffect(() => {
    if (!expanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false);
        setScale(compactScaleRef.current);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  const toggleExpanded = () => {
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
      {searchStatus ? <p className="pdf-search-status">{searchStatus}</p> : null}

      {loading ? <p className="muted">正在加载 PDF…</p> : null}
      {rendering && !loading ? <p className="muted">正在渲染页面，可边滚边看…</p> : null}
      {error ? <p className="error-text">{error}</p> : null}

      <div className="pdf-canvas-wrap pdf-continuous" tabIndex={0} aria-label="PDF 连续阅读区域">
        <div ref={pagesRef} className="pdf-pages" />
      </div>
    </div>
  );
});
