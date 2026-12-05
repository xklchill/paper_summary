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

/** Axis-aligned box on a PDF page, normalized to page width/height (0–1). */
export interface PdfHighlightRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfHighlight {
  id: string;
  /** 1-based page number */
  page: number;
  text: string;
  note: string;
  rects: PdfHighlightRect[];
  color: string;
  createdAt: number;
  updatedAt: number;
}

export interface Paper {
  id: string;
  categoryId: string;
  title: string;
  /** One-sentence takeaway for quick review after reading. */
  oneLiner: string;
  abstract: string;
  notes: string;
  question: string;
  answer: string;
  attachmentId: string | null;
  highlights: PdfHighlight[];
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

/** Global search never includes 在读 papers. */
export type SearchScope = 'all' | 'unread' | 'read';

export const SEARCH_SCOPE_LABELS: Record<SearchScope, string> = {
  all: '未读 + 已读',
  unread: '未读',
  read: '已读',
};

export function parseSearchScope(value: string | null | undefined): SearchScope {
  if (value === 'unread' || value === 'read' || value === 'all') return value;
  return 'all';
}

export type SearchMatchField =
  | 'title'
  | 'oneLiner'
  | 'abstract'
  | 'notes'
  | 'question'
  | 'answer'
  | 'highlightText'
  | 'highlightNote';

export const SEARCH_FIELD_LABELS: Record<SearchMatchField, string> = {
  title: '标题',
  oneLiner: '一句话总结',
  abstract: '摘要',
  notes: '个人理解',
  question: '遇到的问题',
  answer: '解决后的答案',
  highlightText: 'PDF 摘录',
  highlightNote: '摘录备注',
};

export interface SearchMatch {
  field: SearchMatchField;
  label: string;
  snippet: string;
  highlightId?: string;
}

export interface PaperSearchHit {
  paperId: string;
  title: string;
  categoryId: string;
  categoryName: string;
  updatedAt: number;
  matches: SearchMatch[];
}

export const MAX_PDF_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
export const QUOTA_WARN_RATIO = 0.85;

/** Built-in inbox for papers not yet read / categorized */
export const UNREAD_CATEGORY_ID = 'system-unread';
export const UNREAD_CATEGORY_NAME = '未读';
export const READING_CATEGORY_ID = 'system-reading';
export const READING_CATEGORY_NAME = '在读';

export type PaperText = Pick<Paper, 'oneLiner' | 'abstract' | 'notes' | 'question' | 'answer'>;
export type PaperUpdate = Partial<
  Pick<Paper, 'title' | 'categoryId' | 'attachmentId' | 'highlights'> & PaperText
> & {
  expectedCategoryId?: string;
};

export const DEFAULT_HIGHLIGHT_COLOR = 'rgba(250, 204, 21, 0.45)';

export function normalizeHighlight(raw: Partial<PdfHighlight> & Pick<PdfHighlight, 'id' | 'page' | 'text'>): PdfHighlight {
  const rects = Array.isArray(raw.rects)
    ? raw.rects
        .filter((r) => r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h))
        .map((r) => ({
          x: clamp01(r.x),
          y: clamp01(r.y),
          w: clamp01(r.w),
          h: clamp01(r.h),
        }))
    : [];
  const now = Date.now();
  return {
    id: raw.id,
    page: Math.max(1, Math.floor(Number(raw.page) || 1)),
    text: String(raw.text ?? '').trim(),
    note: String(raw.note ?? ''),
    rects,
    color: typeof raw.color === 'string' && raw.color ? raw.color : DEFAULT_HIGHLIGHT_COLOR,
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
  };
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export const ONE_LINER_FIELD = {
  key: 'oneLiner',
  label: '一句话总结',
  empty: '（暂无一句话总结）',
  rows: 2,
} as const;

export const SUMMARY_FIELDS = [
  { key: 'abstract', label: '摘要', empty: '（暂无摘要）', rows: 8 },
  { key: 'notes', label: '个人理解', empty: '（暂无笔记）', rows: 10 },
] as const;

export const QUESTION_ANSWER_FIELDS = [
  { key: 'question', label: '遇到的问题', empty: '（暂无问题）', rows: 8 },
  { key: 'answer', label: '解决后的答案', empty: '（暂无答案）', rows: 10 },
] as const;

export const READING_FIELDS = [
  ONE_LINER_FIELD,
  SUMMARY_FIELDS[1],
  ...QUESTION_ANSWER_FIELDS,
] as const;

export const ARCHIVE_FIELDS = [
  ONE_LINER_FIELD,
  ...SUMMARY_FIELDS,
  ...QUESTION_ANSWER_FIELDS,
] as const;

export const ARCHIVE_SUMMARY_FIELDS = [ONE_LINER_FIELD, ...SUMMARY_FIELDS] as const;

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
