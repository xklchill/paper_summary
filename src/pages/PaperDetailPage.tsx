import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { listCategories } from '@/db/categories';
import { deletePaper, getPaper, startReading, updatePaper } from '@/db/papers';
import {
  deleteAttachment,
  getAttachment,
  saveAttachmentFromFile,
} from '@/db/attachments';
import {
  isArchiveCategory,
  isReadingCategory,
  isUnreadCategory,
  isUnreadTreeCategory,
  ARCHIVE_FIELDS,
  ARCHIVE_SUMMARY_FIELDS,
  READING_FIELDS,
  SUMMARY_FIELDS,
  type Category,
  type Paper,
  type PaperText,
  type PdfHighlight,
} from '@/types';
import { formatDateTime, formatFileSize } from '@/utils/format';
import { createId } from '@/utils/id';
import { useBlobUrl } from '@/hooks/useBlobUrl';
import { useUnsavedWarning } from '@/hooks/useUnsavedWarning';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { HighlightList } from '@/components/HighlightList';
import { MarkAsReadModal } from '@/components/MarkAsReadModal';
import { PdfViewer, type PdfHighlightDraft } from '@/components/PdfViewer';
import { useToast } from '@/components/Toast';

type Draft = Pick<Paper, 'title' | 'categoryId'> & PaperText;

function createDraft({
  title,
  categoryId,
  oneLiner,
  abstract,
  notes,
  question,
  answer,
}: Paper): Draft {
  return { title, categoryId, oneLiner, abstract, notes, question, answer };
}

export function PaperDetailPage() {
  const { paperId = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const textDialogRef = useRef<HTMLDialogElement>(null);
  const highlightFromUrl = searchParams.get('highlight');

  const [paper, setPaper] = useState<Paper | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [startingReading, setStartingReading] = useState(false);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfName, setPdfName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingLeave, setPendingLeave] = useState(false);
  const [markReadOpen, setMarkReadOpen] = useState(false);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [highlightBusy, setHighlightBusy] = useState(false);

  const pdfUrl = useBlobUrl(pdfBlob);

  const paperCategory = categories.find((category) => category.id === paper?.categoryId);
  const isArchived = paperCategory !== undefined && isArchiveCategory(paperCategory);
  const isReading = isReadingCategory(paper?.categoryId);
  const writingFields = isReading
    ? READING_FIELDS
    : isArchived
      ? ARCHIVE_FIELDS
      : SUMMARY_FIELDS;
  const dirty = Boolean(editing && paper && draft && (
    draft.title !== paper.title ||
    draft.categoryId !== paper.categoryId ||
    writingFields.some(({ key }) => draft[key] !== paper[key])
  ));

  const { blocked, proceed, reset } = useUnsavedWarning(dirty);

  useEffect(() => {
    if (blocked) {
      textDialogRef.current?.close();
      setPendingLeave(true);
      setConfirmDiscard(true);
    }
  }, [blocked]);

  useEffect(() => {
    if (editing && textDialogRef.current?.open) {
      textDialogRef.current.querySelector('textarea')?.focus();
    }
  }, [editing]);

  const loadPdf = useCallback(async (attachmentId: string | null, signal?: AbortSignal) => {
    setPdfBlob(null);
    setPdfName('');
    if (!attachmentId) return;
    try {
      const att = await getAttachment(attachmentId);
      if (signal?.aborted) return;
      if (!att) {
        showToast('PDF 附件不存在或已被删除', 'warning');
        return;
      }
      setPdfBlob(new Blob([att.data], { type: att.mimeType || 'application/pdf' }));
      setPdfName(att.fileName);
    } catch {
      if (!signal?.aborted) showToast('读取 PDF 失败，文字内容仍可编辑', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function load() {
      setLoading(true);
      try {
        const [p, cats] = await Promise.all([getPaper(paperId), listCategories()]);
        if (signal.aborted) return;
        if (!p) {
          showToast('论文不存在', 'error');
          navigate('/');
          return;
        }
        setPaper(p);
        setCategories(cats);
        setDraft(createDraft(p));
        await loadPdf(p.attachmentId, signal);
      } catch (err) {
        if (!signal.aborted) {
          showToast(err instanceof Error ? err.message : '加载失败', 'error');
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [paperId, navigate, showToast, loadPdf, refreshVersion]);

  useEffect(() => {
    // Draft edits only change whether an import can refresh the page.
    if (dirty) return;
    const refreshFromStorage = () => setRefreshVersion((version) => version + 1);
    window.addEventListener('paper-summary:data-changed', refreshFromStorage);
    return () => window.removeEventListener('paper-summary:data-changed', refreshFromStorage);
  }, [dirty]);

  useEffect(() => {
    if (!paper || !highlightFromUrl || loading) return;
    const exists = (paper.highlights ?? []).some((h) => h.id === highlightFromUrl);
    if (!exists) return;
    setActiveHighlightId(highlightFromUrl);
    const next = new URLSearchParams(searchParams);
    next.delete('highlight');
    setSearchParams(next, { replace: true });
  }, [paper, highlightFromUrl, loading, searchParams, setSearchParams]);

  const startEdit = () => {
    if (!paper) return;
    setSaveError('');
    setDraft(createDraft(paper));
    setEditing(true);
  };

  const cancelEdit = () => {
    if (dirty) {
      setPendingLeave(false);
      setConfirmDiscard(true);
      return;
    }
    if (paper) setDraft(createDraft(paper));
    setEditing(false);
  };

  const discardChanges = () => {
    setConfirmDiscard(false);
    if (paper) setDraft(createDraft(paper));
    setEditing(false);
    if (pendingLeave) {
      setPendingLeave(false);
      proceed();
    } else {
      reset();
    }
  };

  const keepEditing = () => {
    setConfirmDiscard(false);
    setPendingLeave(false);
    reset();
  };

  const handleSave = async () => {
    if (!paper || !draft || saving || !dirty) return;
    if (!draft.title.trim()) {
      const message = '标题不能为空';
      setSaveError(message);
      showToast(message, 'warning');
      return;
    }
    setSaveError('');
    setSaving(true);
    try {
      const textChanges: Partial<PaperText> = {};
      for (const { key } of writingFields) {
        if (draft[key] !== paper[key]) textChanges[key] = draft[key];
      }
      const updated = await updatePaper(paper.id, {
        ...(draft.title !== paper.title ? { title: draft.title } : {}),
        ...(draft.categoryId !== paper.categoryId ? { categoryId: draft.categoryId } : {}),
        ...textChanges,
      });
      setPaper(updated);
      setDraft(createDraft(updated));
      setEditing(false);
      showToast('已保存', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : '保存失败，未覆盖原有数据';
      setSaveError(message);
      showToast(message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStartReading = async () => {
    if (!paper || startingReading) return;
    setStartingReading(true);
    try {
      const updated = await startReading(paper);
      setPaper(updated);
      setDraft(createDraft(updated));
      showToast('已移到在读', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '转为在读失败', 'error');
    } finally {
      setStartingReading(false);
    }
  };

  const handleReplacePdf = async (file: File | null) => {
    if (!paper || !file) return;
    try {
      const oldId = paper.attachmentId;
      const att = await saveAttachmentFromFile(file);
      const updated = await updatePaper(paper.id, { attachmentId: att.id });
      setPaper(updated);
      if (oldId) {
        try {
          await deleteAttachment(oldId);
        } catch {
          /* ignore orphan cleanup failure */
        }
      }
      await loadPdf(att.id);
      showToast('PDF 已更换', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '更换 PDF 失败', 'error');
    }
  };

  const handleRemovePdf = async () => {
    if (!paper?.attachmentId) return;
    try {
      const oldId = paper.attachmentId;
      const updated = await updatePaper(paper.id, { attachmentId: null, highlights: [] });
      setPaper(updated);
      setPdfBlob(null);
      setPdfName('');
      setActiveHighlightId(null);
      try {
        await deleteAttachment(oldId);
      } catch {
        /* ignore */
      }
      showToast('已移除 PDF', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '移除失败', 'error');
    }
  };

  const persistHighlights = async (next: PdfHighlight[]) => {
    if (!paper) return;
    setHighlightBusy(true);
    try {
      const updated = await updatePaper(paper.id, { highlights: next });
      setPaper(updated);
      if (draft) setDraft(createDraft(updated));
    } catch (err) {
      showToast(err instanceof Error ? err.message : '摘录保存失败', 'error');
      throw err;
    } finally {
      setHighlightBusy(false);
    }
  };

  const handleCreateHighlight = async (draftHighlight: PdfHighlightDraft) => {
    if (!paper) return;
    const now = Date.now();
    const highlight: PdfHighlight = {
      id: createId(),
      page: draftHighlight.page,
      text: draftHighlight.text,
      note: '',
      rects: draftHighlight.rects,
      color: draftHighlight.color,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await persistHighlights([...(paper.highlights ?? []), highlight]);
      setActiveHighlightId(highlight.id);
      showToast('已添加摘录', 'success');
    } catch {
      /* toast already shown */
    }
  };

  const handleHighlightNote = async (id: string, note: string) => {
    if (!paper) return;
    const next = (paper.highlights ?? []).map((h) =>
      h.id === id ? { ...h, note, updatedAt: Date.now() } : h,
    );
    try {
      await persistHighlights(next);
      showToast('备注已保存', 'success');
    } catch {
      /* toast already shown */
    }
  };

  const handleDeleteHighlight = async (id: string) => {
    if (!paper) return;
    const next = (paper.highlights ?? []).filter((h) => h.id !== id);
    try {
      await persistHighlights(next);
      if (activeHighlightId === id) setActiveHighlightId(null);
      showToast('已删除摘录', 'success');
    } catch {
      /* toast already shown */
    }
  };

  const handleDelete = async () => {
    if (!paper) return;
    try {
      const catId = paper.categoryId;
      await deletePaper(paper.id);
      showToast('论文已删除', 'success');
      navigate(`/categories/${catId}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  if (loading || !paper || !draft) {
    return (
      <div className="page">
        <p className="muted">加载中…</p>
      </div>
    );
  }

  const categoryName = paperCategory?.name ?? '未知分类';
  const isUnread = isUnreadCategory(paper.categoryId) || isUnreadTreeCategory(paperCategory);
  const canExpandText = isReading || isArchived;
  const visibleFields =
    isArchived && !paper.question && !paper.answer ? ARCHIVE_SUMMARY_FIELDS : writingFields;
  let textSaveStatus = `上次保存：${formatDateTime(paper.updatedAt)}`;
  if (saving) {
    textSaveStatus = '保存中…';
  } else if (editing && saveError) {
    textSaveStatus = saveError;
  } else if (dirty) {
    textSaveStatus = '未保存';
  }

  const saveButton = (
    <button
      type="button"
      className="btn btn-primary"
      onClick={() => void handleSave()}
      disabled={saving || !dirty}
    >
      {saving ? '保存中…' : '保存'}
    </button>
  );

  const writingBlocks = visibleFields.map(({ key, label, empty }) => (
    <div className={`field-block${key === 'oneLiner' ? ' field-block-oneliner' : ''}`} key={key}>
      <h2>{label}</h2>
      <p className="field-body">{paper[key] || empty}</p>
    </div>
  ));

  const renderWritingInputs = (idPrefix: string) => writingFields.map(({ key, label, rows }) => (
    <Fragment key={key}>
      <label htmlFor={`${idPrefix}-${key}`}>{label}</label>
      <textarea
        id={`${idPrefix}-${key}`}
        rows={rows}
        value={draft[key]}
        readOnly={saving}
        maxLength={key === 'oneLiner' ? 200 : undefined}
        placeholder={key === 'oneLiner' ? '用一句话写出这篇对你意味着什么…' : undefined}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      />
    </Fragment>
  ));

  return (
    <div className="page paper-detail">
      <nav className="breadcrumb" aria-label="面包屑">
        <Link to="/">分类</Link>
        <span aria-hidden="true"> / </span>
        {isArchived ? (
          <>
            <Link to="/read">已读</Link>
            <span aria-hidden="true"> / </span>
          </>
        ) : null}
        <Link to={`/categories/${paper.categoryId}`}>{categoryName}</Link>
        <span aria-hidden="true"> / </span>
        <span aria-current="page">{paper.title}</span>
      </nav>

      <header className="page-header page-header-row">
        <div>
          <h1>{editing ? '编辑论文' : paper.title}</h1>
          <p className="save-status" aria-live="polite">
            {editing && dirty ? (
              <span className="status-unsaved">未保存</span>
            ) : isUnread || isReading ? (
              <span className="status-unread">{isReading ? '在读' : '未读'} · 上次保存：{formatDateTime(paper.updatedAt)}</span>
            ) : (
              <span className="muted">上次保存：{formatDateTime(paper.updatedAt)}</span>
            )}
          </p>
        </div>
        <div className="row-actions">
          {!editing ? (
            <>
              {isUnread ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleStartReading()}
                  disabled={startingReading}
                >
                  {startingReading ? '转移中…' : '转为在读'}
                </button>
              ) : null}
              {isUnread || isReading ? (
                <button
                  type="button"
                  className={isReading ? 'btn btn-primary' : 'btn'}
                  onClick={() => setMarkReadOpen(true)}
                  disabled={startingReading}
                >
                  标记已读并分类
                </button>
              ) : null}
              <button type="button" className="btn" onClick={startEdit} disabled={startingReading}>
                编辑
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                onClick={() => setConfirmDelete(true)}
                disabled={startingReading}
              >
                删除
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={cancelEdit} disabled={saving}>
                取消
              </button>
              {saveButton}
            </>
          )}
        </div>
      </header>

      <div className="paper-layout">
        <section className="paper-fields" aria-label="论文信息">
          {canExpandText ? (
            <div className="paper-text-actions">
              <button
                type="button"
                className="btn"
                aria-haspopup="dialog"
                onClick={() => textDialogRef.current?.showModal()}
              >
                放大阅读
              </button>
            </div>
          ) : null}
          {editing ? (
            <>
              <label htmlFor="paper-title">标题</label>
              <input
                id="paper-title"
                value={draft.title}
                readOnly={saving}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />

              {!isReading ? (
                <>
                  <label htmlFor="paper-category">分类</label>
                  <select
                    id="paper-category"
                    value={draft.categoryId}
                    disabled={saving}
                    onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
                  >
                    {categories.filter((c) => !isReadingCategory(c.id)).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{isUnreadCategory(c.id) ? '（待读）' : ''}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}

              {renderWritingInputs('paper')}
              {canExpandText ? <div className="paper-save-actions">{saveButton}</div> : null}
            </>
          ) : (
            <>
              {writingBlocks}
              <p className="muted">所属分类：{categoryName}</p>
            </>
          )}

          <div className="pdf-actions">
            <h2>PDF 附件</h2>
            {pdfName ? (
              <p className="muted">
                {pdfName}
                {pdfBlob ? ` · ${formatFileSize(pdfBlob.size)}` : ''}
              </p>
            ) : (
              <p className="muted">未上传 PDF</p>
            )}
            <div className="row-actions">
              <label className="file-label">
                <span className="btn">{pdfName ? '更换 PDF' : '上传 PDF'}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="sr-only"
                  aria-label={pdfName ? '更换 PDF' : '上传 PDF'}
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    e.target.value = '';
                    void handleReplacePdf(f);
                  }}
                />
              </label>
              {paper.attachmentId ? (
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  onClick={() => void handleRemovePdf()}
                >
                  移除 PDF
                </button>
              ) : null}
            </div>
          </div>

          {paper.attachmentId ? (
            <HighlightList
              highlights={paper.highlights ?? []}
              activeId={activeHighlightId}
              busy={highlightBusy}
              onJump={(id) => {
                if (activeHighlightId === id) {
                  setActiveHighlightId(null);
                  queueMicrotask(() => setActiveHighlightId(id));
                  return;
                }
                setActiveHighlightId(id);
              }}
              onChangeNote={(id, note) => void handleHighlightNote(id, note)}
              onDelete={(id) => void handleDeleteHighlight(id)}
            />
          ) : null}
        </section>

        <section className="paper-pdf" aria-label="PDF 阅读区">
          <PdfViewer
            url={pdfUrl}
            fileName={pdfName || undefined}
            highlights={paper.highlights ?? []}
            activeHighlightId={activeHighlightId}
            busy={highlightBusy}
            onCreateHighlight={(draftHighlight) => void handleCreateHighlight(draftHighlight)}
            onUpdateHighlightNote={(id, note) => void handleHighlightNote(id, note)}
            onDeleteHighlight={(id) => void handleDeleteHighlight(id)}
            onActiveHighlightChange={setActiveHighlightId}
          />
        </section>
      </div>

      {canExpandText ? (
        <dialog ref={textDialogRef} className="paper-text-dialog" aria-labelledby="paper-text-dialog-title">
          <header className="paper-text-dialog-header">
            <h2 id="paper-text-dialog-title">{paper.title}</h2>
            <div className="row-actions">
              {!editing ? (
                <button type="button" className="btn btn-primary" onClick={startEdit}>
                  编辑
                </button>
              ) : null}
              <button
                type="button"
                className="btn"
                onClick={() => textDialogRef.current?.close()}
                autoFocus
              >
                恢复原样
              </button>
            </div>
          </header>
          <div className="paper-text-dialog-body" tabIndex={0}>
            {editing ? renderWritingInputs('expanded-paper') : writingBlocks}
          </div>
          <footer className="paper-text-dialog-footer">
            <span aria-live="polite" className={editing && saveError ? 'error-text' : 'muted'}>
              {textSaveStatus}
            </span>
            {editing ? saveButton : null}
          </footer>
        </dialog>
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title="删除论文"
        message="确定删除这篇论文及其 PDF 附件吗？此操作不可撤销。"
        confirmLabel="删除"
        danger
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmDelete(false)}
      />

      <ConfirmDialog
        open={confirmDiscard}
        title="未保存的更改"
        message={
          pendingLeave
            ? '有未保存的修改。离开页面前请先保存，或放弃修改。'
            : '确定放弃未保存的修改吗？'
        }
        confirmLabel="放弃修改"
        cancelLabel={pendingLeave ? '继续编辑' : '取消'}
        danger
        onConfirm={discardChanges}
        onCancel={keepEditing}
      />

      <MarkAsReadModal
        paper={markReadOpen ? paper : null}
        onClose={() => setMarkReadOpen(false)}
        onDone={(targetCategoryId) => {
          setMarkReadOpen(false);
          navigate(`/categories/${targetCategoryId}`);
        }}
      />
    </div>
  );
}
