import { useState } from 'react';
import type { PdfHighlight } from '@/types';

interface HighlightListProps {
  highlights: PdfHighlight[];
  activeId: string | null;
  busy?: boolean;
  onJump: (id: string) => void;
  onChangeNote: (id: string, note: string) => void;
  onDelete: (id: string) => void;
}

export function HighlightList({
  highlights,
  activeId,
  busy = false,
  onJump,
  onChangeNote,
  onDelete,
}: HighlightListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState('');

  const sorted = [...highlights].sort(
    (a, b) => a.page - b.page || a.createdAt - b.createdAt,
  );

  const startEdit = (highlight: PdfHighlight) => {
    setEditingId(highlight.id);
    setDraftNote(highlight.note);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftNote('');
  };

  const saveEdit = () => {
    if (!editingId) return;
    onChangeNote(editingId, draftNote);
    cancelEdit();
  };

  return (
    <section className="highlight-panel" aria-label="PDF 摘录">
      <div className="highlight-panel-header">
        <h2>PDF 摘录</h2>
        <span className="muted">{sorted.length} 条</span>
      </div>

      {sorted.length === 0 ? (
        <p className="muted highlight-empty">
          在右侧 PDF 中划选文字，点击「添加摘录」即可保存高亮。可在此补充短注，便于回顾。
        </p>
      ) : (
        <ul className="highlight-list">
          {sorted.map((highlight) => {
            const isEditing = editingId === highlight.id;
            return (
              <li
                key={highlight.id}
                className={`highlight-item${activeId === highlight.id ? ' is-active' : ''}`}
              >
                <div className="highlight-item-meta">
                  <span className="highlight-page">第 {highlight.page} 页</span>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => onJump(highlight.id)}
                    >
                      定位
                    </button>
                    {!isEditing ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => startEdit(highlight)}
                      >
                        {highlight.note ? '改注' : '加注'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-danger-outline"
                      disabled={busy}
                      onClick={() => onDelete(highlight.id)}
                    >
                      删除
                    </button>
                  </div>
                </div>
                <blockquote className="highlight-quote">{highlight.text}</blockquote>
                {isEditing ? (
                  <div className="highlight-note-edit">
                    <label className="sr-only" htmlFor={`highlight-note-${highlight.id}`}>
                      摘录备注
                    </label>
                    <textarea
                      id={`highlight-note-${highlight.id}`}
                      rows={3}
                      value={draftNote}
                      disabled={busy}
                      placeholder="写一句为什么划这句…"
                      onChange={(e) => setDraftNote(e.target.value)}
                    />
                    <div className="row-actions">
                      <button type="button" className="btn" disabled={busy} onClick={cancelEdit}>
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={saveEdit}
                      >
                        保存备注
                      </button>
                    </div>
                  </div>
                ) : highlight.note ? (
                  <p className="highlight-note">{highlight.note}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
