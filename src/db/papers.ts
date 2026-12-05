import {
  READING_CATEGORY_ID,
  type Paper,
  type PaperSearchHit,
  type PaperText,
  type PaperUpdate,
  type SearchScope,
  type SortMode,
} from '@/types';
import { apiJson, apiOk } from './api';

export async function searchPapers(
  query: string,
  scope: SearchScope = 'all',
): Promise<PaperSearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({ q, scope });
  return apiJson<PaperSearchHit[]>(`/api/papers/search?${params.toString()}`);
}

export async function listPapersByCategory(
  categoryId: string,
  options?: { query?: string; sort?: SortMode },
): Promise<Paper[]> {
  const params = new URLSearchParams({ categoryId });
  if (options?.query) params.set('query', options.query);
  if (options?.sort) params.set('sort', options.sort);
  return apiJson<Paper[]>(`/api/papers?${params.toString()}`);
}

export async function getPaper(id: string): Promise<Paper | undefined> {
  const res = await fetch(`/api/papers/${encodeURIComponent(id)}`);
  if (res.status === 404) return undefined;
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? '加载论文失败');
  }
  return (await res.json()) as Paper;
}

export interface PaperInput extends Partial<PaperText> {
  categoryId: string;
  title: string;
  attachmentId?: string | null;
}

export async function createPaper(input: PaperInput): Promise<Paper> {
  return apiJson<Paper>('/api/papers', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updatePaper(
  id: string,
  patch: PaperUpdate,
): Promise<Paper> {
  return apiJson<Paper>(`/api/papers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function startReading(paper: Pick<Paper, 'id' | 'categoryId'>): Promise<Paper> {
  return updatePaper(paper.id, { categoryId: READING_CATEGORY_ID, expectedCategoryId: paper.categoryId });
}

export async function movePapersToCategory(
  paperIds: string[],
  targetCategoryId: string,
): Promise<void> {
  await apiOk('/api/papers/move', {
    method: 'POST',
    body: JSON.stringify({ paperIds, targetCategoryId }),
  });
}

export async function deletePaper(id: string): Promise<void> {
  await apiOk(`/api/papers/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function deletePapersByCategory(categoryId: string): Promise<void> {
  await apiOk('/api/papers/delete-by-category', {
    method: 'POST',
    body: JSON.stringify({ categoryId }),
  });
}

export async function listPaperIdsByCategory(categoryId: string): Promise<string[]> {
  const papers = await listPapersByCategory(categoryId);
  return papers.map((p) => p.id);
}
