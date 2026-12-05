import type { Plugin, Connect } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { parseSearchScope, type PdfHighlight } from '../src/types/index';
import * as store from './dataStore';

type JsonBody = Record<string, unknown>;

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage): Promise<JsonBody> {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8')) as JsonBody;
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function sendError(res: ServerResponse, err: unknown, fallback = '请求失败'): void {
  const message = err instanceof Error ? err.message : fallback;
  sendJson(res, 400, { error: message });
}

function match(
  url: string,
  pattern: RegExp,
): RegExpMatchArray | null {
  return url.match(pattern);
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  urlPath: string,
): Promise<boolean> {
  const method = (req.method ?? 'GET').toUpperCase();

  try {
    if (method === 'GET' && urlPath === '/api/meta') {
      sendJson(res, 200, await store.getMeta());
      return true;
    }

    if (method === 'GET' && urlPath === '/api/storage') {
      sendJson(res, 200, await store.getStorageStats());
      return true;
    }

    if (method === 'GET' && urlPath === '/api/categories') {
      sendJson(res, 200, await store.listCategories());
      return true;
    }

    if (method === 'POST' && urlPath === '/api/categories') {
      const body = await readJson(req);
      const parentId =
        body.parentId === null || body.parentId === undefined || body.parentId === ''
          ? null
          : String(body.parentId);
      sendJson(
        res,
        201,
        await store.createCategory(String(body.name ?? ''), parentId),
      );
      return true;
    }

    if (method === 'GET' && urlPath === '/api/unread-count') {
      sendJson(res, 200, { count: await store.getUnreadPaperCount() });
      return true;
    }

    {
      const m = match(urlPath, /^\/api\/categories\/([^/]+)$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
          const cat = await store.getCategory(id);
          if (!cat) {
            sendJson(res, 404, { error: '分类不存在' });
            return true;
          }
          sendJson(res, 200, cat);
          return true;
        }
        if (method === 'PATCH') {
          const body = await readJson(req);
          sendJson(res, 200, await store.renameCategory(id, String(body.name ?? '')));
          return true;
        }
        if (method === 'DELETE') {
          await store.deleteCategoryOnly(id);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }
    }

    if (method === 'GET' && urlPath === '/api/category-counts') {
      sendJson(res, 200, await store.getCategoryPaperCounts());
      return true;
    }

    if (method === 'GET' && urlPath === '/api/papers/search') {
      const u = new URL(req.url ?? '', 'http://localhost');
      sendJson(
        res,
        200,
        await store.searchPapers(
          u.searchParams.get('q') ?? '',
          parseSearchScope(u.searchParams.get('scope')),
        ),
      );
      return true;
    }

    if (method === 'GET' && urlPath.startsWith('/api/papers')) {
      const u = new URL(req.url ?? '', 'http://localhost');
      if (u.pathname === '/api/papers') {
        const categoryId = u.searchParams.get('categoryId');
        if (!categoryId) {
          sendJson(res, 200, await store.listPapers());
          return true;
        }
        const query = u.searchParams.get('query') ?? undefined;
        const sort = (u.searchParams.get('sort') as 'updatedAt' | 'title' | null) ?? 'updatedAt';
        sendJson(
          res,
          200,
          await store.listPapersByCategory(categoryId, { query, sort }),
        );
        return true;
      }
    }

    if (method === 'POST' && urlPath === '/api/papers') {
      const body = await readJson(req);
      sendJson(
        res,
        201,
        await store.createPaper({
          categoryId: String(body.categoryId ?? ''),
          title: String(body.title ?? ''),
          oneLiner: body.oneLiner != null ? String(body.oneLiner) : undefined,
          abstract: body.abstract != null ? String(body.abstract) : undefined,
          notes: body.notes != null ? String(body.notes) : undefined,
          question: body.question != null ? String(body.question) : undefined,
          answer: body.answer != null ? String(body.answer) : undefined,
          attachmentId:
            body.attachmentId === null
              ? null
              : body.attachmentId != null
                ? String(body.attachmentId)
                : undefined,
        }),
      );
      return true;
    }

    {
      const m = match(urlPath, /^\/api\/papers\/([^/]+)$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
          const paper = await store.getPaper(id);
          if (!paper) {
            sendJson(res, 404, { error: '论文不存在' });
            return true;
          }
          sendJson(res, 200, paper);
          return true;
        }
        if (method === 'PATCH') {
          const body = await readJson(req);
          sendJson(
            res,
            200,
            await store.updatePaper(id, {
              title: body.title != null ? String(body.title) : undefined,
              oneLiner: body.oneLiner != null ? String(body.oneLiner) : undefined,
              abstract: body.abstract != null ? String(body.abstract) : undefined,
              notes: body.notes != null ? String(body.notes) : undefined,
              question: body.question != null ? String(body.question) : undefined,
              answer: body.answer != null ? String(body.answer) : undefined,
              categoryId: body.categoryId != null ? String(body.categoryId) : undefined,
              expectedCategoryId: body.expectedCategoryId != null ? String(body.expectedCategoryId) : undefined,
              attachmentId:
                body.attachmentId === null
                  ? null
                  : body.attachmentId != null
                    ? String(body.attachmentId)
                    : undefined,
              highlights: Array.isArray(body.highlights)
                ? (body.highlights as PdfHighlight[])
                : undefined,
            }),
          );
          return true;
        }
        if (method === 'DELETE') {
          await store.deletePaper(id);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }
    }

    if (method === 'POST' && urlPath === '/api/papers/move') {
      const body = await readJson(req);
      const paperIds = Array.isArray(body.paperIds)
        ? body.paperIds.map((x) => String(x))
        : [];
      await store.movePapersToCategory(paperIds, String(body.targetCategoryId ?? ''));
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (method === 'POST' && urlPath === '/api/papers/delete-by-category') {
      const body = await readJson(req);
      await store.deletePapersByCategory(String(body.categoryId ?? ''));
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (method === 'POST' && urlPath === '/api/attachments') {
      const body = await readBody(req);
      const fileName = decodeURIComponent(String(req.headers['x-file-name'] ?? 'upload.pdf'));
      const mimeType = String(req.headers['content-type'] ?? 'application/pdf');
      const meta = await store.saveAttachment({ fileName, mimeType, data: body });
      sendJson(res, 201, meta);
      return true;
    }

    {
      const m = match(urlPath, /^\/api\/attachments\/([^/]+)$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        if (method === 'GET') {
          const att = await store.getAttachment(id);
          if (!att) {
            sendJson(res, 404, { error: '附件不存在' });
            return true;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', att.mimeType || 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `inline; filename*=UTF-8''${encodeURIComponent(att.fileName)}`,
          );
          res.setHeader('X-File-Name', encodeURIComponent(att.fileName));
          res.setHeader('X-File-Size', String(att.fileSize));
          res.setHeader('X-Uploaded-At', String(att.uploadedAt));
          res.setHeader('X-Attachment-Version', String(att.version));
          res.end(att.data);
          return true;
        }
        if (method === 'DELETE') {
          await store.deleteAttachment(id);
          sendJson(res, 200, { ok: true });
          return true;
        }
      }
    }

    if (method === 'GET' && urlPath === '/api/attachments') {
      sendJson(res, 200, await store.listAttachmentMetas());
      return true;
    }

    if (method === 'POST' && urlPath === '/api/import') {
      const body = await readJson(req);
      const strategy = body.strategy === 'keep' ? 'keep' : 'overwrite';
      const categories = Array.isArray(body.categories) ? body.categories : [];
      const papers = Array.isArray(body.papers) ? body.papers : [];
      const attachmentsRaw = Array.isArray(body.attachments) ? body.attachments : [];
      const attachments = attachmentsRaw.map((item) => {
        const a = item as Record<string, unknown>;
        const base64 = String(a.dataBase64 ?? '');
        return {
          id: String(a.id),
          fileName: String(a.fileName ?? 'file.pdf'),
          mimeType: String(a.mimeType ?? 'application/pdf'),
          fileSize: Number(a.fileSize ?? 0),
          uploadedAt: Number(a.uploadedAt ?? Date.now()),
          version: Number(a.version ?? 1),
          data: Buffer.from(base64, 'base64'),
        };
      });
      await store.replaceAllData({
        categories: categories as store.Category[],
        papers: papers as store.Paper[],
        attachments,
        strategy,
      });
      sendJson(res, 200, { ok: true });
      return true;
    }

    return false;
  } catch (err) {
    sendError(res, err);
    return true;
  }
}

export function localDataPlugin(): Plugin {
  const middleware: Connect.NextHandleFunction = async (req, res, next) => {
    const rawUrl = req.url ?? '';
    const urlPath = rawUrl.split('?')[0] ?? '';
    if (!urlPath.startsWith('/api/')) {
      next();
      return;
    }
    const handled = await handleApi(req, res, urlPath);
    if (!handled) next();
  };

  return {
    name: 'local-data-api',
    async configureServer(server) {
      await store.ensureDataStore();
      server.middlewares.use(middleware);
      server.config.logger.info(
        `[local-data] 数据目录: ${store.DATA_DIR_LABEL}`,
      );
    },
    async configurePreviewServer(server) {
      await store.ensureDataStore();
      server.middlewares.use(middleware);
    },
  };
}
