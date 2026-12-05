import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useToast } from '@/components/Toast';
import { searchPapers } from '@/db/papers';
import {
  parseSearchScope,
  SEARCH_SCOPE_LABELS,
  type PaperSearchHit,
  type SearchScope,
} from '@/types';
import { formatDateTime } from '@/utils/format';

function paperHref(hit: PaperSearchHit): string {
  const highlightId = hit.matches.find((m) => m.highlightId)?.highlightId;
  if (highlightId) {
    return `/papers/${hit.paperId}?highlight=${encodeURIComponent(highlightId)}`;
  }
  return `/papers/${hit.paperId}`;
}

function buildSearchPath(query: string, scope: SearchScope): string {
  const params = new URLSearchParams();
  const q = query.trim();
  if (q) params.set('q', q);
  if (scope !== 'all') params.set('scope', scope);
  const qs = params.toString();
  return qs ? `/search?${qs}` : '/search';
}

export function SearchPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryFromUrl = params.get('q') ?? '';
  const scopeFromUrl = parseSearchScope(params.get('scope'));
  const [input, setInput] = useState(queryFromUrl);
  const [scope, setScope] = useState<SearchScope>(scopeFromUrl);
  const [hits, setHits] = useState<PaperSearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  const trimmedQuery = useMemo(() => queryFromUrl.trim(), [queryFromUrl]);

  useEffect(() => {
    setInput(queryFromUrl);
    setScope(scopeFromUrl);
  }, [queryFromUrl, scopeFromUrl]);

  useEffect(() => {
    let active = true;
    if (!trimmedQuery) {
      setHits([]);
      setLoading(false);
      return;
    }

    const load = async () => {
      setLoading(true);
      try {
        const result = await searchPapers(trimmedQuery, scopeFromUrl);
        if (active) setHits(result);
      } catch (err) {
        if (active) {
          setHits([]);
          showToast(err instanceof Error ? err.message : '搜索失败', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    const refresh = () => void load();
    window.addEventListener('paper-summary:data-changed', refresh);
    return () => {
      active = false;
      window.removeEventListener('paper-summary:data-changed', refresh);
    };
  }, [trimmedQuery, scopeFromUrl, showToast]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    navigate(buildSearchPath(input, scope));
  };

  const scopeLabel = SEARCH_SCOPE_LABELS[scopeFromUrl];

  return (
    <div className="page">
      <header className="page-header">
        <h1>全局搜索</h1>
        <p className="muted">
          同时搜索标题、一句话总结、摘要、个人理解、问答与 PDF 摘录。可筛选未读 / 已读；在读论文不参与搜索。
        </p>
      </header>

      <form className="search-page-form" onSubmit={onSubmit}>
        <label className="sr-only" htmlFor="global-search-page-input">
          搜索笔记
        </label>
        <input
          id="global-search-page-input"
          type="search"
          value={input}
          placeholder="输入关键词…"
          onChange={(e) => setInput(e.target.value)}
        />
        <label className="sr-only" htmlFor="global-search-scope">
          搜索范围
        </label>
        <select
          id="global-search-scope"
          value={scope}
          onChange={(e) => {
            const next = parseSearchScope(e.target.value);
            setScope(next);
            navigate(buildSearchPath(input, next));
          }}
        >
          {(Object.keys(SEARCH_SCOPE_LABELS) as SearchScope[]).map((key) => (
            <option key={key} value={key}>
              {SEARCH_SCOPE_LABELS[key]}
            </option>
          ))}
        </select>
        <button type="submit" className="btn btn-primary">
          搜索
        </button>
      </form>

      {!trimmedQuery ? (
        <p className="muted">输入关键词后开始搜索。</p>
      ) : loading ? (
        <p className="muted">搜索中…</p>
      ) : hits.length === 0 ? (
        <p className="muted">
          在「{scopeLabel}」中未找到包含「{trimmedQuery}」的笔记或摘录。
        </p>
      ) : (
        <>
          <p className="search-result-count" aria-live="polite">
            在「{scopeLabel}」中找到 {hits.length} 篇相关论文
          </p>
          <ul className="search-result-list">
            {hits.map((hit) => (
              <li key={hit.paperId} className="search-result-item">
                <div className="search-result-heading">
                  <Link to={paperHref(hit)} className="search-result-title">
                    {hit.title}
                  </Link>
                  <span className="muted">
                    {hit.categoryName} · {formatDateTime(hit.updatedAt)}
                  </span>
                </div>
                <ul className="search-match-list">
                  {hit.matches.map((match, index) => {
                    const to = match.highlightId
                      ? `/papers/${hit.paperId}?highlight=${encodeURIComponent(match.highlightId)}`
                      : `/papers/${hit.paperId}`;
                    return (
                      <li key={`${hit.paperId}-${match.field}-${match.highlightId ?? index}`}>
                        <Link to={to} className="search-match-link">
                          <span className="search-match-label">{match.label}</span>
                          <span className="search-match-snippet">{match.snippet}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
