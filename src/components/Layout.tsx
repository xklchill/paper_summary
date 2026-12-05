import { useEffect, useState, type FormEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { exportBackupZip, importBackup, parseBackupZip, previewImport } from '@/db/backup';
import { parseSearchScope, type ImportConflictStrategy, type ImportPreview } from '@/types';
import { downloadBlob } from '@/utils/format';
import { getStorageQuota } from '@/utils/storageQuota';
import { Modal } from './Modal';
import { useToast } from './Toast';

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { showToast } = useToast();
  const [storageLabel, setStorageLabel] = useState('');
  const [headerQuery, setHeaderQuery] = useState(() =>
    location.pathname === '/search' ? (searchParams.get('q') ?? '') : '',
  );

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [parsedBackup, setParsedBackup] = useState<Awaited<
    ReturnType<typeof parseBackupZip>
  > | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  const refreshQuota = async () => {
    const info = await getStorageQuota();
    if (!info) {
      setStorageLabel('');
      return;
    }
    setStorageLabel(`数据目录 ${info.storagePath}（已用 ${info.usageLabel}）`);
  };

  useEffect(() => {
    void refreshQuota();
  }, [location.pathname]);

  useEffect(() => {
    if (location.pathname === '/search') {
      setHeaderQuery(searchParams.get('q') ?? '');
    }
  }, [location.pathname, searchParams]);

  const submitHeaderSearch = (e: FormEvent) => {
    e.preventDefault();
    const next = headerQuery.trim();
    const params = new URLSearchParams();
    if (next) params.set('q', next);
    const scope = parseSearchScope(searchParams.get('scope'));
    if (scope !== 'all') params.set('scope', scope);
    const qs = params.toString();
    navigate(qs ? `/search?${qs}` : '/search');
  };

  const handleExport = async () => {
    setExportBusy(true);
    try {
      const blob = await exportBackupZip();
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadBlob(blob, `paper-summary-backup-${stamp}.zip`);
      showToast('备份已导出', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败', 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const resetImport = () => {
    setImportOpen(false);
    setImportFile(null);
    setImportPreview(null);
    setParsedBackup(null);
    setImportBusy(false);
  };

  const handleImportFile = async (file: File) => {
    setImportBusy(true);
    try {
      const parsed = await parseBackupZip(file);
      const preview = await previewImport(parsed);
      setParsedBackup(parsed);
      setImportPreview(preview);
      setImportFile(file);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无法读取备份', 'error');
      resetImport();
      setImportOpen(true);
    } finally {
      setImportBusy(false);
    }
  };

  const runImport = async (strategy: ImportConflictStrategy) => {
    if (!parsedBackup) return;
    if (strategy === 'cancel') {
      resetImport();
      return;
    }
    setImportBusy(true);
    try {
      await importBackup(parsedBackup, strategy);
      showToast('导入完成', 'success');
      resetImport();
      await refreshQuota();
      // Force remount of child routes by soft reload of location
      window.dispatchEvent(new CustomEvent('paper-summary:data-changed'));
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败', 'error');
    } finally {
      setImportBusy(false);
    }
  };

  const hasConflicts =
    !!importPreview &&
    (importPreview.conflictCategories > 0 ||
      importPreview.conflictPapers > 0 ||
      importPreview.conflictAttachments > 0);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="brand" aria-label="返回分类列表">
            本地论文库
          </Link>
          <form className="header-search" onSubmit={submitHeaderSearch} role="search">
            <label className="sr-only" htmlFor="header-global-search">
              全局搜索笔记
            </label>
            <input
              id="header-global-search"
              type="search"
              value={headerQuery}
              placeholder="搜索标题 / 笔记 / 摘录…"
              onChange={(e) => setHeaderQuery(e.target.value)}
            />
            <button type="submit" className="btn">
              搜索
            </button>
          </form>
          <nav className="header-actions" aria-label="数据管理">
            <button
              type="button"
              className="btn"
              onClick={() => void handleExport()}
              disabled={exportBusy}
              aria-label="导出备份"
            >
              {exportBusy ? '导出中…' : '导出备份'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setImportOpen(true)}
              aria-label="导入备份"
            >
              导入备份
            </button>
          </nav>
        </div>
        {storageLabel ? (
          <div className="quota-banner" role="status">
            {storageLabel}
          </div>
        ) : null}
      </header>

      <main className="app-main">
        <Outlet />
      </main>

      <Modal
        open={importOpen}
        title="导入备份"
        onClose={resetImport}
        wide
        footer={
          importPreview ? (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => void runImport('cancel')}
                disabled={importBusy}
              >
                取消
              </button>
              {hasConflicts ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void runImport('keep')}
                    disabled={importBusy}
                  >
                    保留现有数据
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void runImport('overwrite')}
                    disabled={importBusy}
                  >
                    覆盖现有数据
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void runImport('overwrite')}
                  disabled={importBusy}
                >
                  {importBusy ? '导入中…' : '确认导入'}
                </button>
              )}
            </>
          ) : (
            <button type="button" className="btn" onClick={resetImport}>
              关闭
            </button>
          )
        }
      >
        {!importPreview ? (
          <div className="import-pick">
            <p>选择此前导出的 ZIP 备份文件。导入前会校验结构与版本。</p>
            <label className="file-label">
              <span className="btn btn-primary">选择 ZIP 文件</span>
              <input
                type="file"
                accept=".zip,application/zip"
                className="sr-only"
                aria-label="选择备份 ZIP 文件"
                disabled={importBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportFile(f);
                }}
              />
            </label>
            {importBusy ? <p className="muted">正在解析备份…</p> : null}
          </div>
        ) : (
          <div className="import-preview">
            <p>
              文件：<strong>{importFile?.name}</strong>
            </p>
            <ul>
              <li>新增分类：{importPreview.newCategories}</li>
              <li>新增论文：{importPreview.newPapers}</li>
              <li>新增附件：{importPreview.newAttachments}</li>
              <li>冲突分类：{importPreview.conflictCategories}</li>
              <li>冲突论文：{importPreview.conflictPapers}</li>
              <li>冲突附件：{importPreview.conflictAttachments}</li>
              {importPreview.orphanAttachments > 0 ? (
                <li>未引用附件：{importPreview.orphanAttachments}</li>
              ) : null}
            </ul>
            {hasConflicts ? (
              <p className="warning-text">
                检测到与现有数据相同 ID 的条目。可选择保留现有、覆盖，或取消导入。
              </p>
            ) : (
              <p className="muted">未发现冲突，确认后将写入本地数据库。</p>
            )}
            <p className="muted">导入失败时不会留下部分写入的数据。</p>
          </div>
        )}
      </Modal>
    </div>
  );
}
