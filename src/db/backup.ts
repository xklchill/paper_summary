import JSZip from 'jszip';
import type {
  BackupPayload,
  Category,
  ImportConflictStrategy,
  ImportPreview,
  Paper,
  PdfAttachment,
} from '@/types';
import { DATA_VERSION } from '@/types';
import { apiJson, apiOk } from './api';
import { listAllAttachments, listAllAttachmentMetas } from './attachments';
import { listCategories } from './categories';

const MANIFEST_PATH = 'manifest.json';
const ATTACHMENTS_DIR = 'attachments';

async function listAllPapers(): Promise<Paper[]> {
  return apiJson<Paper[]>('/api/papers');
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function exportBackupZip(): Promise<Blob> {
  const [categories, papers, attachments] = await Promise.all([
    listCategories(),
    listAllPapers(),
    listAllAttachments(),
  ]);

  const zip = new JSZip();
  const attachmentEntries = attachments.map((att) => {
    const safeName = att.fileName.replace(/[\\/:*?"<>|]/g, '_');
    const filePath = `${ATTACHMENTS_DIR}/${att.id}_${safeName}`;
    zip.file(filePath, att.data);
    return {
      id: att.id,
      fileName: att.fileName,
      mimeType: att.mimeType,
      fileSize: att.fileSize,
      uploadedAt: att.uploadedAt,
      version: att.version,
      filePath,
    };
  });

  const payload: BackupPayload = {
    meta: {
      version: DATA_VERSION,
      exportedAt: Date.now(),
      app: 'paper-summary',
    },
    categories,
    papers,
    attachments: attachmentEntries,
  };

  zip.file(MANIFEST_PATH, JSON.stringify(payload, null, 2));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

interface ParsedBackup {
  payload: BackupPayload;
  attachmentData: Map<string, ArrayBuffer>;
}

export async function parseBackupZip(file: File): Promise<ParsedBackup> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error('无法解析 ZIP 文件，请确认选择了正确的备份包');
  }

  const manifestFile = zip.file(MANIFEST_PATH);
  if (!manifestFile) {
    throw new Error('备份包缺少 manifest.json');
  }

  let payload: BackupPayload;
  try {
    payload = JSON.parse(await manifestFile.async('string')) as BackupPayload;
  } catch {
    throw new Error('manifest.json 格式无效');
  }

  if (!payload.meta || payload.meta.app !== 'paper-summary') {
    throw new Error('不是本应用导出的备份包');
  }
  if (typeof payload.meta.version !== 'number') {
    throw new Error('备份数据缺少版本号');
  }
  if (payload.meta.version > DATA_VERSION) {
    throw new Error(
      `备份版本（${payload.meta.version}）高于当前应用（${DATA_VERSION}），请先升级应用`,
    );
  }
  if (!Array.isArray(payload.categories) || !Array.isArray(payload.papers)) {
    throw new Error('备份数据结构不完整');
  }
  if (!Array.isArray(payload.attachments)) {
    throw new Error('备份缺少附件清单');
  }

  const attachmentData = new Map<string, ArrayBuffer>();
  for (const meta of payload.attachments) {
    if (!meta.id || !meta.filePath) {
      throw new Error('附件清单条目缺少 id 或 filePath');
    }
    const entry = zip.file(meta.filePath);
    if (!entry) {
      throw new Error(`备份包缺少附件文件：${meta.filePath}`);
    }
    attachmentData.set(meta.id, await entry.async('arraybuffer'));
  }

  for (const paper of payload.papers) {
    if (paper.attachmentId && !attachmentData.has(paper.attachmentId)) {
      const listed = payload.attachments.some((a) => a.id === paper.attachmentId);
      if (!listed) {
        throw new Error(
          `论文「${paper.title}」引用了不存在的附件 ${paper.attachmentId}`,
        );
      }
    }
  }

  return { payload, attachmentData };
}

export async function previewImport(parsed: ParsedBackup): Promise<ImportPreview> {
  const [existingCategories, existingPapers, existingAttachments] =
    await Promise.all([
      listCategories(),
      listAllPapers(),
      listAllAttachmentMetas(),
    ]);

  const catIds = new Set(existingCategories.map((c) => c.id));
  const paperIds = new Set(existingPapers.map((p) => p.id));
  const attIds = new Set(existingAttachments.map((a) => a.id));

  const { payload } = parsed;
  let newCategories = 0;
  let conflictCategories = 0;
  for (const c of payload.categories) {
    if (catIds.has(c.id)) conflictCategories += 1;
    else newCategories += 1;
  }

  let newPapers = 0;
  let conflictPapers = 0;
  for (const p of payload.papers) {
    if (paperIds.has(p.id)) conflictPapers += 1;
    else newPapers += 1;
  }

  let newAttachments = 0;
  let conflictAttachments = 0;
  for (const a of payload.attachments) {
    if (attIds.has(a.id)) conflictAttachments += 1;
    else newAttachments += 1;
  }

  const referenced = new Set(
    payload.papers.map((p) => p.attachmentId).filter(Boolean) as string[],
  );
  let orphanAttachments = 0;
  for (const a of payload.attachments) {
    if (!referenced.has(a.id)) orphanAttachments += 1;
  }

  return {
    newCategories,
    newPapers,
    newAttachments,
    conflictCategories,
    conflictPapers,
    conflictAttachments,
    orphanAttachments,
  };
}

export async function importBackup(
  parsed: ParsedBackup,
  strategy: ImportConflictStrategy,
): Promise<void> {
  if (strategy === 'cancel') return;

  const { payload, attachmentData } = parsed;
  const attachments = payload.attachments.map((meta) => {
    const data = attachmentData.get(meta.id);
    if (!data) throw new Error(`附件数据缺失：${meta.id}`);
    return {
      id: meta.id,
      fileName: meta.fileName,
      mimeType: meta.mimeType || 'application/pdf',
      fileSize: meta.fileSize || data.byteLength,
      uploadedAt: meta.uploadedAt || Date.now(),
      version: DATA_VERSION,
      dataBase64: arrayBufferToBase64(data),
    };
  });

  try {
    await apiOk('/api/import', {
      method: 'POST',
      body: JSON.stringify({
        strategy,
        categories: payload.categories,
        papers: payload.papers,
        attachments,
      }),
    });
  } catch (error) {
    throw new Error(
      `导入失败：${error instanceof Error ? error.message : '未知错误'}。请检查磁盘空间后重试。`,
    );
  }
}

export type { Category, Paper, PdfAttachment };
