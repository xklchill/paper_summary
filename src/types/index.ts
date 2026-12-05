/** Current schema version for migrations */
export const DATA_VERSION = 1;

export interface Category {
  id: string;
  name: string;
  /** null = top-level; unread subfolders use parentId = UNREAD_CATEGORY_ID */
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface Paper {
  id: string;
  categoryId: string;
  title: string;
  abstract: string;
  notes: string;
  question: string;
  answer: string;
  attachmentId: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface PdfAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  data: ArrayBuffer;
  uploadedAt: number;
  version: number;
}

/** Paper without heavy fields — used in lists */
export type PaperSummary = Omit<Paper, never>;

export interface BackupMeta {
  version: number;
  exportedAt: number;
  app: string;
}

export interface BackupPayload {
  meta: BackupMeta;
  categories: Category[];
  papers: Paper[];
  attachments: Array<Omit<PdfAttachment, 'data'> & { filePath: string }>;
}

export type ImportConflictStrategy = 'keep' | 'overwrite' | 'cancel';

export interface ImportPreview {
  newCategories: number;
  newPapers: number;
  newAttachments: number;
  conflictCategories: number;
  conflictPapers: number;
  conflictAttachments: number;
  orphanAttachments: number;
}

export type SortMode = 'updatedAt' | 'title';

export const MAX_PDF_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
export const QUOTA_WARN_RATIO = 0.85;

/** Built-in inbox for papers not yet read / categorized */
export const UNREAD_CATEGORY_ID = 'system-unread';
export const UNREAD_CATEGORY_NAME = '未读';
export const READING_CATEGORY_ID = 'system-reading';
export const READING_CATEGORY_NAME = '在读';

export type PaperText = Pick<Paper, 'abstract' | 'notes' | 'question' | 'answer'>;
export type PaperUpdate = Partial<Pick<Paper, 'title' | 'categoryId' | 'attachmentId'> & PaperText> & {
  expectedCategoryId?: string;
};

export const SUMMARY_FIELDS = [
  { key: 'abstract', label: '摘要', empty: '（暂无摘要）', rows: 8 },
  { key: 'notes', label: '个人理解', empty: '（暂无笔记）', rows: 10 },
] as const;

export const QUESTION_ANSWER_FIELDS = [
  { key: 'question', label: '遇到的问题', empty: '（暂无问题）', rows: 8 },
  { key: 'answer', label: '解决后的答案', empty: '（暂无答案）', rows: 10 },
] as const;

export const READING_FIELDS = [SUMMARY_FIELDS[1], ...QUESTION_ANSWER_FIELDS] as const;

export function isUnreadCategory(id: string | null | undefined): boolean {
  return id === UNREAD_CATEGORY_ID;
}

export function isReadingCategory(id: string | null | undefined): boolean {
  return id === READING_CATEGORY_ID;
}

/** Unread inbox itself, or a subdivision under unread */
export function isUnreadTreeCategory(
  category: Pick<Category, 'id' | 'parentId'> | null | undefined,
): boolean {
  if (!category) return false;
  return (
    category.id === UNREAD_CATEGORY_ID ||
    category.parentId === UNREAD_CATEGORY_ID
  );
}

export function normalizeCategory(category: Category): Category {
  return {
    ...category,
    parentId: category.parentId ?? null,
  };
}

export function isArchiveCategory(category: Category): boolean {
  return category.parentId == null && !isUnreadCategory(category.id) && !isReadingCategory(category.id);
}
