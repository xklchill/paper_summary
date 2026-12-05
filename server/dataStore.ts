import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  DATA_VERSION,
  normalizeCategory,
  READING_CATEGORY_ID,
  READING_CATEGORY_NAME,
  UNREAD_CATEGORY_ID,
  UNREAD_CATEGORY_NAME,
  type Category,
  type Paper,
  type PaperText,
  type PaperUpdate,
} from '../src/types/index';

export type { Category, Paper };

const SYSTEM_CATEGORIES = new Map([
  [UNREAD_CATEGORY_ID, UNREAD_CATEGORY_NAME],
  [READING_CATEGORY_ID, READING_CATEGORY_NAME],
]);

export interface AttachmentMeta {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: number;
  version: number;
}

export type AttachmentRecord = AttachmentMeta & { data: Buffer };

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(rootDir, 'data');
/** Path shown in the UI and logs. Absolute machine paths stay internal. */
export const DATA_DIR_LABEL = 'data';
const CATEGORIES_FILE = path.join(DATA_DIR, 'categories.json');
const PAPERS_FILE = path.join(DATA_DIR, 'papers.json');
const META_FILE = path.join(DATA_DIR, 'meta.json');
const ATTACHMENTS_DIR = path.join(DATA_DIR, 'attachments');

async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await fs.rename(tmp, filePath);
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw err;
  }
}

function ensureSystemCategories(categories: Map<string, Category>): void {
  const now = Date.now();
  for (const [id, name] of SYSTEM_CATEGORIES) {
    const existing = categories.get(id);
    categories.set(id, {
      createdAt: now,
      updatedAt: now,
      ...existing,
      id,
      name,
      parentId: null,
      version: DATA_VERSION,
    });
  }
}

let initializingStore: Promise<void> | undefined;

export function ensureDataStore(): Promise<void> {
  initializingStore ??= initializeDataStore().finally(() => {
    initializingStore = undefined;
  });
  return initializingStore;
}

async function initializeDataStore(): Promise<void> {
  await ensureDir(DATA_DIR);
  await ensureDir(ATTACHMENTS_DIR);

  const categories = await readJsonFile<Category[]>(CATEGORIES_FILE, []);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const needsSystemCategories = [...SYSTEM_CATEGORIES].some(([id, name]) => {
    const category = byId.get(id);
    return category?.name !== name || category.parentId !== null;
  });
  if (needsSystemCategories) {
    ensureSystemCategories(byId);
    await saveCategories([...byId.values()]);
  }
  if (!(await exists(PAPERS_FILE))) {
    await writeJsonAtomic(PAPERS_FILE, []);
  }
  if (!(await exists(META_FILE))) {
    await writeJsonAtomic(META_FILE, {
      dataVersion: DATA_VERSION,
      storage: 'filesystem',
      createdAt: Date.now(),
    });
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function getMeta(): Promise<{ dataVersion: number; storagePath: string }> {
  await ensureDataStore();
  const meta = await readJsonFile<{ dataVersion?: number }>(META_FILE, {});
  return {
    dataVersion: meta.dataVersion ?? DATA_VERSION,
    storagePath: DATA_DIR_LABEL,
  };
}

export async function listCategories(): Promise<Category[]> {
  await ensureDataStore();
  const raw = await readJsonFile<Array<Category & { parentId?: string | null }>>(
    CATEGORIES_FILE,
    [],
  );
  const needsBackfill = raw.some((c) => !('parentId' in c));
  const items = raw.map(normalizeCategory);
  if (needsBackfill) {
    await saveCategories(items);
  }
  return items.sort((a, b) => {
    if (a.id === UNREAD_CATEGORY_ID) return -1;
    if (b.id === UNREAD_CATEGORY_ID) return 1;
    if ((a.parentId ?? null) !== (b.parentId ?? null)) {
      return (a.parentId ?? '').localeCompare(b.parentId ?? '');
    }
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

async function saveCategories(items: Category[]): Promise<void> {
  await writeJsonAtomic(CATEGORIES_FILE, items);
}

export async function getCategory(id: string): Promise<Category | undefined> {
  return (await listCategories()).find((c) => c.id === id);
}

export async function createCategory(
  name: string,
  parentId: string | null = null,
): Promise<Category> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('分类名称不能为空');
  if ([...SYSTEM_CATEGORIES.values()].includes(trimmed)) {
    throw new Error(`「${trimmed}」为系统分类，请使用其他名称`);
  }

  const items = await listCategories();
  const normalizedParent = parentId || null;
  if (normalizedParent) {
    const parent = items.find((c) => c.id === normalizedParent);
    if (!parent) throw new Error('父分类不存在');
    // Only allow one-level subdivisions under 未读
    if (normalizedParent !== UNREAD_CATEGORY_ID) {
      throw new Error('仅支持在「未读」下创建细分分类');
    }
  }

  const now = Date.now();
  const category: Category = {
    id: randomUUID(),
    name: trimmed,
    parentId: normalizedParent,
    createdAt: now,
    updatedAt: now,
    version: DATA_VERSION,
  };
  items.push(category);
  await saveCategories(items);

  if (normalizedParent === UNREAD_CATEGORY_ID) {
    const unread = items.find((c) => c.id === UNREAD_CATEGORY_ID);
    if (unread) {
      unread.updatedAt = now;
      await saveCategories(items);
    }
  }

  return category;
}

export async function renameCategory(id: string, name: string): Promise<Category> {
  const systemName = SYSTEM_CATEGORIES.get(id);
  if (systemName) {
    throw new Error(`系统「${systemName}」分类不可重命名`);
  }
  const trimmed = name.trim();
  if (!trimmed) throw new Error('分类名称不能为空');
  if ([...SYSTEM_CATEGORIES.values()].includes(trimmed)) {
    throw new Error(`「${trimmed}」为系统分类，请使用其他名称`);
  }
  const items = await listCategories();
  const idx = items.findIndex((c) => c.id === id);
  if (idx < 0) throw new Error('分类不存在');
  items[idx] = {
    ...items[idx],
    name: trimmed,
    updatedAt: Date.now(),
    version: DATA_VERSION,
  };
  await saveCategories(items);
  return items[idx];
}

export async function deleteCategoryOnly(id: string): Promise<void> {
  const systemName = SYSTEM_CATEGORIES.get(id);
  if (systemName) {
    throw new Error(`系统「${systemName}」分类不可删除`);
  }
  const items = await listCategories();
  if (items.some((c) => c.parentId === id)) {
    throw new Error('请先删除或移走该分类下的细分分类');
  }
  await saveCategories(items.filter((c) => c.id !== id));
}

export function getUnreadTreeIds(categories: Category[]): Set<string> {
  const ids = new Set<string>([UNREAD_CATEGORY_ID]);
  for (const cat of categories) {
    if (cat.parentId === UNREAD_CATEGORY_ID) ids.add(cat.id);
  }
  return ids;
}

export async function getUnreadPaperCount(): Promise<number> {
  const [categories, papers] = await Promise.all([listCategories(), listPapers()]);
  const unreadIds = getUnreadTreeIds(categories);
  return papers.filter((p) => unreadIds.has(p.categoryId)).length;
}

export async function listPapers(): Promise<Paper[]> {
  await ensureDataStore();
  const papers = await readJsonFile<Paper[]>(PAPERS_FILE, []);
  return papers.map(normalizePaper);
}

function normalizePaper(paper: Paper): Paper {
  return { ...paper, question: paper.question ?? '', answer: paper.answer ?? '' };
}

async function savePapers(items: Paper[]): Promise<void> {
  await writeJsonAtomic(PAPERS_FILE, items);
}

// Serialize changes that read and rewrite the same papers.json file.
let paperWrites = Promise.resolve();

function queuePaperWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = paperWrites.then(write);
  paperWrites = result.then(() => undefined, () => undefined);
  return result;
}

export async function getPaper(id: string): Promise<Paper | undefined> {
  return (await listPapers()).find((p) => p.id === id);
}

export async function listPapersByCategory(
  categoryId: string,
  options?: { query?: string; sort?: 'updatedAt' | 'title' },
): Promise<Paper[]> {
  let papers = (await listPapers()).filter((p) => p.categoryId === categoryId);
  const query = options?.query?.trim().toLowerCase();
  if (query) {
    papers = papers.filter((p) => p.title.toLowerCase().includes(query));
  }
  const sort = options?.sort ?? 'updatedAt';
  if (sort === 'title') {
    papers.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  } else {
    papers.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return papers;
}

export async function createPaper(input: Partial<PaperText> & {
  categoryId: string;
  title: string;
  attachmentId?: string | null;
}): Promise<Paper> {
  const title = input.title.trim();
  if (!title) throw new Error('论文标题不能为空');
  const now = Date.now();
  const paper: Paper = {
    id: randomUUID(),
    categoryId: input.categoryId,
    title,
    abstract: input.abstract?.trim() ?? '',
    notes: input.notes?.trim() ?? '',
    question: input.question?.trim() ?? '',
    answer: input.answer?.trim() ?? '',
    attachmentId: input.attachmentId ?? null,
    createdAt: now,
    updatedAt: now,
    version: DATA_VERSION,
  };
  return queuePaperWrite(async () => {
    const items = await listPapers();
    items.push(paper);
    await savePapers(items);
    return paper;
  });
}

export async function updatePaper(
  id: string,
  patch: PaperUpdate,
): Promise<Paper> {
  return queuePaperWrite(async () => {
    const items = await listPapers();
    const idx = items.findIndex((p) => p.id === id);
    if (idx < 0) throw new Error('论文不存在');
    const current = items[idx];
    if (patch.expectedCategoryId !== undefined && current.categoryId !== patch.expectedCategoryId) {
      throw new Error('论文分类已变更，请刷新后重试');
    }
    const categoryId = patch.categoryId ?? current.categoryId;
    if (categoryId !== current.categoryId && !(await getCategory(categoryId))) {
      throw new Error('目标分类不存在');
    }
    const title = patch.title?.trim();
    if (title === '') throw new Error('论文标题不能为空');

    const updated: Paper = {
      ...current,
      title: title ?? current.title,
      abstract: patch.abstract ?? current.abstract,
      notes: patch.notes ?? current.notes,
      question: patch.question ?? current.question,
      answer: patch.answer ?? current.answer,
      categoryId,
      attachmentId: patch.attachmentId === undefined ? current.attachmentId : patch.attachmentId,
      updatedAt: Date.now(),
      version: DATA_VERSION,
    };
    items[idx] = updated;
    await savePapers(items);
    return updated;
  });
}

export async function movePapersToCategory(
  paperIds: string[],
  targetCategoryId: string,
): Promise<void> {
  if (paperIds.length === 0) return;
  await queuePaperWrite(async () => {
    const idSet = new Set(paperIds);
    const items = await listPapers();
    const now = Date.now();
    await savePapers(items.map((paper) => idSet.has(paper.id)
      ? { ...paper, categoryId: targetCategoryId, updatedAt: now, version: DATA_VERSION }
      : paper));
  });
}

function deleteMatchingPapers(matches: (paper: Paper) => boolean): Promise<void> {
  return queuePaperWrite(async () => {
    const items = await listPapers();
    const removed = items.filter(matches);
    if (removed.length === 0) return;
    await savePapers(items.filter((paper) => !matches(paper)));
    await Promise.allSettled(removed.map((paper) => paper.attachmentId && deleteAttachment(paper.attachmentId)));
  });
}

export function deletePaper(id: string): Promise<void> {
  return deleteMatchingPapers((paper) => paper.id === id);
}

export function deletePapersByCategory(categoryId: string): Promise<void> {
  return deleteMatchingPapers((paper) => paper.categoryId === categoryId);
}

export async function getCategoryPaperCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const paper of await listPapers()) {
    counts[paper.categoryId] = (counts[paper.categoryId] ?? 0) + 1;
  }
  return counts;
}

function attachmentMetaPath(id: string): string {
  return path.join(ATTACHMENTS_DIR, `${id}.json`);
}

function attachmentPdfPath(id: string): string {
  return path.join(ATTACHMENTS_DIR, `${id}.pdf`);
}

export async function listAttachmentMetas(): Promise<AttachmentMeta[]> {
  await ensureDataStore();
  const entries = await fs.readdir(ATTACHMENTS_DIR);
  const metas: AttachmentMeta[] = [];
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const meta = await readJsonFile<AttachmentMeta | null>(
      path.join(ATTACHMENTS_DIR, name),
      null,
    );
    if (meta) metas.push(meta);
  }
  return metas;
}

export async function getAttachmentMeta(
  id: string,
): Promise<AttachmentMeta | undefined> {
  return readJsonFile<AttachmentMeta | undefined>(
    attachmentMetaPath(id),
    undefined,
  );
}

export async function getAttachment(id: string): Promise<AttachmentRecord | undefined> {
  const meta = await getAttachmentMeta(id);
  if (!meta) return undefined;
  try {
    const data = await fs.readFile(attachmentPdfPath(id));
    return { ...meta, data };
  } catch {
    return undefined;
  }
}

export async function saveAttachment(input: {
  fileName: string;
  mimeType?: string;
  data: Buffer;
}): Promise<AttachmentMeta> {
  await ensureDataStore();
  if (!input.data.length) throw new Error('文件内容为空');
  if (input.data.length > 100 * 1024 * 1024) {
    throw new Error('文件过大，上限为 100 MB');
  }
  const id = randomUUID();
  const meta: AttachmentMeta = {
    id,
    fileName: input.fileName,
    mimeType: input.mimeType || 'application/pdf',
    fileSize: input.data.length,
    uploadedAt: Date.now(),
    version: DATA_VERSION,
  };
  const pdfTmp = `${attachmentPdfPath(id)}.tmp`;
  await fs.writeFile(pdfTmp, input.data);
  await fs.rename(pdfTmp, attachmentPdfPath(id));
  await writeJsonAtomic(attachmentMetaPath(id), meta);
  return meta;
}

export async function putAttachment(record: AttachmentRecord): Promise<void> {
  await ensureDataStore();
  const meta: AttachmentMeta = {
    id: record.id,
    fileName: record.fileName,
    mimeType: record.mimeType || 'application/pdf',
    fileSize: record.fileSize || record.data.length,
    uploadedAt: record.uploadedAt || Date.now(),
    version: DATA_VERSION,
  };
  const pdfTmp = `${attachmentPdfPath(record.id)}.tmp`;
  await fs.writeFile(pdfTmp, record.data);
  await fs.rename(pdfTmp, attachmentPdfPath(record.id));
  await writeJsonAtomic(attachmentMetaPath(record.id), meta);
}

export async function deleteAttachment(id: string): Promise<void> {
  await Promise.allSettled([
    fs.unlink(attachmentMetaPath(id)),
    fs.unlink(attachmentPdfPath(id)),
  ]);
}

interface ImportData {
  categories: Category[];
  papers: Paper[];
  attachments: AttachmentRecord[];
  strategy: 'keep' | 'overwrite';
}

export function replaceAllData(input: ImportData): Promise<void> {
  return queuePaperWrite(() => importData(input));
}

async function importData(input: ImportData): Promise<void> {
  await ensureDataStore();
  const existingCats = await listCategories();
  const existingPapers = await listPapers();
  const existingAtts = await listAttachmentMetas();

  const catMap = new Map(existingCats.map((c) => [c.id, c]));
  const paperMap = new Map(existingPapers.map((p) => [p.id, p]));
  const attIds = new Set(existingAtts.map((a) => a.id));

  for (const cat of input.categories) {
    const exists = catMap.has(cat.id);
    if (exists && input.strategy === 'keep') continue;
    catMap.set(cat.id, { ...cat, version: DATA_VERSION });
  }
  for (const paper of input.papers) {
    const exists = paperMap.has(paper.id);
    if (exists && input.strategy === 'keep') continue;
    paperMap.set(paper.id, normalizePaper({ ...paper, version: DATA_VERSION }));
  }

  // Write attachments first; on failure, leave JSON as-is
  for (const att of input.attachments) {
    const exists = attIds.has(att.id);
    if (exists && input.strategy === 'keep') continue;
    await putAttachment({
      ...att,
      version: DATA_VERSION,
    });
  }

  ensureSystemCategories(catMap);
  await saveCategories([...catMap.values()]);
  await savePapers([...paperMap.values()]);
}

export async function getStorageStats(): Promise<{
  storagePath: string;
  usageBytes: number;
}> {
  await ensureDataStore();
  let usageBytes = 0;

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        const st = await fs.stat(full);
        usageBytes += st.size;
      }
    }
  }

  await walk(DATA_DIR);
  return { storagePath: DATA_DIR_LABEL, usageBytes };
}
