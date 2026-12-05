import { useEffect, useState } from 'react';
import { createCategory, listCategories } from '@/db/categories';
import { updatePaper } from '@/db/papers';
import {
  isArchiveCategory,
  isReadingCategory,
  SUMMARY_FIELDS,
  type Category,
  type Paper,
} from '@/types';
import { Modal } from './Modal';
import { useToast } from './Toast';

interface MarkAsReadModalProps {
  paper: Paper | null;
  onClose: () => void;
  onDone: (targetCategoryId: string) => void;
}

type Mode = 'existing' | 'new';

export function MarkAsReadModal({
  paper,
  onClose,
  onDone,
}: MarkAsReadModalProps) {
  const { showToast } = useToast();
  const [archiveCategories, setArchiveCategories] = useState<Category[]>([]);
  const [mode, setMode] = useState<Mode>('existing');
  const [targetId, setTargetId] = useState('');
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [oneLiner, setOneLiner] = useState('');
  const [summary, setSummary] = useState<Partial<Pick<Paper, 'abstract' | 'notes'>>>({});
  const open = paper !== null;
  const fromReading = isReadingCategory(paper?.categoryId);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setMode('existing');
    setArchiveCategories([]);
    setTargetId('');
    setNewName('');
    setOneLiner(paper?.oneLiner ?? '');
    setSummary({});
    setBusy(false);
    setLoading(true);
    void (async () => {
      try {
        const cats = (await listCategories()).filter(isArchiveCategory);
        if (!active) return;
        setArchiveCategories(cats);
        const first = cats[0];
        setTargetId(first?.id ?? '');
        if (!first) setMode('new');
      } catch (err) {
        if (active) showToast(err instanceof Error ? err.message : '加载分类失败', 'error');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [open, paper?.oneLiner, showToast]);

  const canSubmit = !loading && (mode === 'new'
    ? newName.trim().length > 0
    : archiveCategories.some((category) => category.id === targetId));

  const handleConfirm = async () => {
    if (!paper || busy || !canSubmit) return;
    setBusy(true);
    try {
      let categoryId = targetId;
      if (mode === 'new') {
        const created = await createCategory(newName, null);
        categoryId = created.id;
        setArchiveCategories((current) => [...current, created]);
        setTargetId(created.id);
        setMode('existing');
      }

      await updatePaper(paper.id, {
        categoryId,
        expectedCategoryId: paper.categoryId,
        oneLiner: oneLiner.trim(),
        ...(fromReading ? { abstract: '', ...summary } : {}),
      });
      showToast('已移到已读分类', 'success');
      onDone(categoryId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败', 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="标记已读并分类"
      onClose={() => { if (!busy) onClose(); }}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleConfirm()}
            disabled={busy || !canSubmit}
          >
            {busy ? '处理中…' : '确认转移'}
          </button>
        </>
      }
    >
      <p>
        将「<strong>{paper?.title}</strong>」移到已读分类。
      </p>

      <div className="stack-form">
        <label htmlFor="mark-read-oneliner">一句话总结（建议填写）</label>
        <textarea
          id="mark-read-oneliner"
          value={oneLiner}
          onChange={(e) => setOneLiner(e.target.value)}
          rows={2}
          maxLength={200}
          placeholder="用一句话写出这篇对你意味着什么…"
          disabled={busy}
        />
      </div>

      <fieldset className="mark-read-mode" disabled={busy || loading}>
        <legend className="sr-only">分类方式</legend>
        <label className="radio-row">
          <input
            type="radio"
            name="mark-read-mode"
            checked={mode === 'existing'}
            onChange={() => setMode('existing')}
            disabled={busy || loading || archiveCategories.length === 0}
          />
          放到已有分类
        </label>
        <label className="radio-row">
          <input
            type="radio"
            name="mark-read-mode"
            checked={mode === 'new'}
            onChange={() => setMode('new')}
          />
          创建新分类
        </label>
      </fieldset>

      {mode === 'existing' ? (
        <>
          <label htmlFor="mark-read-target">目标分类</label>
          <select
            id="mark-read-target"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            disabled={archiveCategories.length === 0}
          >
            {archiveCategories.length === 0 ? (
              <option value="">{loading ? '正在加载分类…' : '暂无已读分类'}</option>
            ) : (
              archiveCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))
            )}
          </select>
          {!loading && archiveCategories.length === 0 ? (
            <p className="muted">还没有其他分类，请选择「创建新分类」。</p>
          ) : null}
        </>
      ) : (
        <>
          <label htmlFor="mark-read-new-name">新分类名称</label>
          <input
            id="mark-read-new-name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="例如：机器学习"
            maxLength={80}
            disabled={busy}
            autoFocus
          />
        </>
      )}

      {fromReading ? (
        <div className="stack-form">
          {SUMMARY_FIELDS.map(({ key, label }) => (
            <div className="stack-form" key={key}>
              <label htmlFor={`mark-read-${key}`}>{label}（可选）</label>
              <textarea
                id={`mark-read-${key}`}
                value={summary[key] ?? (key === 'notes' ? paper?.notes ?? '' : '')}
                onChange={(e) => setSummary({ ...summary, [key]: e.target.value })}
                rows={4}
                disabled={busy}
              />
            </div>
          ))}
        </div>
      ) : null}
    </Modal>
  );
}
