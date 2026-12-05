import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  countPapersInCategory,
  createCategory,
  deleteCategoryOnly,
  getCategory,
  listCategories,
  renameCategory,
} from '@/db/categories';
import {
  createPaper,
  deletePapersByCategory,
  listPaperIdsByCategory,
  listPapersByCategory,
  movePapersToCategory,
  startReading,
} from '@/db/papers';
import { saveAttachmentFromFile, validatePdfFile } from '@/db/attachments';
import {
  isArchiveCategory,
  isReadingCategory,
  isUnreadCategory,
  isUnreadTreeCategory,
  READING_FIELDS,
  SUMMARY_FIELDS,
  UNREAD_CATEGORY_ID,
  type Category,
  type Paper,
  type SortMode,
} from '@/types';
import { formatDateTime } from '@/utils/format';
import { titleFromPdfFileName } from '@/utils/titleFromFile';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { MarkAsReadModal } from '@/components/MarkAsReadModal';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';

export function CategoryDetailPage() {
  const { categoryId = '' } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [category, setCategory] = useState<Category | null>(null);
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortMode>('updatedAt');
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [writing, setWriting] = useState({
    oneLiner: '',
    abstract: '',
    notes: '',
    question: '',
    answer: '',
  });
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  const [startingPaperId, setStartingPaperId] = useState<string | null>(null);

  const [subName, setSubName] = useState('');
  const [creatingSub, setCreatingSub] = useState(false);
  const [renameSub, setRenameSub] = useState<Category | null>(null);
  const [renameSubValue, setRenameSubValue] = useState('');
  const [deleteSub, setDeleteSub] = useState<Category | null>(null);
  const [deleteSubCount, setDeleteSubCount] = useState(0);
  const [confirmEmptySub, setConfirmEmptySub] = useState<Category | null>(null);

  const [markTarget, setMarkTarget] = useState<Paper | null>(null);

  const isUnreadRoot = isUnreadCategory(categoryId);
  const isUnreadBranch = isUnreadTreeCategory(category);
  const isReading = isReadingCategory(categoryId);
  const writingFields = isReading ? READING_FIELDS : SUMMARY_FIELDS;

  const subcategories = useMemo(
    () =>
      allCategories
        .filter((c) => c.parentId === UNREAD_CATEGORY_ID)
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
    [allCategories],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cat, cats, list] = await Promise.all([
        getCategory(categoryId),
        listCategories(),
        listPapersByCategory(categoryId, { query, sort }),
      ]);
      if (!cat) {
        showToast('分类不存在', 'error');
        navigate('/');
        return;
      }
      setCategory(cat);
      setAllCategories(cats);
      setPapers(list);

      if (isUnreadCategory(categoryId)) {
        const nextCounts: Record<string, number> = {};
        await Promise.all(
          cats
            .filter((c) => c.parentId === UNREAD_CATEGORY_ID)
            .map(async (c) => {
              nextCounts[c.id] = await countPapersInCategory(c.id);
            }),
        );
        setCounts(nextCounts);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [categoryId, query, sort, navigate, showToast]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener('paper-summary:data-changed', onChange);
    return () => window.removeEventListener('paper-summary:data-changed', onChange);
  }, [load]);

  const resetCreate = () => {
    setCreateOpen(false);
    setTitle('');
    setWriting({ oneLiner: '', abstract: '', notes: '', question: '', answer: '' });
    setPdfFile(null);
    setBatchFiles([]);
    setSaving(false);
    setBatchProgress('');
  };

  const pickBatchFiles = (fileList: FileList | null) => {
    if (!fileList?.length) {
      setBatchFiles([]);
      return;
    }
    const files = Array.from(fileList);
    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      try {
        validatePdfFile(file);
        accepted.push(file);
      } catch (err) {
        rejected.push(
          `${file.name}（${err instanceof Error ? err.message : '无效'}）`,
        );
      }
    }
    setBatchFiles(accepted);
    if (rejected.length > 0) {
      showToast(`已跳过 ${rejected.length} 个无效文件`, 'warning');
    }
  };

  /** Batch add for unread: title = filename, leave abstract/notes empty. */
  const handleBatchCreate = async () => {
    if (batchFiles.length === 0) {
      showToast('请选择至少一个 PDF 文件', 'warning');
      return;
    }
    setSaving(true);
    let ok = 0;
    const errors: string[] = [];
    for (let i = 0; i < batchFiles.length; i += 1) {
      const file = batchFiles[i];
      setBatchProgress(`正在导入 ${i + 1}/${batchFiles.length}：${file.name}`);
      try {
        const att = await saveAttachmentFromFile(file);
        await createPaper({
          categoryId,
          title: titleFromPdfFileName(file.name),
          abstract: '',
          notes: '',
          attachmentId: att.id,
        });
        ok += 1;
      } catch (err) {
        errors.push(
          `${file.name}：${err instanceof Error ? err.message : '失败'}`,
        );
      }
    }
    setSaving(false);
    setBatchProgress('');
    if (ok > 0) {
      showToast(`成功添加 ${ok} 篇待读论文`, 'success');
      resetCreate();
      await load();
    }
    if (errors.length > 0) {
      showToast(
        `有 ${errors.length} 个失败：${errors.slice(0, 2).join('；')}${errors.length > 2 ? '…' : ''}`,
        'error',
      );
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUnreadBranch) {
      await handleBatchCreate();
      return;
    }
    if (!title.trim()) {
      showToast('请填写标题', 'warning');
      return;
    }
    setSaving(true);
    try {
      let attachmentId: string | null = null;
      if (pdfFile) {
        const att = await saveAttachmentFromFile(pdfFile);
        attachmentId = att.id;
      }
      const paper = await createPaper({
        categoryId,
        title,
        ...writing,
        attachmentId,
      });
      showToast('论文已创建', 'success');
      resetCreate();
      navigate(`/papers/${paper.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建失败', 'error');
      setSaving(false);
    }
  };

  const handleStartReading = async (paper: Paper) => {
    setStartingPaperId(paper.id);
    try {
      await startReading(paper);
      setPapers((current) => current.filter((item) => item.id !== paper.id));
      showToast('已移到在读', 'success');
      navigate(`/papers/${paper.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '转为在读失败', 'error');
    } finally {
      setStartingPaperId(null);
    }
  };

  const handleCreateSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subName.trim()) return;
    setCreatingSub(true);
    try {
      await createCategory(subName, UNREAD_CATEGORY_ID);
      setSubName('');
      showToast('细分分类已创建', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建失败', 'error');
    } finally {
      setCreatingSub(false);
    }
  };

  const handleRenameSub = async () => {
    if (!renameSub) return;
    try {
      await renameCategory(renameSub.id, renameSubValue);
      showToast('已重命名', 'success');
      setRenameSub(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重命名失败', 'error');
    }
  };

  const startDeleteSub = async (cat: Category) => {
    try {
      const count = await countPapersInCategory(cat.id);
      if (count === 0) {
        setConfirmEmptySub(cat);
        return;
      }
      setDeleteSub(cat);
      setDeleteSubCount(count);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无法检查分类', 'error');
    }
  };

  const deleteEmptySub = async () => {
    if (!confirmEmptySub) return;
    try {
      await deleteCategoryOnly(confirmEmptySub.id);
      showToast('细分分类已删除', 'success');
      setConfirmEmptySub(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const deleteSubMoveToUnread = async () => {
    if (!deleteSub) return;
    try {
      const ids = await listPaperIdsByCategory(deleteSub.id);
      await movePapersToCategory(ids, UNREAD_CATEGORY_ID);
      await deleteCategoryOnly(deleteSub.id);
      showToast('细分已删除，论文已回到未读', 'success');
      setDeleteSub(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const deleteSubWithPapers = async () => {
    if (!deleteSub) return;
    try {
      await deletePapersByCategory(deleteSub.id);
      await deleteCategoryOnly(deleteSub.id);
      showToast('细分分类及论文已删除', 'success');
      setDeleteSub(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  return (
    <div className="page">
      <nav className="breadcrumb" aria-label="面包屑">
        <Link to="/">分类</Link>
        <span aria-hidden="true"> / </span>
        {category?.parentId === UNREAD_CATEGORY_ID ? (
          <>
            <Link to={`/categories/${UNREAD_CATEGORY_ID}`}>未读</Link>
            <span aria-hidden="true"> / </span>
          </>
        ) : category && isArchiveCategory(category) ? (
          <>
            <Link to="/read">已读</Link>
            <span aria-hidden="true"> / </span>
          </>
        ) : null}
        <span aria-current="page">{category?.name ?? '…'}</span>
      </nav>

      <header className="page-header page-header-row">
        <div>
          <h1>{category?.name ?? '分类详情'}</h1>
          <p className="page-desc">
            {isUnreadRoot
              ? `${papers.length} 篇未归入细分`
              : isUnreadBranch
                ? `${papers.length} 篇待读`
                : `${papers.length} 篇${isReading ? '在读' : '已读'}论文`}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setCreateOpen(true)}
        >
          {isUnreadBranch ? '批量添加 PDF' : '新建论文'}
        </button>
      </header>

      {isUnreadRoot ? (
        <section className="subcategory-section" aria-label="未读细分">
          <h2 className="section-title">细分分类</h2>
          <p className="page-desc">在未读下创建子分类，例如「机器学习」「系统」等。</p>
          <form className="inline-form" onSubmit={(e) => void handleCreateSub(e)}>
            <label className="sr-only" htmlFor="new-unread-sub">
              细分分类名称
            </label>
            <input
              id="new-unread-sub"
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
              placeholder="输入细分分类名称"
              maxLength={80}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={creatingSub || !subName.trim()}
            >
              {creatingSub ? '创建中…' : '创建细分'}
            </button>
          </form>

          {subcategories.length === 0 ? (
            <p className="muted">还没有细分。创建后可以把待读论文分到不同主题下。</p>
          ) : (
            <ul className="category-list">
              {subcategories.map((sub) => (
                <li key={sub.id} className="category-row">
                  <Link to={`/categories/${sub.id}`} className="category-link">
                    <span className="category-name">{sub.name}</span>
                    <span className="category-meta">
                      {counts[sub.id] ?? 0} 篇 · 更新于 {formatDateTime(sub.updatedAt)}
                    </span>
                  </Link>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setRenameSub(sub);
                        setRenameSubValue(sub.name);
                      }}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline"
                      onClick={() => void startDeleteSub(sub)}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h2 className="section-title">未归入细分的论文</h2>
        </section>
      ) : null}

      <div className="toolbar">
        <label className="sr-only" htmlFor="paper-search">
          按标题搜索
        </label>
        <input
          id="paper-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="按标题搜索…"
        />
        <label htmlFor="paper-sort">排序</label>
        <select
          id="paper-sort"
          value={sort}
          onChange={(e) => setSort(e.target.value as SortMode)}
        >
          <option value="updatedAt">最近修改</option>
          <option value="title">标题</option>
        </select>
      </div>

      {loading ? (
        <p className="muted">加载中…</p>
      ) : papers.length === 0 ? (
        <p className="empty-state">
          {query
            ? '没有匹配的论文。'
            : isUnreadRoot
              ? '这里没有直接挂在「未读」下的论文。可添加待读，或放入上方细分分类。'
              : isUnreadBranch
                ? '该细分下还没有待读论文。'
                : '该分类下还没有论文。'}
        </p>
      ) : (
        <ul className="paper-list">
          {papers.map((paper) => (
            <li key={paper.id} className={isUnreadBranch || isReading ? 'paper-row-with-actions' : undefined}>
              <Link to={`/papers/${paper.id}`} className="paper-card-link">
                <span className="paper-title">{paper.title}</span>
                <span className="paper-meta">
                  {paper.attachmentId ? '含 PDF · ' : ''}
                  修改于 {formatDateTime(paper.updatedAt)}
                </span>
                {(() => {
                  const snippet = isReading
                    ? paper.question
                    : paper.oneLiner || paper.abstract;
                  return snippet ? (
                    <span className="paper-snippet">{snippet.slice(0, 120)}</span>
                  ) : null;
                })()}
              </Link>
              {isUnreadBranch || isReading ? (
                <div className="row-actions">
                  {isUnreadBranch ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void handleStartReading(paper)}
                      disabled={startingPaperId !== null}
                      aria-label={`将 ${paper.title} 转为在读`}
                    >
                      {startingPaperId === paper.id ? '转移中…' : '转为在读'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={isReading ? 'btn btn-primary' : 'btn'}
                    onClick={() => setMarkTarget(paper)}
                    disabled={startingPaperId !== null}
                    aria-label={`将 ${paper.title} 标记为已读并分类`}
                  >
                    标记已读
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={createOpen}
        title={isUnreadBranch ? '批量添加待读 PDF' : '新建论文'}
        onClose={() => {
          if (!saving) resetCreate();
        }}
        wide
        footer={
          <>
            <button type="button" className="btn" onClick={resetCreate} disabled={saving}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={(e) => void handleCreate(e as unknown as React.FormEvent)}
              disabled={
                saving ||
                (isUnreadBranch ? batchFiles.length === 0 : !title.trim())
              }
            >
              {saving
                ? batchProgress || '保存中…'
                : isUnreadBranch
                  ? `导入 ${batchFiles.length || ''} 篇`.trim()
                  : '创建'}
            </button>
          </>
        }
      >
        {isUnreadBranch ? (
          <div className="stack-form">
            <p>
              一次可选择多个 PDF。标题自动使用文件名（去掉 .pdf），摘要和个人理解留空，读完后再编辑补充。
            </p>
            <label htmlFor="batch-paper-pdfs">选择 PDF（可多选）</label>
            <input
              id="batch-paper-pdfs"
              type="file"
              accept="application/pdf,.pdf"
              multiple
              disabled={saving}
              onChange={(e) => {
                pickBatchFiles(e.target.files);
                e.target.value = '';
              }}
            />
            {batchFiles.length > 0 ? (
              <div className="batch-file-preview">
                <p className="muted">已选 {batchFiles.length} 个文件：</p>
                <ul className="batch-file-list">
                  {batchFiles.map((file) => (
                    <li key={`${file.name}-${file.size}-${file.lastModified}`}>
                      <span className="batch-file-name">{file.name}</span>
                      <span className="muted">
                        → 标题：{titleFromPdfFileName(file.name)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="muted">尚未选择文件。</p>
            )}
            {batchProgress ? <p className="muted">{batchProgress}</p> : null}
          </div>
        ) : (
          <form className="stack-form" onSubmit={(e) => void handleCreate(e)}>
            <label htmlFor="new-paper-title">标题</label>
            <input
              id="new-paper-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              autoFocus
            />
            {writingFields.map(({ key, label, rows }) => (
              <div className="stack-form" key={key}>
                <label htmlFor={`new-paper-${key}`}>{label}</label>
                <textarea
                  id={`new-paper-${key}`}
                  value={writing[key]}
                  onChange={(e) => setWriting({ ...writing, [key]: e.target.value })}
                  rows={key === 'oneLiner' ? 2 : rows ?? 4}
                  maxLength={key === 'oneLiner' ? 200 : undefined}
                  placeholder={
                    key === 'oneLiner' ? '用一句话写出这篇对你意味着什么…' : undefined
                  }
                />
              </div>
            ))}
            <label htmlFor="new-paper-pdf">PDF（可选）</label>
            <input
              id="new-paper-pdf"
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
            />
          </form>
        )}
      </Modal>

      <Modal
        open={!!renameSub}
        title="重命名细分分类"
        onClose={() => setRenameSub(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setRenameSub(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleRenameSub()}>
              保存
            </button>
          </>
        }
      >
        <label htmlFor="rename-sub">名称</label>
        <input
          id="rename-sub"
          value={renameSubValue}
          onChange={(e) => setRenameSubValue(e.target.value)}
          autoFocus
        />
      </Modal>

      <Modal
        open={!!deleteSub}
        title="删除细分分类"
        onClose={() => setDeleteSub(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteSub(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void deleteSubWithPapers()}
            >
              连同论文删除
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void deleteSubMoveToUnread()}
            >
              移回未读后删除
            </button>
          </>
        }
      >
        <p>
          「{deleteSub?.name}」中有 <strong>{deleteSubCount}</strong> 篇论文。
        </p>
      </Modal>

      <ConfirmDialog
        open={!!confirmEmptySub}
        title="删除细分分类"
        message={`确定删除空细分「${confirmEmptySub?.name ?? ''}」吗？`}
        confirmLabel="删除"
        danger
        onConfirm={() => void deleteEmptySub()}
        onCancel={() => setConfirmEmptySub(null)}
      />

      <MarkAsReadModal
        paper={markTarget}
        onClose={() => setMarkTarget(null)}
        onDone={(targetCategoryId) => {
          setPapers((current) => current.filter((paper) => paper.id !== markTarget?.id));
          setMarkTarget(null);
          setQuery('');
          navigate(`/categories/${targetCategoryId}`);
        }}
      />
    </div>
  );
}
