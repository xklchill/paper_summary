import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  countPapersInCategory,
  createCategory,
  deleteCategoryOnly,
  getCategoryPaperCounts,
  listCategories,
  renameCategory,
} from '@/db/categories';
import {
  deletePapersByCategory,
  listPaperIdsByCategory,
  movePapersToCategory,
} from '@/db/papers';
import { isArchiveCategory, type Category } from '@/types';
import { formatDateTime } from '@/utils/format';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';

export function ReadCategoriesPage() {
  const { showToast } = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const [renameTarget, setRenameTarget] = useState<Category | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deleteCount, setDeleteCount] = useState(0);
  const [moveToId, setMoveToId] = useState('');
  const [confirmEmptyDelete, setConfirmEmptyDelete] = useState<Category | null>(null);

  const readCategories = useMemo(
    () => categories.filter(isArchiveCategory),
    [categories],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, paperCounts] = await Promise.all([
        listCategories(),
        getCategoryPaperCounts(),
      ]);
      setCategories(cats);
      setCounts(paperCounts);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载分类失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener('paper-summary:data-changed', onChange);
    return () => window.removeEventListener('paper-summary:data-changed', onChange);
  }, [load]);

  const handleCreateReadCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      // Always create top-level archive category; never under 未读
      await createCategory(newName, null);
      setNewName('');
      showToast('已读分类已创建', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const openRename = (cat: Category) => {
    if (!isArchiveCategory(cat)) return;
    setRenameTarget(cat);
    setRenameValue(cat.name);
  };

  const handleRename = async () => {
    if (!renameTarget) return;
    try {
      await renameCategory(renameTarget.id, renameValue);
      showToast('已重命名', 'success');
      setRenameTarget(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重命名失败', 'error');
    }
  };

  const startDelete = async (cat: Category) => {
    if (!isArchiveCategory(cat)) return;
    try {
      const count = await countPapersInCategory(cat.id);
      if (count === 0) {
        setConfirmEmptyDelete(cat);
        return;
      }
      setDeleteTarget(cat);
      setDeleteCount(count);
      setMoveToId(readCategories.find((c) => c.id !== cat.id)?.id ?? '');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无法检查分类', 'error');
    }
  };

  const deleteEmpty = async () => {
    if (!confirmEmptyDelete) return;
    try {
      await deleteCategoryOnly(confirmEmptyDelete.id);
      showToast('分类已删除', 'success');
      setConfirmEmptyDelete(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const deleteWithMove = async () => {
    if (!deleteTarget) return;
    if (!moveToId) {
      showToast('请选择目标分类', 'warning');
      return;
    }
    try {
      const ids = await listPaperIdsByCategory(deleteTarget.id);
      await movePapersToCategory(ids, moveToId);
      await deleteCategoryOnly(deleteTarget.id);
      showToast('分类已删除，论文已移动', 'success');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const deleteWithPapers = async () => {
    if (!deleteTarget) return;
    try {
      await deletePapersByCategory(deleteTarget.id);
      await deleteCategoryOnly(deleteTarget.id);
      showToast('分类及论文已删除', 'success');
      setDeleteTarget(null);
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
        <span aria-current="page">已读</span>
      </nav>
      <header className="page-header">
        <h1>已读</h1>
      </header>

      {loading ? (
        <p className="muted">加载中…</p>
      ) : (
        <section className="read-section" aria-label="已读分类">
          <h2 className="section-title">已读分类</h2>

          <form
            className="inline-form"
            onSubmit={(e) => void handleCreateReadCategory(e)}
          >
            <label className="sr-only" htmlFor="new-read-category">
              已读分类名称
            </label>
            <input
              id="new-read-category"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="新建已读分类名称"
              maxLength={80}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={creating || !newName.trim()}
            >
              {creating ? '创建中…' : '创建已读分类'}
            </button>
          </form>

          {readCategories.length === 0 ? (
            <p className="empty-state">
              还没有已读分类。可在此创建，或标记已读时新建归档分类。
            </p>
          ) : (
            <ul className="category-list">
              {readCategories.map((cat) => (
                <li key={cat.id} className="category-row">
                  <Link to={`/categories/${cat.id}`} className="category-link">
                    <span className="category-name">{cat.name}</span>
                    <span className="category-meta">
                      {counts[cat.id] ?? 0} 篇 · 更新于 {formatDateTime(cat.updatedAt)}
                    </span>
                  </Link>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => openRename(cat)}
                      aria-label={`重命名分类 ${cat.name}`}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-outline"
                      onClick={() => void startDelete(cat)}
                      aria-label={`删除分类 ${cat.name}`}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <Modal
        open={!!renameTarget}
        title="重命名已读分类"
        onClose={() => setRenameTarget(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setRenameTarget(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleRename()}>
              保存
            </button>
          </>
        }
      >
        <label htmlFor="rename-category">名称</label>
        <input
          id="rename-category"
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          autoFocus
        />
      </Modal>

      <Modal
        open={!!deleteTarget}
        title="删除已读分类"
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteTarget(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void deleteWithPapers()}
            >
              连同论文删除
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void deleteWithMove()}
              disabled={!moveToId}
            >
              移动后删除
            </button>
          </>
        }
      >
        <p>
          「{deleteTarget?.name}」中有 <strong>{deleteCount}</strong> 篇论文。请选择处理方式：
        </p>
        <label htmlFor="move-to-category">将论文移到</label>
        <select
          id="move-to-category"
          value={moveToId}
          onChange={(e) => setMoveToId(e.target.value)}
        >
          <option value="">选择目标分类…</option>
          {readCategories
            .filter((c) => c.id !== deleteTarget?.id)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
      </Modal>

      <ConfirmDialog
        open={!!confirmEmptyDelete}
        title="删除已读分类"
        message={`确定删除空分类「${confirmEmptyDelete?.name ?? ''}」吗？`}
        confirmLabel="删除"
        danger
        onConfirm={() => void deleteEmpty()}
        onCancel={() => setConfirmEmptyDelete(null)}
      />
    </div>
  );
}
