import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  PORT,
  HOST,
  PUBLIC_DIR,
  DIST_DIR,
  UPLOAD_DIR,
  MAX_UPLOAD_BYTES,
  ALLOWED_FILE_TYPES,
  INLINE_IMAGE_EXTS,
  INLINE_VIDEO_EXTS,
  INLINE_AUDIO_EXTS,
  ADMIN_KEY,
  CORS_ALLOWED_ORIGINS,
  ROLES,
  STATUSES,
  MEMBER_STATES,
  PRIORITIES,
  isValidRole,
  isValidPriority,
  isValidMemberState
} from './config.js';
import {
  verifySecret,
  verifyAdminKey,
  hashPassword,
  verifyPassword,
  createToken,
  verifyToken,
  createAdminToken,
  verifyAdminToken
} from './auth.js';
import {
  initDb,
  getRoomById,
  lookupPublicRoom,
  getAdminRoomById,
  listAdminRooms,
  createRoom,
  rotateRoomAdminKey,
  verifyRoomAdminKey,
  updateRoom,
  deleteRoom,
  exportRoomData,
  adminUpdateMember,
  adminResetMemberPassword,
  adminDeleteMember,
  listMembers,
  getMemberById,
  getMemberAuthByName,
  getMemberMailSettings,
  updateMemberMailSettings,
  getMembersMailTargets,
  parseMentionedMemberIds,
  setMemberPasswordHash,
  findOrCreateMember,
  updateMemberProfile,
  listCards,
  getCardAccessInfo,
  getAttachmentOwnerInfo,
  getAttachmentByStoredName,
  getCardDetail,
  createCard,
  updateCard,
  acceptCard,
  deliverCard,
  reviewCard,
  handoffCard,
  deleteCard,
  addComment,
  addAttachment,
  deleteAttachment,
  listActivities,
  getNotificationSummary,
  markNotificationsRead,
  canAccessChatChannel,
  listChatMessages,
  addChatMessage,
  markChatRead,
  getChatUnreadSummary
} from './db.js';
import { createOfflineNotifier, getMailServiceStatus } from './mailer.js';

initDb();

// Active SSE clients: Map<clientId, { res, user: { id, room_id, role, name } }>
const sseClients = new Map();
const lastDisconnectedAt = new Map();
const testMailCooldown = new Map();

function isMemberOnline(memberId) {
  for (const { user } of sseClients.values()) {
    if (user.id === memberId) return true;
  }
  return false;
}

const offlineNotifier = createOfflineNotifier({
  isMemberOnline,
  getLastDisconnectedAt: (memberId) => lastDisconnectedAt.get(memberId) || 0,
  getRoomById,
  getTargets: getMembersMailTargets
});

function checkTestMailRate(memberId) {
  const now = Date.now();
  const list = (testMailCooldown.get(memberId) || []).filter((ts) => now - ts < 60_000);
  if (list.length >= 2) return false;
  list.push(now);
  testMailCooldown.set(memberId, list);
  return true;
}

// Lightweight in-memory sliding-window rate limiter
const rateLimitBuckets = new Map();
const MAX_ROOMS_PER_IP_HOUR = Math.max(1, Number(process.env.MAX_ROOMS_PER_IP_HOUR || 15));

function getClientIp(req) {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(bucket, req, maxCount, windowMs) {
  const now = Date.now();
  const key = `${bucket}:${getClientIp(req)}`;
  let list = rateLimitBuckets.get(key);
  if (!list) {
    list = [];
    rateLimitBuckets.set(key, list);
  }
  const cutoff = now - windowMs;
  while (list.length && list[0] <= cutoff) {
    list.shift();
  }
  if (list.length >= maxCount) {
    return false;
  }
  list.push(now);
  if (rateLimitBuckets.size > 4000) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (!v.length || v[v.length - 1] <= cutoff) {
        rateLimitBuckets.delete(k);
      }
    }
  }
  return true;
}

function canManageRoom(session, roomId) {
  return Boolean(session && (session.scope === 'super' || session.room_id === roomId));
}

function getScopedAdminRooms(session) {
  const online = getOnlineMembers();
  if (session.scope === 'super') {
    return listAdminRooms(online);
  }
  const single = getAdminRoomById(session.room_id, online);
  return single ? [single] : [];
}

function getOnlineMembers(roomId = null) {
  const map = {};
  for (const { user } of sseClients.values()) {
    if (roomId && user.room_id !== roomId) continue;
    map[user.id] = (map[user.id] || 0) + 1;
  }
  return map;
}

function broadcastToRoom(roomId, event, payload) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const [id, client] of sseClients.entries()) {
    if (client.user.room_id !== roomId) continue;
    try {
      client.res.write(data);
    } catch {
      sseClients.delete(id);
    }
  }
}

function broadcastToRoomMembers(roomId, memberIds, event, payload) {
  const allowed = new Set(memberIds);
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const [id, client] of sseClients.entries()) {
    if (client.user.room_id !== roomId || !allowed.has(client.user.id)) continue;
    try {
      client.res.write(data);
    } catch {
      sseClients.delete(id);
    }
  }
}

function broadcastPresence(roomId) {
  broadcastToRoom(roomId, 'presence', { onlineMembers: getOnlineMembers(roomId) });
}

function disconnectRoomClients(roomId) {
  for (const [id, client] of sseClients.entries()) {
    if (client.user.room_id !== roomId) continue;
    try { client.res.end(); } catch {}
    sseClients.delete(id);
  }
}

function disconnectMemberClients(memberId) {
  for (const [id, client] of sseClients.entries()) {
    if (client.user.id !== memberId) continue;
    try { client.res.end(); } catch {}
    sseClients.delete(id);
  }
}

setInterval(() => {
  for (const [id, client] of sseClients.entries()) {
    try {
      client.res.write(': ping\n\n');
    } catch {
      sseClients.delete(id);
    }
  }
}, 25000);

function sendJson(res, statusCode, body) {
  const data = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(data);
}

function readBodyBuffer(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('文件或请求体过大'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 512 * 1024);
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw Object.assign(new Error('JSON 格式错误'), { statusCode: 400 });
  }
}

const IMAGE_MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif'
};

function detectImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') {
    return { mime: 'image/gif', ext: '.gif' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg'
};

function streamBodyToFile(req, destPath, maxBytes) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destPath);
    let total = 0;
    let settled = false;
    const headerChunks = [];
    let headerLen = 0;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      out.destroy();
      try { fs.unlinkSync(destPath); } catch {}
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.resume();
        return fail(Object.assign(new Error(`文件过大，单文件上限 ${Math.round(maxBytes / 1024 / 1024)} MB`), { statusCode: 413 }));
      }
      if (headerLen < 16) {
        const take = chunk.subarray(0, 16 - headerLen);
        headerChunks.push(take);
        headerLen += take.length;
      }
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });

    req.on('end', () => {
      if (settled) return;
      out.end();
    });

    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve({ size: total, head: Buffer.concat(headerChunks) });
    });

    req.on('error', fail);
    out.on('error', fail);
  });
}

function streamRangeFile(req, res, fullPath, stat, contentType, cacheControl) {
  const baseHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff'
  };

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = String(rangeHeader).trim().match(/^bytes=(\d*)-(\d*)$/);
    if (!match || (match[1] === '' && match[2] === '') || stat.size === 0) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }

    let start;
    let end;
    if (match[1] === '') {
      const suffixLen = Number(match[2]);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      start = Math.max(0, stat.size - suffixLen);
      end = stat.size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === '' ? stat.size - 1 : Math.min(Number(match[2]), stat.size - 1);
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }

    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1
    });
    const stream = fs.createReadStream(fullPath, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': stat.size
  });
  const stream = fs.createReadStream(fullPath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

function serveUploadedFile(req, res, fullPath, storedName, forceDownload = false) {
  fs.stat(fullPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(storedName).toLowerCase();
    const record = getAttachmentByStoredName(storedName);
    const originalName = record?.filename || storedName;
    const storedExt = record ? path.extname(record.stored_name).toLowerCase() : ext;
    const isInlineImage = INLINE_IMAGE_EXTS.has(ext) && INLINE_IMAGE_EXTS.has(storedExt);
    const isInlineMedia = (INLINE_VIDEO_EXTS.has(ext) && INLINE_VIDEO_EXTS.has(storedExt))
      || (INLINE_AUDIO_EXTS.has(ext) && INLINE_AUDIO_EXTS.has(storedExt));

    if (!forceDownload && isInlineMedia) {
      return streamRangeFile(
        req,
        res,
        fullPath,
        stat,
        ALLOWED_FILE_TYPES[ext] || 'application/octet-stream',
        'public, max-age=31536000, immutable'
      );
    }

    const headers = {
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff'
    };

    if (isInlineImage && !forceDownload) {
      headers['Content-Type'] = ALLOWED_FILE_TYPES[ext] || 'application/octet-stream';
    } else {
      headers['Content-Type'] = 'application/octet-stream';
      const fallbackName = `download${ext || ''}`;
      headers['Content-Disposition'] = `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(originalName)}`;
    }

    res.writeHead(200, headers);
    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });
}

function serveFile(req, res, filePath, cacheControl = 'no-cache') {
  const ext = path.extname(filePath).toLowerCase();
  if (INLINE_VIDEO_EXTS.has(ext) || INLINE_AUDIO_EXTS.has(ext)) {
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      streamRangeFile(req, res, filePath, stat, STATIC_MIME[ext] || 'application/octet-stream', cacheControl);
    });
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(content);
  });
}

function getAuthUser(req, urlObj) {
  const token = req.headers['x-board-token'] || urlObj.searchParams.get('token');
  const parsed = verifyToken(token);
  if (!parsed) return null;
  const member = getMemberById(parsed.id);
  if (!member || member.room_id !== parsed.room_id) return null;
  const room = getRoomById(member.room_id);
  if (!room) return null;
  return { id: member.id, room_id: member.room_id, role: member.role, name: member.name };
}

async function handleAdminApi(req, res, pathname) {
  const method = req.method;

  if (method === 'POST' && pathname === '/api/admin/login') {
    if (!checkRateLimit('admin_login', req, 30, 10 * 60_000)) {
      return sendJson(res, 429, { error: '操作过于频繁，请稍后再试' });
    }
    const body = await readJsonBody(req);
    if (verifyAdminKey(body.admin_key)) {
      return sendJson(res, 200, {
        token: createAdminToken({ scope: 'super' }),
        scope: 'super',
        room_id: null
      });
    }
    const matchedRoom = verifyRoomAdminKey(body.admin_key);
    if (matchedRoom) {
      return sendJson(res, 200, {
        token: createAdminToken({ scope: 'room', room_id: matchedRoom.id }),
        scope: 'room',
        room_id: matchedRoom.id
      });
    }
    return sendJson(res, 401, { error: '管理密钥不正确' });
  }

  const adminToken = req.headers['x-admin-token'];
  const adminSession = verifyAdminToken(adminToken);
  if (!adminSession) {
    return sendJson(res, 401, { error: '需要管理员权限，请先输入管理密钥登录' });
  }

  if (method === 'GET' && pathname === '/api/admin/overview') {
    return sendJson(res, 200, {
      scope: adminSession.scope,
      room_id: adminSession.room_id,
      roles: ROLES,
      rooms: getScopedAdminRooms(adminSession)
    });
  }

  if (method === 'POST' && pathname === '/api/admin/rooms') {
    if (adminSession.scope !== 'super') {
      return sendJson(res, 403, { error: '单房管理模式仅可管理当前房间，请退出后使用「创建新房间」' });
    }
    const body = await readJsonBody(req);
    const created = createRoom({ name: body.name, passcode: body.passcode });
    if (created.error) return sendJson(res, 400, { error: created.error });
    return sendJson(res, 201, {
      room: getAdminRoomById(created.room.id, getOnlineMembers()),
      admin_key: created.admin_key,
      rooms: getScopedAdminRooms(adminSession)
    });
  }

  const roomRotateMatch = pathname.match(/^\/api\/admin\/rooms\/([a-zA-Z0-9_-]+)\/rotate-admin-key$/);
  if (roomRotateMatch && method === 'POST') {
    const roomId = roomRotateMatch[1];
    if (!canManageRoom(adminSession, roomId)) {
      return sendJson(res, 403, { error: '无权操作其他房间' });
    }
    const rotated = rotateRoomAdminKey(roomId);
    if (!rotated) return sendJson(res, 404, { error: '未找到该房间' });
    return sendJson(res, 200, {
      room: getAdminRoomById(roomId, getOnlineMembers()),
      admin_key: rotated.admin_key,
      rooms: getScopedAdminRooms(adminSession)
    });
  }

  const roomExportMatch = pathname.match(/^\/api\/admin\/rooms\/([a-zA-Z0-9_-]+)\/export$/);
  if (roomExportMatch && method === 'GET') {
    const roomId = roomExportMatch[1];
    if (!canManageRoom(adminSession, roomId)) {
      return sendJson(res, 403, { error: '无权导出其他房间的数据' });
    }
    const exported = exportRoomData(roomId);
    if (!exported) return sendJson(res, 404, { error: '未找到该房间' });
    const payload = JSON.stringify(exported, null, 2);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="blackboard-${roomId}.json"`,
      'Cache-Control': 'no-store'
    });
    res.end(payload);
    return;
  }

  const roomMatch = pathname.match(/^\/api\/admin\/rooms\/([a-zA-Z0-9_-]+)$/);
  if (roomMatch) {
    const roomId = roomMatch[1];
    if (!canManageRoom(adminSession, roomId)) {
      return sendJson(res, 403, { error: '无权操作其他房间' });
    }
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const updated = updateRoom(roomId, {
        name: body.name,
        passcode: body.passcode,
        regenerate_passcode: Boolean(body.regenerate_passcode)
      });
      if (!updated) return sendJson(res, 404, { error: '未找到该房间' });
      if (updated.error) return sendJson(res, 400, { error: updated.error });
      broadcastToRoom(roomId, 'board_update', {
        type: 'room_updated',
        room: { id: updated.room.id, name: updated.room.name }
      });
      return sendJson(res, 200, {
        room: getAdminRoomById(roomId, getOnlineMembers()),
        rooms: getScopedAdminRooms(adminSession)
      });
    }
    if (method === 'DELETE') {
      const deleted = deleteRoom(roomId);
      if (!deleted) return sendJson(res, 404, { error: '未找到该房间' });
      disconnectRoomClients(roomId);
      return sendJson(res, 200, {
        deletedId: roomId,
        rooms: getScopedAdminRooms(adminSession)
      });
    }
  }

  const memberMatch = pathname.match(/^\/api\/admin\/members\/([a-zA-Z0-9_-]+)(?:\/(reset-password))?$/);
  if (memberMatch) {
    const memberId = memberMatch[1];
    const subAction = memberMatch[2];
    const existingMember = getMemberById(memberId);
    if (!existingMember) return sendJson(res, 404, { error: '未找到该成员' });
    if (!canManageRoom(adminSession, existingMember.room_id)) {
      return sendJson(res, 403, { error: '无权操作其他房间的成员' });
    }

    if (subAction === 'reset-password' && method === 'POST') {
      const result = adminResetMemberPassword(memberId);
      if (!result) return sendJson(res, 404, { error: '未找到该成员' });
      return sendJson(res, 200, { member: result.member, rooms: getScopedAdminRooms(adminSession) });
    }

    if (!subAction && method === 'PATCH') {
      const body = await readJsonBody(req);
      if (body.role !== undefined && !isValidRole(body.role)) {
        return sendJson(res, 400, { error: '无效的职能' });
      }
      const result = adminUpdateMember(memberId, { role: body.role, name: body.name });
      if (!result) return sendJson(res, 404, { error: '未找到该成员' });
      if (result.error) return sendJson(res, 400, { error: result.error });
      broadcastToRoom(result.room_id, 'board_update', {
        type: 'members',
        members: listMembers(result.room_id),
        cards: listCards(result.room_id)
      });
      return sendJson(res, 200, { member: result.member, rooms: getScopedAdminRooms(adminSession) });
    }

    if (!subAction && method === 'DELETE') {
      const result = adminDeleteMember(memberId);
      if (!result) return sendJson(res, 404, { error: '未找到该成员' });
      disconnectMemberClients(memberId);
      broadcastToRoom(result.room_id, 'board_update', {
        type: 'members',
        members: listMembers(result.room_id),
        cards: listCards(result.room_id)
      });
      return sendJson(res, 200, { deletedId: memberId, rooms: getScopedAdminRooms(adminSession) });
    }
  }

  return sendJson(res, 404, { error: '管理接口不存在' });
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;

  if (pathname.startsWith('/api/admin/')) {
    return handleAdminApi(req, res, pathname);
  }

  // Health / discovery ping for BYO Server connector
  if (method === 'GET' && pathname === '/api/ping') {
    return sendJson(res, 200, {
      ok: true,
      service: 'team-blackboard',
      version: '2.0',
      roomsHidden: true,
      allowPublicRoomCreate: true
    });
  }

  // Public metadata (rooms are hidden by default to avoid enumeration)
  if (method === 'GET' && pathname === '/api/meta') {
    return sendJson(res, 200, {
      projectName: '需求黑板',
      roles: ROLES,
      statuses: STATUSES,
      memberStates: MEMBER_STATES,
      priorities: PRIORITIES,
      roomsHidden: true,
      allowPublicRoomCreate: true
    });
  }

  // Exact room lookup by room code or unique room passcode (does not list other rooms or members)
  if (method === 'GET' && pathname === '/api/rooms/lookup') {
    if (!checkRateLimit('room_lookup', req, 40, 60_000)) {
      return sendJson(res, 429, { error: '操作过于频繁，请稍后再试' });
    }
    const code = String(urlObj.searchParams.get('code') || '').trim();
    const result = lookupPublicRoom(code);
    if (result.ambiguous) {
      return sendJson(res, 409, { error: result.error });
    }
    if (!result.room) {
      return sendJson(res, 404, { error: '未找到该房间，请核对房间码、房间口令或邀请链接' });
    }
    return sendJson(res, 200, { room: result.room, matched_by: result.matched_by });
  }

  // Exact member status check for unified login form (does not reveal other members)
  if (method === 'POST' && pathname === '/api/rooms/check-member') {
    if (!checkRateLimit('room_check_member', req, 60, 60_000)) {
      return sendJson(res, 429, { error: '操作过于频繁，请稍后再试' });
    }
    const body = await readJsonBody(req);
    const room = getRoomById(String(body.room_id || '').trim());
    if (!room) {
      return sendJson(res, 404, { error: '未找到该房间' });
    }
    const rawName = String(body.name || '').trim().slice(0, 20);
    if (!rawName) {
      return sendJson(res, 200, { exists: false, has_password: false, role: null });
    }
    const auth = getMemberAuthByName(room.id, rawName);
    return sendJson(res, 200, {
      exists: Boolean(auth),
      has_password: Boolean(auth && auth.password_hash),
      role: auth ? auth.role : null
    });
  }

  // Public self-service room creation: returns isolated single-room admin session + one-time admin_key
  if (method === 'POST' && pathname === '/api/rooms/create') {
    if (!checkRateLimit('room_create', req, MAX_ROOMS_PER_IP_HOUR, 60 * 60_000)) {
      return sendJson(res, 429, { error: '当前 IP 创建房间过于频繁，请稍后再试' });
    }
    const body = await readJsonBody(req);
    const created = createRoom({ name: body.name, passcode: body.passcode });
    if (created.error) return sendJson(res, 400, { error: created.error });
    const roomPayload = getAdminRoomById(created.room.id, getOnlineMembers());
    const token = createAdminToken({ scope: 'room', room_id: created.room.id });
    return sendJson(res, 201, {
      scope: 'room',
      room_id: created.room.id,
      token,
      admin_key: created.admin_key,
      room: roomPayload,
      rooms: roomPayload ? [roomPayload] : []
    });
  }

  // Unified room login: returning member verifies personal password; first-time member verifies room passcode + confirm_password
  if (method === 'POST' && pathname === '/api/auth/enter') {
    const body = await readJsonBody(req);
    const room = getRoomById(body.room_id);
    if (!room) {
      return sendJson(res, 400, { error: '未找到该房间，请核对房间码或先创建新房间' });
    }
    if (!isValidRole(body.role)) {
      return sendJson(res, 400, { error: '请选择有效的职能（策划/程序/美术/文案）' });
    }
    const roleLabel = ROLES.find((r) => r.id === body.role)?.label || body.role;
    const rawName = String(body.name ?? body.nickname ?? '').trim().slice(0, 20) || roleLabel;
    const password = String(body.password ?? '');
    if (!password) {
      return sendJson(res, 400, { error: '请输入密码' });
    }

    const existingAuth = getMemberAuthByName(room.id, rawName);
    if (existingAuth && existingAuth.role !== body.role) {
      const belongLabel = ROLES.find((r) => r.id === existingAuth.role)?.label || existingAuth.role;
      return sendJson(res, 400, {
        error: `昵称「${existingAuth.name}」已属于该房间的${belongLabel}，请选对应职能或换个昵称`
      });
    }

    // Returning member who already has a personal password
    if (existingAuth && existingAuth.password_hash) {
      if (!verifyPassword(password, existingAuth.password_hash)) {
        return sendJson(res, 401, { error: '密码不正确' });
      }
      const member = getMemberById(existingAuth.id);
      const token = createToken({ id: member.id, room_id: room.id, role: member.role, name: member.name });
      return sendJson(res, 200, {
        token,
        room: { id: room.id, name: room.name },
        user: { id: member.id, room_id: room.id, role: member.role, name: member.name }
      });
    }

    // First-time login / password-reset member in this room: require confirm_password + room passcode
    if (password.length < 4) {
      return sendJson(res, 400, { error: '首次设置密码长度至少为 4 位' });
    }
    const confirmPassword = String(body.confirm_password ?? '');
    if (password !== confirmPassword) {
      return sendJson(res, 400, { error: '两次输入的密码不一致' });
    }
    if (!verifySecret(body.passcode, room.passcode)) {
      return sendJson(res, 401, { error: '该房间的加入口令不正确' });
    }

    const resMember = findOrCreateMember({ room_id: room.id, role: body.role, name: rawName });
    if (resMember.error) {
      return sendJson(res, 400, { error: resMember.error });
    }
    const member = setMemberPasswordHash(resMember.member.id, hashPassword(password));
    broadcastToRoom(room.id, 'board_update', { type: 'members', members: listMembers(room.id) });

    const token = createToken({ id: member.id, room_id: room.id, role: member.role, name: member.name });
    return sendJson(res, 200, {
      token,
      room: { id: room.id, name: room.name },
      user: { id: member.id, room_id: room.id, role: member.role, name: member.name }
    });
  }

  // Authenticated member endpoints below (strictly scoped to user.room_id)
  const user = getAuthUser(req, urlObj);
  if (!user) {
    return sendJson(res, 401, { error: '登录状态已失效，请重新登录房间' });
  }
  const room = getRoomById(user.room_id);

  // SSE stream
  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    const clientId = crypto.randomUUID();
    sseClients.set(clientId, { res, user });
    lastDisconnectedAt.delete(user.id);
    offlineNotifier.onMemberConnected(user.id);
    res.write(`event: connected\ndata: ${JSON.stringify({ clientId, user, onlineMembers: getOnlineMembers(user.room_id) })}\n\n`);
    broadcastPresence(user.room_id);

    req.on('close', () => {
      sseClients.delete(clientId);
      if (!isMemberOnline(user.id)) {
        lastDisconnectedAt.set(user.id, Date.now());
      }
      broadcastPresence(user.room_id);
    });
    return;
  }

  // Full board state for current room
  if (method === 'GET' && pathname === '/api/state') {
    const mailSettings = getMemberMailSettings(user.id);
    return sendJson(res, 200, {
      room: { id: room.id, name: room.name },
      user,
      myMailEnabled: Boolean(mailSettings?.email_notify),
      members: listMembers(user.room_id),
      cards: listCards(user.room_id),
      activities: listActivities(user.room_id, 50),
      notifications: getNotificationSummary(user.room_id, user.id),
      chatUnread: getChatUnreadSummary(user.room_id, user.id),
      onlineMembers: getOnlineMembers(user.room_id)
    });
  }

  // Personal offline email settings (strictly scoped to user.id)
  if (pathname === '/api/members/me/mail') {
    if (method === 'GET') {
      const settings = getMemberMailSettings(user.id) || { email: '', email_notify: false };
      return sendJson(res, 200, {
        ...settings,
        mailService: getMailServiceStatus()
      });
    }
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const updated = updateMemberMailSettings(user.id, {
        email: body.email,
        email_notify: body.email_notify
      });
      if (!updated) return sendJson(res, 404, { error: '未找到当前成员' });
      if (updated.error) return sendJson(res, 400, { error: updated.error });
      return sendJson(res, 200, {
        ...updated.settings,
        mailService: getMailServiceStatus()
      });
    }
  }

  if (method === 'POST' && pathname === '/api/members/me/mail/test') {
    if (!checkTestMailRate(user.id)) {
      return sendJson(res, 429, { error: '测试邮件发送过于频繁，请 1 分钟后再试' });
    }
    const settings = getMemberMailSettings(user.id);
    if (!settings || !settings.email) {
      return sendJson(res, 400, { error: '请先填写并保存接收邮箱' });
    }
    try {
      const originUrl = req.headers.origin || `http://${req.headers.host || 'localhost'}`;
      const result = await offlineNotifier.sendTestMail(user, settings.email, room, originUrl);
      if (!result.ok) {
        return sendJson(res, 400, { error: result.message });
      }
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 502, { error: `测试邮件发送失败：${err.message}` });
    }
  }

  // Update my member status / name
  if (method === 'PATCH' && pathname === '/api/members/me') {
    const body = await readJsonBody(req);
    if (body.state !== undefined && !isValidMemberState(body.state)) {
      return sendJson(res, 400, { error: '无效的工作状态' });
    }
    const result = updateMemberProfile(user.id, {
      name: body.name,
      state: body.state,
      today_focus: body.today_focus
    });
    if (!result) return sendJson(res, 404, { error: '未找到当前成员' });
    if (result.error) return sendJson(res, 400, { error: result.error });

    let nextToken = null;
    if (body.name && String(body.name).trim()) {
      nextToken = createToken({ id: result.member.id, room_id: user.room_id, role: result.member.role, name: result.member.name });
    }
    broadcastToRoom(user.room_id, 'board_update', {
      type: 'member_updated',
      members: listMembers(user.room_id),
      activity: result.activity
    });
    return sendJson(res, 200, { member: result.member, activity: result.activity, token: nextToken });
  }

  // Create card
  if (method === 'POST' && pathname === '/api/cards') {
    const body = await readJsonBody(req);
    if (!body.title || !String(body.title).trim()) {
      return sendJson(res, 400, { error: '请填写需求标题' });
    }
    const priority = body.priority || 'normal';
    if (!isValidPriority(priority)) {
      return sendJson(res, 400, { error: '优先级参数无效' });
    }

    let assigneeRole = body.assignee_role;
    let assigneeId = null;

    if (body.assignee_member_id) {
      const targetMember = getMemberById(body.assignee_member_id);
      if (!targetMember || targetMember.room_id !== user.room_id) {
        return sendJson(res, 400, { error: '指定的负责成员不存在于当前房间' });
      }
      assigneeId = targetMember.id;
      assigneeRole = targetMember.role;
    } else if (!isValidRole(assigneeRole)) {
      return sendJson(res, 400, { error: '请选择有效的职能组或具体成员' });
    }

    const initialStatus = assigneeId === user.id ? 'in_progress' : 'todo';
    const { card, activity } = createCard(
      {
        title: String(body.title).slice(0, 120),
        description: String(body.description || '').slice(0, 5000),
        status: initialStatus,
        priority,
        assignee_role: assigneeRole,
        assignee_id: assigneeId,
        is_blocked: Boolean(body.is_blocked),
        blocker_note: String(body.blocker_note || '').slice(0, 300)
      },
      user
    );
    broadcastToRoom(user.room_id, 'board_update', {
      type: 'card_created',
      card,
      cards: listCards(user.room_id),
      activity
    });
    if (activity?.target_member_ids?.length) {
      offlineNotifier.enqueue(user.room_id, activity.target_member_ids, {
        category: '新需求派发',
        summary: activity.summary,
        detail: card.description ? card.description.slice(0, 140) : '',
        cardId: card.id,
        actorName: user.name,
        createdAt: activity.created_at
      });
    }
    return sendJson(res, 201, { card, activity });
  }

  // Single card routes
  const cardMatch = pathname.match(/^\/api\/cards\/(\d+)(?:\/(accept|deliver|review|handoff|comments))?$/);
  if (cardMatch) {
    const cardId = Number(cardMatch[1]);
    const subRoute = cardMatch[2];
    const info = getCardAccessInfo(cardId);
    if (!info || info.room_id !== user.room_id) {
      return sendJson(res, 404, { error: '未找到该需求卡片' });
    }

    if (!subRoute && method === 'GET') {
      const card = getCardDetail(cardId);
      return sendJson(res, 200, { card });
    }

    if (subRoute === 'accept' && method === 'POST') {
      if (info.status !== 'todo') {
        return sendJson(res, 400, { error: '当前任务不处于待接取状态' });
      }
      const canClaimPool = !info.assignee_id && info.assignee_role === user.role;
      const isDirectAssignee = info.assignee_id === user.id;
      if (!canClaimPool && !isDirectAssignee) {
        return sendJson(res, 403, { error: '只有被指派的成员或同职能组成员可以确认接取' });
      }
      const result = acceptCard(cardId, user);
      if (result?.conflict) {
        return sendJson(res, 409, { error: '该任务刚刚已被同组队友认领' });
      }
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'card_accepted',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      return sendJson(res, 200, result);
    }

    if (subRoute === 'deliver' && method === 'POST') {
      if (info.assignee_id !== user.id) {
        return sendJson(res, 403, { error: '只有当前负责成员可以交付任务' });
      }
      if (info.status !== 'in_progress') {
        return sendJson(res, 400, { error: '请先确认接取进入进行中后再交付' });
      }
      const body = await readJsonBody(req);
      const result = deliverCard(cardId, { note: String(body.note || '').slice(0, 600) }, user);
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'card_delivered',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      if (result.activity?.target_member_ids?.length) {
        offlineNotifier.enqueue(user.room_id, result.activity.target_member_ids, {
          category: '待你验收',
          summary: result.activity.summary,
          detail: String(body.note || '').trim().slice(0, 140),
          cardId: result.card.id,
          actorName: user.name,
          createdAt: result.activity.created_at
        });
      }
      return sendJson(res, 200, result);
    }

    if (subRoute === 'review' && method === 'POST') {
      if (info.creator_id !== user.id) {
        return sendJson(res, 403, { error: '只有需求发起人可以决定是否验收完成' });
      }
      const body = await readJsonBody(req);
      const decision = body.decision;
      if (decision !== 'approve' && decision !== 'reject') {
        return sendJson(res, 400, { error: '无效的验收操作' });
      }
      if (decision === 'approve' && info.status !== 'review') {
        return sendJson(res, 400, { error: '该任务尚未交付验收' });
      }
      if (decision === 'reject' && info.status !== 'review' && info.status !== 'done') {
        return sendJson(res, 400, { error: '当前状态无法退回修改' });
      }
      const result = reviewCard(cardId, { decision, note: String(body.note || '').slice(0, 600) }, user);
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'card_reviewed',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      if (decision === 'reject' && result.activity?.target_member_ids?.length) {
        offlineNotifier.enqueue(user.room_id, result.activity.target_member_ids, {
          category: '退回修改',
          summary: result.activity.summary,
          detail: String(body.note || '').trim().slice(0, 140),
          cardId: result.card.id,
          actorName: user.name,
          createdAt: result.activity.created_at
        });
      }
      return sendJson(res, 200, result);
    }

    if (!subRoute && method === 'PATCH') {
      if (info.assignee_id !== user.id) {
        return sendJson(res, 403, { error: '只能操作指向你本人的任务，其他任务为只读' });
      }
      if (info.status !== 'in_progress') {
        return sendJson(res, 403, { error: '仅进行中的任务可更新状态或内容' });
      }
      const body = await readJsonBody(req);
      const isSelfOwned = info.creator_id === user.id && info.assignee_id === user.id;
      const wantsEditSpec =
        body.title !== undefined ||
        body.description !== undefined ||
        body.priority !== undefined;

      if (wantsEditSpec && !isSelfOwned) {
        return sendJson(res, 403, { error: '接到的任务不能修改原任务名与需求说明，有疑问请在讨论区沟通' });
      }
      if (body.title !== undefined && !String(body.title).trim()) {
        return sendJson(res, 400, { error: '需求标题不能为空' });
      }
      if (body.priority !== undefined && !isValidPriority(body.priority)) {
        return sendJson(res, 400, { error: '无效的优先级' });
      }

      const safePatch = {
        is_blocked: body.is_blocked,
        blocker_note: body.blocker_note
      };
      if (isSelfOwned) {
        safePatch.title = body.title;
        safePatch.description = body.description;
        safePatch.priority = body.priority;
      }

      const result = updateCard(cardId, safePatch, user);
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'card_updated',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      return sendJson(res, 200, result);
    }

    if (!subRoute && method === 'DELETE') {
      const canWithdraw = info.creator_id === user.id && info.status === 'todo';
      const canDeleteSelf = info.creator_id === user.id && info.assignee_id === user.id && info.status !== 'done';
      if (!canWithdraw && !canDeleteSelf) {
        return sendJson(res, 403, { error: '仅可删除自建任务，或在对方接取前由发起人撤回' });
      }
      const result = deleteCard(cardId, user);
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'card_deleted',
        deletedId: cardId,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      return sendJson(res, 200, result);
    }

    if (subRoute === 'handoff' && method === 'POST') {
      if (info.assignee_id !== user.id) {
        return sendJson(res, 403, { error: '只有当前负责成员可以转派此任务' });
      }
      if (info.status === 'review' || info.status === 'done') {
        return sendJson(res, 403, { error: '已交付验收或已完成的任务无法转派' });
      }
      const body = await readJsonBody(req);
      let toRole = body.to_role;
      let toMemberId = null;

      if (body.to_member_id) {
        const target = getMemberById(body.to_member_id);
        if (!target || target.room_id !== user.room_id) {
          return sendJson(res, 400, { error: '指定的转派成员不存在于当前房间' });
        }
        toMemberId = target.id;
        toRole = target.role;
      } else if (!isValidRole(toRole)) {
        return sendJson(res, 400, { error: '请选择有效的转派对象' });
      }

      const result = handoffCard(
        cardId,
        { to_role: toRole, to_member_id: toMemberId, note: String(body.note || '').slice(0, 600) },
        user
      );
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'card_handoff',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      if (result.activity?.target_member_ids?.length) {
        offlineNotifier.enqueue(user.room_id, result.activity.target_member_ids, {
          category: '任务转派',
          summary: result.activity.summary,
          detail: String(body.note || '').trim().slice(0, 140),
          cardId: result.card.id,
          actorName: user.name,
          createdAt: result.activity.created_at
        });
      }
      return sendJson(res, 200, result);
    }

    if (subRoute === 'comments' && method === 'POST') {
      const body = await readJsonBody(req);
      const content = String(body.content || '').trim();
      const imageUrl = body.image_url && String(body.image_url).startsWith('/uploads/')
        ? String(body.image_url)
        : null;
      if (!content && !imageUrl) {
        return sendJson(res, 400, { error: '请输入评论内容或粘贴图片' });
      }
      const result = addComment(cardId, { content: content.slice(0, 2000), image_url: imageUrl }, user);
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'comment_added',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      const mentionedIds = parseMentionedMemberIds(user.room_id, content).filter((id) => id !== user.id);
      if (mentionedIds.length) {
        offlineNotifier.enqueue(user.room_id, mentionedIds, {
          category: '任务 @提及',
          summary: `${user.name} 在「${result.card.title}」中提到了你`,
          detail: content.slice(0, 140),
          cardId: result.card.id,
          actorName: user.name,
          createdAt: result.activity?.created_at || Date.now()
        });
      }
      return sendJson(res, 201, result);
    }
  }

  // Raw file / image upload
  if (method === 'POST' && pathname === '/api/uploads') {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const cardIdHeader = req.headers['x-card-id'];
    let targetCardId = null;
    if (cardIdHeader && /^\d+$/.test(String(cardIdHeader))) {
      targetCardId = Number(cardIdHeader);
      const info = getCardAccessInfo(targetCardId);
      if (!info || info.room_id !== user.room_id) return sendJson(res, 404, { error: '未找到目标卡片' });
      if (info.assignee_id !== user.id) {
        return sendJson(res, 403, { error: '只能给指向你本人的任务上传附件，可在讨论区贴图' });
      }
      if (info.status !== 'in_progress') {
        return sendJson(res, 403, { error: '仅进行中的任务可上传附件' });
      }
    }

    let rawName = '';
    if (req.headers['x-filename']) {
      try {
        rawName = decodeURIComponent(String(req.headers['x-filename']));
      } catch {
        rawName = String(req.headers['x-filename']);
      }
    }
    let ext = path.extname(rawName).toLowerCase();
    if (!ext && IMAGE_MIME_EXT[contentType]) {
      ext = IMAGE_MIME_EXT[contentType];
      rawName = `paste-image${ext}`;
    }

    if (!ext || !ALLOWED_FILE_TYPES[ext]) {
      return sendJson(res, 400, {
        error: '不支持该文件格式（支持 zip/7z/rar、图片、mp4/webm/mov 视频、音频、文档/表格、psd/aseprite 及文本）'
      });
    }

    if (targetCardId === null && !INLINE_IMAGE_EXTS.has(ext)) {
      return sendJson(res, 400, { error: '讨论区与聊天仅支持发图，压缩包和其他文件请上传到任务附件区' });
    }

    const cleanFilename = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || (`file${ext}`);
    const tempStoredName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    const tempDestPath = path.join(UPLOAD_DIR, tempStoredName);

    const { size, head } = await streamBodyToFile(req, tempDestPath, MAX_UPLOAD_BYTES);
    if (size === 0) {
      try { fs.unlinkSync(tempDestPath); } catch {}
      return sendJson(res, 400, { error: '不能上传空文件' });
    }

    let finalMime = ALLOWED_FILE_TYPES[ext];
    let finalStoredName = tempStoredName;
    if (INLINE_IMAGE_EXTS.has(ext)) {
      const detected = detectImageType(head);
      if (!detected) {
        try { fs.unlinkSync(tempDestPath); } catch {}
        return sendJson(res, 400, { error: '图片文件内容无效，仅支持 PNG / JPG / WEBP / GIF' });
      }
      finalMime = detected.mime;
      if (detected.ext !== ext) {
        const renamed = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${detected.ext}`;
        fs.renameSync(tempDestPath, path.join(UPLOAD_DIR, renamed));
        finalStoredName = renamed;
      }
    }

    if (targetCardId !== null) {
      const result = addAttachment(
        targetCardId,
        {
          filename: cleanFilename,
          stored_name: finalStoredName,
          mime_type: finalMime,
          size
        },
        user
      );
      if (!result) {
        try { fs.unlinkSync(path.join(UPLOAD_DIR, finalStoredName)); } catch {}
        return sendJson(res, 404, { error: '未找到目标卡片' });
      }
      broadcastToRoom(user.room_id, 'board_update', {
        type: 'attachment_added',
        card: result.card,
        cards: listCards(user.room_id),
        activity: result.activity
      });
      return sendJson(res, 201, result);
    }

    return sendJson(res, 201, {
      url: `/uploads/${finalStoredName}`,
      stored_name: finalStoredName,
      filename: cleanFilename,
      mime_type: finalMime,
      size
    });
  }

  // Delete attachment
  const attMatch = pathname.match(/^\/api\/attachments\/(\d+)$/);
  if (attMatch && method === 'DELETE') {
    const attId = Number(attMatch[1]);
    const ownerInfo = getAttachmentOwnerInfo(attId);
    if (!ownerInfo || ownerInfo.room_id !== user.room_id) return sendJson(res, 404, { error: '未找到该附件' });
    if (ownerInfo.assignee_id !== user.id) {
      return sendJson(res, 403, { error: '只能删除指向你本人任务的附件' });
    }
    if (ownerInfo.status !== 'in_progress') {
      return sendJson(res, 403, { error: '仅进行中的任务可删除附件' });
    }
    const result = deleteAttachment(attId);
    if (!result) return sendJson(res, 404, { error: '未找到该附件' });
    broadcastToRoom(user.room_id, 'board_update', {
      type: 'attachment_deleted',
      card: result.card,
      cards: listCards(user.room_id)
    });
    return sendJson(res, 200, result);
  }

  // Mark notifications read
  if (method === 'POST' && pathname === '/api/notifications/read') {
    const result = markNotificationsRead(user.room_id, user.id);
    return sendJson(res, 200, result);
  }

  // Room-scoped Team Group Chat & Private DM
  if (method === 'GET' && pathname === '/api/chat/messages') {
    const rawChannel = urlObj.searchParams.get('channel') || 'group';
    const access = canAccessChatChannel(user.room_id, user.id, rawChannel);
    if (!access) {
      return sendJson(res, 403, { error: '无权查看该对话频道' });
    }
    const messages = listChatMessages(user.room_id, access.channel, 150);
    markChatRead(user.room_id, user.id, access.channel);
    return sendJson(res, 200, {
      channel: access.channel,
      messages,
      chatUnread: getChatUnreadSummary(user.room_id, user.id)
    });
  }

  if (method === 'POST' && pathname === '/api/chat/messages') {
    const body = await readJsonBody(req);
    const access = canAccessChatChannel(user.room_id, user.id, body.channel || 'group');
    if (!access) {
      return sendJson(res, 403, { error: '无权在该对话频道发言' });
    }
    const content = String(body.content || '').trim();
    const imageUrl = body.image_url && String(body.image_url).startsWith('/uploads/')
      ? String(body.image_url)
      : null;
    if (!content && !imageUrl) {
      return sendJson(res, 400, { error: '请输入消息内容或粘贴图片' });
    }
    const message = addChatMessage(
      { room_id: user.room_id, channel: access.channel, content: content.slice(0, 2000), image_url: imageUrl },
      user
    );
    broadcastToRoomMembers(user.room_id, access.memberIds, 'chat_message', {
      channel: access.channel,
      kind: access.kind,
      message
    });
    if (access.kind === 'dm') {
      const peerId = access.memberIds.find((id) => id !== user.id);
      if (peerId) {
        offlineNotifier.enqueue(user.room_id, [peerId], {
          category: '私聊消息',
          summary: `${user.name} 发来一条私聊消息`,
          detail: content ? content.slice(0, 140) : '[图片]',
          cardId: null,
          actorName: user.name,
          createdAt: message.created_at
        });
      }
    } else if (access.kind === 'group' && content) {
      const mentionedIds = parseMentionedMemberIds(user.room_id, content).filter((id) => id !== user.id);
      if (mentionedIds.length) {
        offlineNotifier.enqueue(user.room_id, mentionedIds, {
          category: '群聊 @提及',
          summary: `${user.name} 在全队大群中提到了你`,
          detail: content.slice(0, 140),
          cardId: null,
          actorName: user.name,
          createdAt: message.created_at
        });
      }
    }
    return sendJson(res, 201, {
      message,
      chatUnread: getChatUnreadSummary(user.room_id, user.id)
    });
  }

  if (method === 'POST' && pathname === '/api/chat/read') {
    const body = await readJsonBody(req);
    const access = canAccessChatChannel(user.room_id, user.id, body.channel || 'group');
    if (!access) {
      return sendJson(res, 403, { error: '无权访问该对话频道' });
    }
    markChatRead(user.room_id, user.id, access.channel);
    return sendJson(res, 200, { chatUnread: getChatUnreadSummary(user.room_id, user.id) });
  }

  return sendJson(res, 404, { error: '接口不存在' });
}

const CORS_ORIGIN_LIST = CORS_ALLOWED_ORIGINS === '*' || CORS_ALLOWED_ORIGINS === 'off'
  ? []
  : CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);

function applyCorsHeaders(req, res) {
  if (!CORS_ALLOWED_ORIGINS || CORS_ALLOWED_ORIGINS === 'off') return;
  const origin = String(req.headers.origin || '').trim().replace(/\/+$/, '');
  let allowOrigin = '';
  if (CORS_ALLOWED_ORIGINS === '*') {
    allowOrigin = origin || '*';
  } else if (origin && CORS_ORIGIN_LIST.includes(origin)) {
    allowOrigin = origin;
  }
  if (!allowOrigin) return;
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Board-Token, X-Admin-Token, X-Filename, X-Card-Id, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Disposition');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
}

const server = http.createServer(async (req, res) => {
  try {
    applyCorsHeaders(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, urlObj);
    }

    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const filename = path.basename(decodeURIComponent(pathname.slice('/uploads/'.length)));
      const fullPath = path.resolve(UPLOAD_DIR, filename);
      if (!fullPath.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      const forceDownload = urlObj.searchParams.get('download') === '1';
      return serveUploadedFile(req, res, fullPath, filename, forceDownload);
    }

    if (req.method === 'GET') {
      const distIndex = path.join(DIST_DIR, 'index.html');
      if (fs.existsSync(distIndex)) {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const fullPath = path.resolve(DIST_DIR, rel);
        const distRoot = path.resolve(DIST_DIR);
        if (!fullPath.startsWith(distRoot + path.sep) && fullPath !== distRoot) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          const cacheControl = pathname.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'no-cache';
          return serveFile(req, res, fullPath, cacheControl);
        }
        return serveFile(req, res, distIndex, 'no-cache');
      }

      if (pathname === '/admin' || pathname === '/admin/') {
        return serveFile(req, res, path.join(PUBLIC_DIR, 'admin.html'), 'no-cache');
      }
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(PUBLIC_DIR, rel);
      const pubRoot = path.resolve(PUBLIC_DIR);
      if (!fullPath.startsWith(pubRoot + path.sep) && fullPath !== pubRoot) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        return serveFile(req, res, fullPath, 'no-cache');
      }
      return serveFile(req, res, path.join(PUBLIC_DIR, 'index.html'), 'no-cache');
    }

    res.writeHead(405);
    res.end('Method Not Allowed');
  } catch (err) {
    const status = err.statusCode || 500;
    if (status >= 500) {
      console.error('[server error]', err);
    }
    if (!res.headersSent) {
      sendJson(res, status, { error: err.message || '服务器内部错误' });
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n==================================================`);
  console.log(`  需求黑板（多房间版）已启动！`);
  console.log(`  本机访问: http://localhost:${PORT}`);
  console.log(`  管理面板: http://localhost:${PORT}/admin`);
  console.log(`  管理员密钥 (已保存到 data/admin-key.txt): ${ADMIN_KEY}`);
  console.log(`  自定义密钥: 设置环境变量 ADMIN_KEY=你的密钥`);
  console.log(`==================================================\n`);
});
