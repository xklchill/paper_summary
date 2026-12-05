import type { PdfAttachment } from '@/types';
import { MAX_PDF_SIZE_BYTES } from '@/types';
import { apiJson, apiOk } from './api';

export function validatePdfFile(file: File): void {
  const isPdf =
    file.type === 'application/pdf' ||
    file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    throw new Error('仅支持上传 PDF 文件');
  }
  if (file.size <= 0) {
    throw new Error('文件内容为空');
  }
  if (file.size > MAX_PDF_SIZE_BYTES) {
    throw new Error(
      `文件过大（${(file.size / (1024 * 1024)).toFixed(1)} MB），上限为 ${MAX_PDF_SIZE_BYTES / (1024 * 1024)} MB`,
    );
  }
}

export async function saveAttachmentFromFile(file: File): Promise<PdfAttachment> {
  validatePdfFile(file);

  let data: ArrayBuffer;
  try {
    data = await file.arrayBuffer();
  } catch {
    throw new Error('无法读取所选文件，请重试');
  }

  const res = await fetch('/api/attachments', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf',
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: data,
  });

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? '保存 PDF 附件失败');
  }

  const meta = (await res.json()) as Omit<PdfAttachment, 'data'>;
  return { ...meta, data };
}

export async function getAttachment(
  id: string,
): Promise<PdfAttachment | undefined> {
  const res = await fetch(`/api/attachments/${encodeURIComponent(id)}`);
  if (res.status === 404) return undefined;
  if (!res.ok) {
    throw new Error('读取 PDF 失败');
  }
  const data = await res.arrayBuffer();
  const fileName = decodeURIComponent(res.headers.get('X-File-Name') ?? 'file.pdf');
  const fileSize = Number(res.headers.get('X-File-Size') ?? data.byteLength);
  const uploadedAt = Number(res.headers.get('X-Uploaded-At') ?? Date.now());
  const version = Number(res.headers.get('X-Attachment-Version') ?? 1);
  return {
    id,
    fileName,
    mimeType: res.headers.get('Content-Type') ?? 'application/pdf',
    fileSize,
    data,
    uploadedAt,
    version,
  };
}

export async function getAttachmentMeta(
  id: string,
): Promise<Omit<PdfAttachment, 'data'> | undefined> {
  const att = await getAttachment(id);
  if (!att) return undefined;
  const { data: _data, ...meta } = att;
  return meta;
}

export async function deleteAttachment(id: string): Promise<void> {
  await apiOk(`/api/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function putAttachment(attachment: PdfAttachment): Promise<void> {
  // Used by import path via dedicated /api/import; keep for compatibility.
  const res = await fetch('/api/attachments', {
    method: 'POST',
    headers: {
      'Content-Type': attachment.mimeType || 'application/pdf',
      'X-File-Name': encodeURIComponent(attachment.fileName),
    },
    body: attachment.data,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? '保存附件失败');
  }
}

export async function listAllAttachmentMetas(): Promise<Omit<PdfAttachment, 'data'>[]> {
  return apiJson<Omit<PdfAttachment, 'data'>[]>('/api/attachments');
}

export async function listAllAttachments(): Promise<PdfAttachment[]> {
  const metas = await listAllAttachmentMetas();
  const result: PdfAttachment[] = [];
  for (const meta of metas) {
    const full = await getAttachment(meta.id);
    if (full) result.push(full);
  }
  return result;
}
