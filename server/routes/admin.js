'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');

const config = require('../config');
const db = require('../db');
const errors = require('../errors');
const response = require('../response');
const auth = require('../auth');
const markdown = require('../markdown');
const slug = require('../slug');
const upload = require('../upload');
const logger = require('../logger');
const mailConstants = require('../services/mailConstants');
const musicConstants = require('../services/musicConstants');
const aiConstants = require('../services/aiConstants');
const memosConstants = require('../services/memosConstants');

const metaService = require('../services/metaService');
const articleService = require('../services/articleService');
const noteService = require('../services/noteService');
const commentService = require('../services/commentService');
const linkService = require('../services/linkService');
const gameService = require('../services/gameService');
const bookService = require('../services/bookService');
const translationService = require('../services/translationService');
const footprintService = require('../services/footprintService');
const albumService = require('../services/albumService');
const mailService = require('../services/mailService');
const memosService = require('../services/memosService');









const router = express.Router();

router.use(auth.requireAuth);
router.use('/movies', require('./movies').admin);

// 音乐后台路由：挂在 requireAuth 之后，继承统一 40100 鉴权。
router.use('/music', require('./admin-music'));



router.get('/stats', async (req, res, next) => {
  try {
    const [articleRows, draftRows, noteRows, commentRows, pendingRows, linkPendingRows, viewRows] = await Promise.all([
      db.query('SELECT COUNT(*) AS total FROM article'),
      db.query("SELECT COUNT(*) AS total FROM article WHERE status = 'draft'"),
      db.query('SELECT COUNT(*) AS total FROM note'),
      db.query('SELECT COUNT(*) AS total FROM comment'),
      db.query("SELECT COUNT(*) AS total FROM comment WHERE status = 'pending'"),
      db.query("SELECT COUNT(*) AS total FROM link WHERE status = 'pending'"),
      db.query('SELECT COALESCE(SUM(view_count), 0) AS total FROM article')
    ]);

    const recent = await articleService.adminList({ page: 1, pageSize: 5 });

    response.sendOk(res, {
      articles: Number(articleRows[0][0].total) || 0,
      drafts: Number(draftRows[0][0].total) || 0,
      notes: Number(noteRows[0][0].total) || 0,
      comments: Number(commentRows[0][0].total) || 0,
      pendingComments: Number(pendingRows[0][0].total) || 0,
      pendingLinks: Number(linkPendingRows[0][0].total) || 0,
      views: Number(viewRows[0][0].total) || 0,
      recent: recent.list,
      user: req.user
    });
  } catch (err) {
    next(err);
  }
});






router.post('/preview', (req, res, next) => {
  try {
    const contentMd = String((req.body || {}).contentMd || '');
    if (contentMd.length > 1000000) throw errors.badRequest('正文超过 1MB 上限');
    const rendered = markdown.render(contentMd);
    const meta = metaService.compute(contentMd);
    response.sendOk(res, {
      contentHtml: rendered.contentHtml,
      toc: rendered.tocJson,
      wordCount: meta.wordCount,
      readingMinutes: meta.readingMinutes
    });
  } catch (err) {
    next(err);
  }
});



router.get('/articles', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.adminList(req.query));
  } catch (err) {
    next(err);
  }
});

router.get('/articles/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.adminGet(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.post('/articles', async (req, res, next) => {
  try {
    const result = await articleService.create(req.body || {});
    response.sendOk(res, result, 201);
  } catch (err) {
    next(err);
  }
});

router.put('/articles/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/articles/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await articleService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});



router.get('/notes', async (req, res, next) => {
  try {
    response.sendOk(res, await noteService.adminList(req.query));
  } catch (err) {
    next(err);
  }
});

router.post('/notes', async (req, res, next) => {
  try {
    response.sendOk(res, await noteService.create(req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.put('/notes/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await noteService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/notes/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await noteService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});

// 挂在已有 requireAuth 之下（与 /notes 同组），拒绝匿名调用。
// 同步是普通管理员 POST、天然幂等：upsert 重复点击结果一致。
router.post('/memos/sync', async (req, res, next) => {
  try {
    response.sendOk(res, await memosService.sync());
  } catch (err) {
    next(err);
  }
});



router.get('/comments', async (req, res, next) => {
  try {
    response.sendOk(res, await commentService.adminList(req.query));
  } catch (err) {
    next(err);
  }
});

router.put('/comments/:id', async (req, res, next) => {
  try {
    const status = String((req.body || {}).status || '');
    response.sendOk(res, await commentService.moderate(req.params.id, status));
  } catch (err) {
    next(err);
  }
});

router.delete('/comments/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await commentService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});



const TAXONOMY = Object.freeze({
  categories: { table: 'category', label: '分类' },
  tags: { table: 'tag', label: '标签' }
});


async function uniqueTaxonomySlug(table, base, excludeId) {
  let candidate = base;
  for (let n = 1; n <= 999; n += 1) {
    const [rows] = await db.query(`SELECT id FROM ${table} WHERE slug = ? LIMIT 1`, [candidate]);
    if (!rows.length) return candidate;
    if (excludeId && Number(rows[0].id) === Number(excludeId)) return candidate;
    candidate = `${base}-${n + 1}`;
  }
  throw errors.conflict('同名条目过多，请换一个名称');
}

function taxonomyRouter(kind) {
  const meta = TAXONOMY[kind];
  const table = meta.table;
  const sub = express.Router();

  sub.get('/', async (req, res, next) => {
    try {
      
      const sql = kind === 'categories'
        ? 'SELECT c.id, c.name, c.slug, c.description, c.sort_order, COUNT(a.id) AS count '
          + 'FROM category c LEFT JOIN article a ON a.category_id = c.id AND a.status = \'published\' '
          + 'GROUP BY c.id ORDER BY c.sort_order ASC, c.id ASC'
        : 'SELECT t.id, t.name, t.slug, COUNT(a.id) AS count '
          + 'FROM tag t LEFT JOIN article_tag at ON at.tag_id = t.id '
          + 'LEFT JOIN article a ON a.id = at.article_id AND a.status = \'published\' '
          + 'GROUP BY t.id ORDER BY count DESC, t.id ASC';
      const [rows] = await db.query(sql);
      response.sendOk(res, {
        list: rows.map((row) => ({
          id: Number(row.id),
          name: row.name,
          slug: row.slug,
          description: row.description || '',
          sortOrder: Number(row.sort_order) || 0,
          count: Number(row.count) || 0
        }))
      });
    } catch (err) {
      next(err);
    }
  });

  sub.post('/', async (req, res, next) => {
    try {
      const body = req.body || {};
      const name = String(body.name || '').trim().slice(0, 64);
      if (!name) throw errors.badRequest(`请填写${meta.label}名称`);
      const base = slug.normalizeSlug(body.slug) || slug.normalizeSlug(name)
        || `${kind}-${Date.now()}`;
      const finalSlug = await uniqueTaxonomySlug(table, base, 0);

      if (kind === 'categories') {
        const [result] = await db.query(
          'INSERT INTO category (name, slug, description, sort_order) VALUES (?, ?, ?, ?)',
          [name, finalSlug, String(body.description || '').slice(0, 255), Number(body.sortOrder) || 0]
        );
        response.sendOk(res, { id: Number(result.insertId), name, slug: finalSlug }, 201);
        return;
      }
      const [result] = await db.query(
        'INSERT INTO tag (name, slug) VALUES (?, ?)',
        [name, finalSlug]
      );
      response.sendOk(res, { id: Number(result.insertId), name, slug: finalSlug }, 201);
    } catch (err) {
      next(err);
    }
  });

  sub.put('/:id', async (req, res, next) => {
    try {
      const id = Number(req.params.id) || 0;
      if (!id) throw errors.badRequest('id 不合法');
      const body = req.body || {};
      const name = String(body.name || '').trim().slice(0, 64);
      if (!name) throw errors.badRequest(`请填写${meta.label}名称`);
      const base = slug.normalizeSlug(body.slug) || slug.normalizeSlug(name);
      const finalSlug = await uniqueTaxonomySlug(table, base, id);

      const [result] = kind === 'categories'
        ? await db.query(
          'UPDATE category SET name = ?, slug = ?, description = ?, sort_order = ? WHERE id = ?',
          [name, finalSlug, String(body.description || '').slice(0, 255), Number(body.sortOrder) || 0, id]
        )
        : await db.query('UPDATE tag SET name = ?, slug = ? WHERE id = ?', [name, finalSlug, id]);

      if (!result.affectedRows) throw errors.notFound(`${meta.label}不存在`);
      response.sendOk(res, { id, name, slug: finalSlug });
    } catch (err) {
      next(err);
    }
  });

  sub.delete('/:id', async (req, res, next) => {
    try {
      const id = Number(req.params.id) || 0;
      if (!id) throw errors.badRequest('id 不合法');
      if (kind === 'categories') {
        
        await db.query('UPDATE article SET category_id = NULL WHERE category_id = ?', [id]);
      }
      const [result] = await db.query(`DELETE FROM ${table} WHERE id = ?`, [id]);
      if (!result.affectedRows) throw errors.notFound(`${meta.label}不存在`);
      response.sendOk(res, { id });
    } catch (err) {
      next(err);
    }
  });

  return sub;
}

router.use('/categories', taxonomyRouter('categories'));
router.use('/tags', taxonomyRouter('tags'));



function normalizeLinkUrl(value) {
  return linkService.httpUrl(value, '友链地址');
}

router.get('/links', async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name, url, description, logo_text, logo_url, rss_url, max_posts, sort_order, relation, status '
      + "FROM link ORDER BY (status = 'pending') DESC, sort_order ASC, id ASC"
    );
    response.sendOk(res, { list: rows.map(linkService.toAdminDto) });
  } catch (err) {
    next(err);
  }
});

router.post('/links', async (req, res, next) => {
  try {
    const body = req.body || {};
    const name = linkService.text(body.name, 64, '友链名称', 1);
    const [result] = await db.query(
      'INSERT INTO link (name, url, description, logo_text, logo_url, rss_url, max_posts, sort_order, relation, status) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        name,
        normalizeLinkUrl(body.url),
        String(body.description || '').slice(0, 255),
        String(body.logoText || '').slice(0, 8),
        String(body.logoUrl || '').slice(0, 500),
        String(body.rssUrl || '').slice(0, 500),
        linkService.maxPosts(body.maxPosts),
        Number(body.sortOrder) || 0,
        linkService.normalizeRelation(body.relation),
        linkService.normalizeStatus(body.status || 'active')
      ]
    );
    response.sendOk(res, { id: Number(result.insertId), name }, 201);
  } catch (err) {
    next(err);
  }
});

router.put('/links/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id) || 0;
    if (!id) throw errors.badRequest('id 不合法');
    const body = req.body || {};
    const name = linkService.text(body.name, 64, '友链名称', 1);
    const [result] = await db.query(
      'UPDATE link SET name = ?, url = ?, description = ?, logo_text = ?, logo_url = ?, '
      + 'rss_url = ?, max_posts = ?, sort_order = ?, relation = COALESCE(?, relation), status = ? WHERE id = ?',
      [
        name,
        normalizeLinkUrl(body.url),
        String(body.description || '').slice(0, 255),
        String(body.logoText || '').slice(0, 8),
        String(body.logoUrl || '').slice(0, 500),
        String(body.rssUrl || '').slice(0, 500),
        linkService.maxPosts(body.maxPosts),
        Number(body.sortOrder) || 0,
        body.relation === undefined ? null : linkService.normalizeRelation(body.relation),
        linkService.normalizeStatus(body.status || 'active'),
        id
      ]
    );
    if (!result.affectedRows) throw errors.notFound('友链不存在');
    response.sendOk(res, { id, name });
  } catch (err) {
    next(err);
  }
});


router.post('/links/:id/status', async (req, res, next) => {
  try {
    const id = Number(req.params.id) || 0;
    if (!id) throw errors.badRequest('id 不合法');
    const status = String((req.body || {}).status || '');
    if (status !== 'active' && status !== 'hidden' && status !== 'rejected') {
      throw errors.badRequest('审核状态只能是显示、隐藏或拒绝');
    }
    const [result] = await db.query('UPDATE link SET status = ? WHERE id = ?', [status, id]);
    if (!result.affectedRows) throw errors.notFound('友链不存在');
    response.sendOk(res, { id, status });
  } catch (err) {
    next(err);
  }
});

router.delete('/links/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id) || 0;
    if (!id) throw errors.badRequest('id 不合法');
    const [result] = await db.query('DELETE FROM link WHERE id = ?', [id]);
    if (!result.affectedRows) throw errors.notFound('友链不存在');
    response.sendOk(res, { id });
  } catch (err) {
    next(err);
  }
});




router.get('/games', async (req, res, next) => {
  try {
    response.sendOk(res, { list: await gameService.list(true) });
  } catch (err) {
    next(err);
  }
});

router.post('/games', async (req, res, next) => {
  try {
    response.sendOk(res, await gameService.create(req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.put('/games/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await gameService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/games/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await gameService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.get('/footprints', async (req, res, next) => {
  try {
    response.sendOk(res, await footprintService.adminList());
  } catch (err) {
    next(err);
  }
});

router.get('/footprints/:id', async (req, res, next) => {
  try {
    response.sendOk(res, { item: await footprintService.getById(req.params.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/footprints', async (req, res, next) => {
  try {
    response.sendOk(res, await footprintService.create(req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.put('/footprints/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await footprintService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/footprints/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await footprintService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.get('/albums', async (req, res, next) => {
  try {
    response.sendOk(res, await albumService.adminList());
  } catch (err) {
    next(err);
  }
});

router.post('/albums', async (req, res, next) => {
  try {
    response.sendOk(res, await albumService.create(req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.put('/albums/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await albumService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/albums/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await albumService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.post('/albums/:id/items', async (req, res, next) => {
  try {
    response.sendOk(res, await albumService.addItem(req.params.id, req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.delete('/albums/:id/items/:itemId', async (req, res, next) => {
  try {
    response.sendOk(res, await albumService.removeItem(req.params.id, req.params.itemId));
  } catch (err) {
    next(err);
  }
});

router.get('/books', async (req, res, next) => {
  try {
    response.sendOk(res, await bookService.adminList());
  } catch (err) {
    next(err);
  }
});

router.get('/books/:id', async (req, res, next) => {
  try {
    response.sendOk(res, { item: await bookService.getById(req.params.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/books', async (req, res, next) => {
  try {
    response.sendOk(res, await bookService.create(req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.put('/books/:id/favorite', async (req, res, next) => {
  try {
    const id = Number(req.params.id) || 0;
    if (!Number.isInteger(id) || id <= 0) throw errors.badRequest('id 不合法');
    const favorite = (req.body || {}).favorite;
    if (typeof favorite !== 'boolean') throw errors.badRequest('favorite 需为 true 或 false');
    const result = await db.withTransaction(async (conn) => {
      const [rows] = await conn.query('SELECT id, finish_date FROM book WHERE id = ?', [id]);
      if (!rows.length) throw errors.notFound('书籍记录不存在');
      const raw = String(rows[0].finish_date || '');
      const matched = /^(\d{4})-\d{2}-\d{2}$/.exec(raw);
      if (!matched) throw errors.badRequest('书籍结束阅读时间不合法');
      const year = Number(matched[1]);
      if (favorite) {
        await conn.query('UPDATE book SET is_favorite = 0 WHERE YEAR(finish_date) = ?', [year]);
        await conn.query('UPDATE book SET is_favorite = 1 WHERE id = ?', [id]);
      } else {
        await conn.query('UPDATE book SET is_favorite = 0 WHERE id = ?', [id]);
      }
      return { id, favorite, year };
    });
    response.sendOk(res, result);
  } catch (err) {
    next(err);
  }
});

router.put('/books/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await bookService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/books/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await bookService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.get('/translations', async (req, res, next) => {
  try {
    response.sendOk(res, await translationService.adminList());
  } catch (err) {
    next(err);
  }
});

router.get('/translations/:id', async (req, res, next) => {
  try {
    response.sendOk(res, { item: await translationService.getById(req.params.id) });
  } catch (err) {
    next(err);
  }
});

router.post('/translations', async (req, res, next) => {
  try {
    response.sendOk(res, await translationService.create(req.body || {}), 201);
  } catch (err) {
    next(err);
  }
});

router.put('/translations/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await translationService.update(req.params.id, req.body || {}));
  } catch (err) {
    next(err);
  }
});

router.delete('/translations/:id', async (req, res, next) => {
  try {
    response.sendOk(res, await translationService.remove(req.params.id));
  } catch (err) {
    next(err);
  }
});

function isTmdbCredential(key) {
  return /tmdb.*(?:token|key)/i.test(key);
}

function encodeConfigValue(input) {
  if (input === null || input === undefined) return { value: '', type: 'string' };
  if (Array.isArray(input) || typeof input === 'object') {
    return { value: JSON.stringify(input), type: 'json' };
  }
  if (typeof input === 'boolean') return { value: input ? '1' : '0', type: 'boolean' };
  if (typeof input === 'number') return { value: String(input), type: 'number' };
  return { value: String(input), type: 'string' };
}

router.get('/config', async (req, res, next) => {
  try {
    const [rows] = await db.query('SELECT cfg_key, value, type, updated_at FROM config ORDER BY cfg_key ASC');
    const list = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];

      // 音乐私密键完全不返回（Cookie 明文绝不下发前端）。
      if (isTmdbCredential(row.cfg_key) || musicConstants.isSecretKey(row.cfg_key)) continue;
      if (mailConstants.isStateKey(row.cfg_key)) continue;
      // 为什么不返回摘要缓存：它是服务端内部数据，返回完整摘要会让配置接口随文章数增长而膨胀。
      if (aiConstants.isCacheKey(row.cfg_key)) continue;
      const item = {
        key: row.cfg_key,
        value: row.value,
        type: row.type,
        updatedAt: db.toIso(row.updated_at)
      };
      
      if (row.cfg_key === mailConstants.CONFIG_KEYS.SMTP_PASS) {
        item.value = mailConstants.SMTP_PASS_MASK;
        item.masked = true;
        item.configured = Boolean(row.value);
      }
      // 为什么单独处理 AI Key：它属于服务端凭据，只回显掩码和「是否已配置」，明文绝不下发前端。
      if (aiConstants.isApiKeyKey(row.cfg_key)) {
        item.value = aiConstants.MASK;
        item.masked = true;
        item.configured = Boolean(row.value);
      }
      // memos 令牌与 AI Key 同理：只回显掩码 + 是否已配置，明文绝不下发前端。
      // memos_url 不在敏感键之列，保持明文回显，方便管理员核对站点地址。
      if (memosConstants.isMemosSensitiveKey(row.cfg_key)) {
        item.value = memosConstants.MEMOS_TOKEN_MASK;
        item.masked = true;
        item.configured = Boolean(row.value);
      }
      list.push(item);
    }
    response.sendOk(res, { list });
  } catch (err) {
    next(err);
  }
});

router.put('/config', async (req, res, next) => {
  try {
    const items = (req.body || {}).items;
    if (!items || typeof items !== 'object' || Array.isArray(items)) {
      throw errors.badRequest('请提交 { items: { 配置键: 值 } }');
    }
    const keys = Object.keys(items);
    if (!keys.length) throw errors.badRequest('没有需要保存的配置项');
    if (keys.length > 200) throw errors.badRequest('单次最多保存 200 个配置项');

    const saved = [];
    const skipped = [];
    let commentModerationOff = false;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (!/^[A-Za-z0-9_]{1,64}$/.test(key)) throw errors.badRequest(`配置键不合法: ${key}`);
      // 音乐私密键拒绝写入（返回 skipped，不落库）。
      if (isTmdbCredential(key) || musicConstants.isSecretKey(key)) {
        skipped.push(key);
        continue;
      }
      if (mailConstants.isStateKey(key)) {
        skipped.push(key);
        continue;
      }
      
      if (key === mailConstants.CONFIG_KEYS.SMTP_PASS) {
        const raw = String(items[key] === null || items[key] === undefined ? '' : items[key]);
        if (raw === mailConstants.SMTP_PASS_MASK || raw.trim() === '') {
          skipped.push(key);
          continue;
        }
      }
      // 为什么掩码和空串都跳过：后台表单回显的是 ******，直接保存会把真实 Key 覆盖成占位符。
      if (aiConstants.isApiKeyKey(key)) {
        const raw = String(items[key] === null || items[key] === undefined ? '' : items[key]);
        if (raw === aiConstants.MASK || raw.trim() === '') {
          skipped.push(key);
          continue;
        }
      }
      // memos 令牌同理：掩码或空串都跳过保存，保留库中真实令牌。
      if (memosConstants.isMemosSensitiveKey(key)) {
        const raw = String(items[key] === null || items[key] === undefined ? '' : items[key]);
        if (raw === memosConstants.MEMOS_TOKEN_MASK || raw.trim() === '') {
          skipped.push(key);
          continue;
        }
      }
      const encoded = encodeConfigValue(items[key]);
      if (key === 'comment_moderation_enabled' && encoded.value === '0') {
        commentModerationOff = true;
      }
      
      
      const [rows] = await db.query('SELECT id FROM config WHERE cfg_key = ? LIMIT 1', [key]);
      if (rows.length) {
        await db.query('UPDATE config SET value = ?, type = ? WHERE cfg_key = ?', [encoded.value, encoded.type, key]);
      } else {
        await db.query('INSERT INTO config (cfg_key, value, type) VALUES (?, ?, ?)', [key, encoded.value, encoded.type]);
      }
      saved.push(key);
    }
    const payload = { saved, skipped };
    if (commentModerationOff) {
      const syncResult = await commentService.approveAllPending();
      payload.autoApproved = Number(syncResult.approved) || 0;
    }
    response.sendOk(res, payload);
  } catch (err) {
    next(err);
  }
});






router.post('/mail/test', async (req, res, next) => {
  try {
    const body = req.body || {};
    const to = String(body.to === null || body.to === undefined ? '' : body.to).trim();
    const sent = await mailService.sendTest(to);
    response.sendOk(res, {
      ok: Boolean(sent),
      to: to || null,
      error: sent ? undefined : '邮件发送失败，请检查 SMTP 配置并查看服务端日志'
    });
  } catch (err) {
    
    logger.warn('测试邮件端点异常', err);
    response.sendOk(res, {
      ok: false,
      to: null,
      error: String(err && err.message || err || '测试邮件失败')
    });
  }
});



router.post('/upload/image', upload.imageUpload.single('file'), (req, res, next) => {
  try {
    if (!req.file) throw errors.badRequest('没有收到文件');
    const saved = upload.saveUploadedFile(req.file, String((req.body || {}).dir || 'images'));
    logger.info(`后台图片上传 ${saved.url} (${saved.bytes} bytes)`);
    response.sendOk(res, saved, 201);
  } catch (err) {
    next(err);
  }
});




function listMedia(dir, baseUrl) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = listMedia(full, `${baseUrl}/${entry.name}`);
      for (let i = 0; i < nested.length; i += 1) out.push(nested[i]);
      continue;
    }
    if (!/\.(?:jpg|jpeg|png|webp|gif)$/i.test(entry.name)) continue;
    let stat = null;
    try {
      stat = fs.statSync(full);
    } catch (err) {
      continue;
    }
    out.push({
      name: entry.name,
      url: `${baseUrl}/${entry.name}`,
      bytes: stat.size,
      updatedAt: stat.mtime.toISOString().replace(/\.\d{3}Z$/, 'Z')
    });
  }
  return out;
}

router.get('/media', (req, res, next) => {
  try {
    const items = listMedia(config.upload.dir, '/uploads')
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
      .slice(0, 200);
    response.sendOk(res, { list: items, total: items.length, dir: config.upload.dir });
  } catch (err) {
    next(err);
  }
});




const BACKUP_TABLES = ['article', 'category', 'tag', 'article_tag', 'note', 'comment', 'link', 'config', 'footprint', 'album', 'album_item', 'book', 'story_book', 'translation_book'];

router.get('/backup', async (req, res, next) => {
  try {
    const tables = {};
    const counts = {};
    for (let i = 0; i < BACKUP_TABLES.length; i += 1) {
      const name = BACKUP_TABLES[i];
      const [rows] = await db.query(`SELECT * FROM ${name}`);
      if (name === 'config') {
        // 备份脱敏：Cookie、AI Key 与 memos 令牌替换为占位符，保留其它配置行。
        // 为什么连备份也要脱敏：备份文件常被下载到本地或发给他人排查，令牌一旦导出等于泄露。
        for (let i = 0; i < rows.length; i += 1) {
          if (rows[i] && (isTmdbCredential(rows[i].cfg_key)
            || rows[i].cfg_key === musicConstants.CONFIG_KEYS.SESSION_COOKIE
            || aiConstants.isApiKeyKey(rows[i].cfg_key)
            || memosConstants.isMemosSensitiveKey(rows[i].cfg_key))) {
            rows[i].value = '[REDACTED]';
          }
        }
      }
      tables[name] = rows;
      counts[name] = rows.length;
    }
    response.sendOk(res, {
      generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      
      excluded: ['admin_user'],
      counts,
      tables
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
