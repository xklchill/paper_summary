import { DATA_VERSION } from '@/types';
import { apiJson } from './api';

/**
 * Ensure local filesystem store is ready and version is compatible.
 */
export async function ensureMigrated(): Promise<string> {
  const meta = await apiJson<{ dataVersion: number; storagePath: string }>('/api/meta');
  if (meta.dataVersion > DATA_VERSION) {
    throw new Error(
      `本地数据版本（${meta.dataVersion}）高于当前应用支持的版本（${DATA_VERSION}）。请升级应用后再打开。`,
    );
  }
  return meta.storagePath;
}
