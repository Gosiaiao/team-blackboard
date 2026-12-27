import fs from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  DATA_DIR,
  UPLOAD_DIR,
  DB_PATH,
  ROLES,
  ROLE_MAP,
  generateRoomPasscode
} from './config.js';
import {
  hashPassword,
  verifyPassword,
  generateRoomAdminKey,
  parseRoomAdminKeyRoomId
} from './auth.js';

let db;

function tableExists(name) {
  const row = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
  return Boolean(row);
}

function getColumns(tableName) {
  if (!tableExists(tableName)) return [];
  return db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
}

export function initDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });

  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      passcode TEXT NOT NULL,
      admin_key_hash TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      email_notify INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL DEFAULT 'working',
      today_focus TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'normal',
      creator_id TEXT NOT NULL,
      creator_role TEXT NOT NULL,
      assignee_id TEXT,
      assignee_role TEXT NOT NULL,
      is_blocked INTEGER NOT NULL DEFAULT 0,
      blocker_note TEXT NOT NULL DEFAULT '',
      position REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL,
      author_role TEXT NOT NULL,
      author_name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'comment',
      content TEXT NOT NULL,
      mentions TEXT NOT NULL DEFAULT '[]',
      image_url TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      uploader_id TEXT NOT NULL,
      uploader_role TEXT NOT NULL,
      uploader_name TEXT NOT NULL,
      filename TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL DEFAULT '',
      actor_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      card_id INTEGER,
      card_title TEXT,
      target_member_ids TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS member_read_cursors (
      member_id TEXT PRIMARY KEY,
      last_read_activity_id INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL DEFAULT '',
      channel TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS member_chat_cursors (
      member_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (member_id, channel)
    );

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  migrateSchemaIfNeeded();
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_chat_room_channel_id ON chat_messages(room_id, channel, id);
    CREATE INDEX IF NOT EXISTS idx_members_room ON members(room_id);
    CREATE INDEX IF NOT EXISTS idx_cards_room ON cards(room_id);
    CREATE INDEX IF NOT EXISTS idx_activities_room ON activities(room_id, id);
  `);
  return db;
}

function migrateSchemaIfNeeded() {
  const roomCols = getColumns('rooms');
  if (roomCols.length && !roomCols.includes('admin_key_hash')) {
    db.exec(`ALTER TABLE rooms ADD COLUMN admin_key_hash TEXT NOT NULL DEFAULT ''`);
  }

  const memberCols = getColumns('members');
  if (memberCols.length && !memberCols.includes('password_hash')) {
    db.exec(`ALTER TABLE members ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`);
  }
  if (memberCols.length && !memberCols.includes('room_id')) {
    db.exec(`ALTER TABLE members ADD COLUMN room_id TEXT NOT NULL DEFAULT ''`);
  }
  if (memberCols.length && !memberCols.includes('email')) {
    db.exec(`ALTER TABLE members ADD COLUMN email TEXT NOT NULL DEFAULT ''`);
  }
  if (memberCols.length && !memberCols.includes('email_notify')) {
    db.exec(`ALTER TABLE members ADD COLUMN email_notify INTEGER NOT NULL DEFAULT 0`);
  }

  for (const tbl of ['cards', 'activities', 'chat_messages']) {
    const cols = getColumns(tbl);
    if (cols.length && !cols.includes('room_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN room_id TEXT NOT NULL DEFAULT ''`);
    }
  }

  // If upgrading a DB that already has members/cards with empty room_id, attach them to a migrated room
  const orphanCount = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM members WHERE room_id = '') +
      (SELECT COUNT(*) FROM cards WHERE room_id = '') +
      (SELECT COUNT(*) FROM chat_messages WHERE room_id = '') AS cnt
  `).get().cnt;

  if (orphanCount > 0) {
    let firstRoom = db.prepare(`SELECT id FROM rooms ORDER BY created_at ASC LIMIT 1`).get();
    if (!firstRoom) {
      const now = Date.now();
      const roomId = `r_${crypto.randomBytes(3).toString('hex')}`;
      db.prepare(`
        INSERT INTO rooms (id, name, passcode, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(roomId, '默认房间', generateRoomPasscode(), now, now);
      firstRoom = { id: roomId };
    }
    db.prepare(`UPDATE members SET room_id = ? WHERE room_id = ''`).run(firstRoom.id);
    db.prepare(`UPDATE cards SET room_id = ? WHERE room_id = ''`).run(firstRoom.id);
    db.prepare(`UPDATE activities SET room_id = ? WHERE room_id = ''`).run(firstRoom.id);
    db.prepare(`UPDATE chat_messages SET room_id = ? WHERE room_id = ''`).run(firstRoom.id);
  }
}

// ========== Rooms (Public & Admin) ==========
export function getRoomById(roomId) {
  if (!roomId) return null;
  return db.prepare(`SELECT id, name, passcode, created_at, updated_at FROM rooms WHERE id = ?`).get(String(roomId)) || null;
}

export function listPublicRooms() {
  const rooms = db.prepare(`SELECT id, name, created_at FROM rooms ORDER BY created_at ASC`).all();
  const roleOrder = Object.fromEntries(ROLES.map((r, i) => [r.id, i]));
  const memberStmt = db.prepare(`SELECT id, role, name, password_hash FROM members WHERE room_id = ? ORDER BY created_at ASC, id ASC`);

  return rooms.map((room) => {
    const members = memberStmt
      .all(room.id)
      .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9))
      .map((m) => ({
        id: m.id,
        role: m.role,
        name: m.name,
        role_label: ROLE_MAP[m.role]?.label || m.role,
        has_password: Boolean(m.password_hash)
      }));
    return {
      id: room.id,
      name: room.name,
      member_count: members.length,
      members
    };
  });
}

export function getPublicRoomInfo(roomId) {
  const cleanId = String(roomId || '').trim();
  if (!cleanId) return null;
  const room = db.prepare(`SELECT id, name FROM rooms WHERE id = ?`).get(cleanId);
  if (!room) return null;
  const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM members WHERE room_id = ?`).get(room.id);
  return {
    id: room.id,
    name: room.name,
    member_count: Number(countRow?.cnt || 0)
  };
}

export function lookupPublicRoom(rawCode) {
  const clean = String(rawCode || '').trim();
  if (!clean) return { room: null };
  const byId = getPublicRoomInfo(clean);
  if (byId) return { room: byId, matched_by: 'id' };
  if (clean.length >= 4) {
    const matches = db.prepare(`SELECT id, name FROM rooms WHERE passcode = ? LIMIT 2`).all(clean);
    if (matches.length === 1) {
      const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM members WHERE room_id = ?`).get(matches[0].id);
      return {
        room: {
          id: matches[0].id,
          name: matches[0].name,
          member_count: Number(countRow?.cnt || 0)
        },
        matched_by: 'passcode'
      };
    }
    if (matches.length > 1) {
      return {
        room: null,
        ambiguous: true,
        error: '该口令对应多个房间，请改用专属房间码（r_...）或邀请链接定位'
      };
    }
  }
  return { room: null };
}

function buildAdminRoomPayload(room, onlineMembersById = {}) {
  const roleOrder = Object.fromEntries(ROLES.map((r, i) => [r.id, i]));
  const stats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM cards WHERE room_id = ?) AS card_count,
      (SELECT COUNT(*) FROM cards WHERE room_id = ? AND status != 'done') AS active_card_count,
      (SELECT COUNT(*) FROM chat_messages WHERE room_id = ?) AS chat_count
  `).get(room.id, room.id, room.id);

  const members = db.prepare(`
    SELECT id, room_id, role, name, password_hash, state, today_focus, created_at, updated_at
    FROM members
    WHERE room_id = ?
    ORDER BY created_at ASC, id ASC
  `)
    .all(room.id)
    .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9))
    .map((m) => ({
      id: m.id,
      room_id: m.room_id,
      role: m.role,
      role_label: ROLE_MAP[m.role]?.label || m.role,
      name: m.name,
      state: m.state,
      today_focus: m.today_focus,
      has_password: Boolean(m.password_hash),
      online: Boolean(onlineMembersById[m.id]),
      created_at: m.created_at
    }));

  return {
    id: room.id,
    name: room.name,
    passcode: room.passcode,
    has_admin_key: Boolean(room.admin_key_hash),
    created_at: room.created_at,
    updated_at: room.updated_at,
    card_count: Number(stats.card_count || 0),
    active_card_count: Number(stats.active_card_count || 0),
    chat_count: Number(stats.chat_count || 0),
    members
  };
}

export function getAdminRoomById(roomId, onlineMembersById = {}) {
  const cleanId = String(roomId || '').trim();
  if (!cleanId) return null;
  const room = db.prepare(`SELECT id, name, passcode, admin_key_hash, created_at, updated_at FROM rooms WHERE id = ?`).get(cleanId);
  if (!room) return null;
  return buildAdminRoomPayload(room, onlineMembersById);
}

export function listAdminRooms(onlineMembersById = {}) {
  const rooms = db.prepare(`SELECT id, name, passcode, admin_key_hash, created_at, updated_at FROM rooms ORDER BY created_at DESC`).all();
  return rooms.map((room) => buildAdminRoomPayload(room, onlineMembersById));
}

export function createRoom({ name, passcode }) {
  const cleanName = String(name || '').trim().slice(0, 40);
  if (!cleanName) return { error: '请填写房间名称' };

  const cleanPass = String(passcode || '').trim().slice(0, 64) || generateRoomPasscode();
  if (cleanPass.length < 4) return { error: '房间口令至少 4 位（或留空自动随机生成）' };

  const now = Date.now();
  const id = `r_${crypto.randomBytes(5).toString('hex')}`;
  const adminKey = generateRoomAdminKey(id);
  const adminKeyHash = hashPassword(adminKey);

  db.prepare(`
    INSERT INTO rooms (id, name, passcode, admin_key_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, cleanName, cleanPass, adminKeyHash, now, now);

  return { room: getRoomById(id), admin_key: adminKey };
}

export function rotateRoomAdminKey(roomId) {
  const existing = getRoomById(roomId);
  if (!existing) return null;
  const adminKey = generateRoomAdminKey(roomId);
  const adminKeyHash = hashPassword(adminKey);
  const now = Date.now();
  db.prepare(`UPDATE rooms SET admin_key_hash = ?, updated_at = ? WHERE id = ?`).run(adminKeyHash, now, roomId);
  return { room: getRoomById(roomId), admin_key: adminKey };
}

export function verifyRoomAdminKey(rawKey) {
  const cleaned = String(rawKey || '').trim();
  const roomId = parseRoomAdminKeyRoomId(cleaned);
  if (!roomId) return null;
  const row = db.prepare(`
    SELECT id, name, passcode, admin_key_hash, created_at, updated_at
    FROM rooms
    WHERE id = ?
  `).get(roomId);
  if (!row || !row.admin_key_hash) return null;
  if (!verifyPassword(cleaned, row.admin_key_hash)) return null;
  return {
    id: row.id,
    name: row.name,
    passcode: row.passcode,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

export function updateRoom(roomId, { name, passcode, regenerate_passcode }) {
  const existing = getRoomById(roomId);
  if (!existing) return null;

  const nextName = name !== undefined ? String(name).trim().slice(0, 40) : existing.name;
  if (!nextName) return { error: '房间名称不能为空' };

  let nextPass = existing.passcode;
  if (regenerate_passcode) {
    nextPass = generateRoomPasscode();
  } else if (passcode !== undefined) {
    const cleanPass = String(passcode).trim().slice(0, 64);
    if (cleanPass.length < 4) return { error: '房间口令至少 4 位' };
    nextPass = cleanPass;
  }

  const now = Date.now();
  db.prepare(`UPDATE rooms SET name = ?, passcode = ?, updated_at = ? WHERE id = ?`).run(nextName, nextPass, now, roomId);
  return { room: getRoomById(roomId) };
}

export function deleteRoom(roomId) {
  const existing = getRoomById(roomId);
  if (!existing) return null;

  const filesToDelete = db.prepare(`
    SELECT a.stored_name
    FROM attachments a
    JOIN cards c ON c.id = a.card_id
    WHERE c.room_id = ?
  `).all(roomId);

  const memberIds = db.prepare(`SELECT id FROM members WHERE room_id = ?`).all(roomId).map((m) => m.id);

  db.exec('BEGIN');
  try {
    db.prepare(`DELETE FROM cards WHERE room_id = ?`).run(roomId);
    db.prepare(`DELETE FROM activities WHERE room_id = ?`).run(roomId);
    db.prepare(`DELETE FROM chat_messages WHERE room_id = ?`).run(roomId);
    const delRead = db.prepare(`DELETE FROM member_read_cursors WHERE member_id = ?`);
    const delChatRead = db.prepare(`DELETE FROM member_chat_cursors WHERE member_id = ?`);
    for (const mid of memberIds) {
      delRead.run(mid);
      delChatRead.run(mid);
    }
    db.prepare(`DELETE FROM members WHERE room_id = ?`).run(roomId);
    db.prepare(`DELETE FROM rooms WHERE id = ?`).run(roomId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  for (const f of filesToDelete) {
    try {
      fs.unlinkSync(`${UPLOAD_DIR}/${f.stored_name}`);
    } catch {}
  }

  return { deletedId: roomId, deletedMemberIds: memberIds };
}

// ========== Admin Member Management ==========
export function adminUpdateMember(memberId, { role, name }) {
  const existing = getMemberById(memberId);
  if (!existing) return null;

  const nextRole = role !== undefined ? role : existing.role;
  const nextName = name !== undefined ? String(name).trim().slice(0, 20) : existing.name;
  if (!nextName) return { error: '成员昵称不能为空' };

  if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
    const dup = db.prepare(`
      SELECT id FROM members WHERE room_id = ? AND LOWER(name) = LOWER(?) AND id != ?
    `).get(existing.room_id, nextName, memberId);
    if (dup) return { error: `该房间内已存在昵称「${nextName}」` };
  }

  db.prepare(`UPDATE members SET role = ?, name = ?, updated_at = ? WHERE id = ?`).run(
    nextRole,
    nextName,
    Date.now(),
    memberId
  );
  return { member: getMemberById(memberId), room_id: existing.room_id };
}

export function adminResetMemberPassword(memberId) {
  const existing = getMemberById(memberId);
  if (!existing) return null;
  db.prepare(`UPDATE members SET password_hash = '', updated_at = ? WHERE id = ?`).run(Date.now(), memberId);
  return { member: getMemberById(memberId), room_id: existing.room_id };
}

export function adminDeleteMember(memberId) {
  const existing = getMemberById(memberId);
  if (!existing) return null;

  db.exec('BEGIN');
  try {
    // Release any unfinished tasks assigned to this member back to their role pool
    db.prepare(`
      UPDATE cards
      SET assignee_id = NULL,
          status = CASE WHEN status = 'in_progress' THEN 'todo' ELSE status END,
          updated_at = ?
      WHERE room_id = ? AND assignee_id = ? AND status != 'done'
    `).run(Date.now(), existing.room_id, memberId);

    db.prepare(`DELETE FROM member_read_cursors WHERE member_id = ?`).run(memberId);
    db.prepare(`DELETE FROM member_chat_cursors WHERE member_id = ?`).run(memberId);
    db.prepare(`DELETE FROM members WHERE id = ?`).run(memberId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { deletedId: memberId, room_id: existing.room_id };
}

// ========== Members (Room-scoped) ==========
export function listMembers(roomId) {
  const roleOrder = Object.fromEntries(ROLES.map((r, i) => [r.id, i]));
  const rows = db.prepare(`
    SELECT id, room_id, role, name, state, today_focus, created_at, updated_at
    FROM members
    WHERE room_id = ?
    ORDER BY created_at ASC, id ASC
  `).all(roomId);

  return rows
    .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9) || a.created_at - b.created_at)
    .map((m) => ({
      ...m,
      role_label: ROLE_MAP[m.role]?.label || m.role,
      color: ROLE_MAP[m.role]?.color || '#9ba8a3'
    }));
}

export function getMemberById(memberId) {
  if (!memberId) return null;
  const m = db.prepare(`
    SELECT id, room_id, role, name, state, today_focus, created_at, updated_at
    FROM members
    WHERE id = ?
  `).get(memberId);
  if (!m) return null;
  return {
    ...m,
    role_label: ROLE_MAP[m.role]?.label || m.role,
    color: ROLE_MAP[m.role]?.color || '#9ba8a3'
  };
}

export function getMemberAuthByName(roomId, name) {
  if (!roomId || !name) return null;
  return db.prepare(`
    SELECT id, room_id, role, name, password_hash
    FROM members
    WHERE room_id = ? AND LOWER(name) = LOWER(?)
  `).get(roomId, String(name).trim()) || null;
}

export function setMemberPasswordHash(memberId, passwordHash) {
  db.prepare(`UPDATE members SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    passwordHash,
    Date.now(),
    memberId
  );
  return getMemberById(memberId);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function getMemberMailSettings(memberId) {
  if (!memberId) return null;
  const row = db.prepare(`SELECT email, email_notify FROM members WHERE id = ?`).get(memberId);
  if (!row) return null;
  return {
    email: String(row.email || ''),
    email_notify: Boolean(row.email_notify)
  };
}

export function updateMemberMailSettings(memberId, { email, email_notify }) {
  const existing = getMemberMailSettings(memberId);
  if (!existing) return null;

  const cleanEmail = email !== undefined ? String(email || '').trim().toLowerCase().slice(0, 120) : existing.email;
  if (cleanEmail && !EMAIL_RE.test(cleanEmail)) {
    return { error: '请输入有效的邮箱地址' };
  }
  const nextNotify = email_notify !== undefined ? Boolean(email_notify) : existing.email_notify;
  if (nextNotify && !cleanEmail) {
    return { error: '开启离线提醒前请先填写接收邮箱' };
  }

  db.prepare(`UPDATE members SET email = ?, email_notify = ?, updated_at = ? WHERE id = ?`).run(
    cleanEmail,
    nextNotify ? 1 : 0,
    Date.now(),
    memberId
  );
  return { settings: getMemberMailSettings(memberId) };
}

export function getMembersMailTargets(roomId, memberIds = []) {
  const uniqueIds = [...new Set(memberIds.filter(Boolean).map(String))];
  if (!roomId || !uniqueIds.length) return [];
  const placeholders = uniqueIds.map(() => '?').join(',');
  return db.prepare(`
    SELECT id, room_id, role, name, email
    FROM members
    WHERE room_id = ? AND email != '' AND email_notify = 1 AND id IN (${placeholders})
  `).all(roomId, ...uniqueIds);
}

export function getMembersByRole(roomId, role) {
  return db.prepare(`SELECT id, room_id, role, name FROM members WHERE room_id = ? AND role = ?`).all(roomId, role);
}

export function createMember({ room_id, role, name }) {
  const cleanName = String(name || '').trim().slice(0, 20);
  if (!cleanName) return { error: '请填写成员名字' };

  const duplicate = db.prepare(`
    SELECT id FROM members WHERE room_id = ? AND LOWER(name) = LOWER(?)
  `).get(room_id, cleanName);
  if (duplicate) {
    return { error: `该房间内已存在同名成员「${cleanName}」` };
  }

  const now = Date.now();
  const id = `m_${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(`
    INSERT INTO members (id, room_id, role, name, password_hash, state, today_focus, created_at, updated_at)
    VALUES (?, ?, ?, ?, '', 'working', '', ?, ?)
  `).run(id, room_id, role, cleanName, now, now);

  const latestAct = db.prepare(`SELECT COALESCE(MAX(id), 0) AS max_id FROM activities WHERE room_id = ?`).get(room_id);
  db.prepare(`
    INSERT OR IGNORE INTO member_read_cursors (member_id, last_read_activity_id)
    VALUES (?, ?)
  `).run(id, Number(latestAct?.max_id || 0));

  return { member: getMemberById(id) };
}

export function findOrCreateMember({ room_id, role, name }) {
  const roleLabel = ROLE_MAP[role].label;
  const cleanName = String(name || '').trim().slice(0, 20) || roleLabel;

  const existing = db.prepare(`
    SELECT id, role, name FROM members WHERE room_id = ? AND LOWER(name) = LOWER(?)
  `).get(room_id, cleanName);
  if (existing) {
    if (existing.role !== role) {
      return {
        error: `昵称「${existing.name}」已属于${ROLE_MAP[existing.role]?.label || existing.role}，请选择对应职能或换个昵称`
      };
    }
    return { member: getMemberById(existing.id), created: false };
  }

  const created = createMember({ room_id, role, name: cleanName });
  if (created.error) return created;
  return { member: created.member, created: true };
}

export function updateMemberProfile(memberId, { name, state, today_focus }) {
  const existing = getMemberById(memberId);
  if (!existing) return null;

  const now = Date.now();
  const nextName = name !== undefined ? (String(name).trim().slice(0, 20) || existing.name) : existing.name;
  if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
    const dup = db.prepare(`
      SELECT id FROM members WHERE room_id = ? AND LOWER(name) = LOWER(?) AND id != ?
    `).get(existing.room_id, nextName, memberId);
    if (dup) return { error: `称呼「${nextName}」已被房间内其他成员使用` };
  }
  const nextState = state !== undefined ? state : existing.state;
  const nextFocus = today_focus !== undefined ? String(today_focus).trim().slice(0, 120) : existing.today_focus;

  db.prepare(`
    UPDATE members
    SET name = ?, state = ?, today_focus = ?, updated_at = ?
    WHERE id = ?
  `).run(nextName, nextState, nextFocus, now, memberId);

  const otherIds = listMembers(existing.room_id).filter((m) => m.id !== memberId).map((m) => m.id);
  const activity = recordActivity({
    room_id: existing.room_id,
    actor_id: memberId,
    actor_role: existing.role,
    actor_name: nextName,
    action: 'status_updated',
    card_id: null,
    card_title: null,
    target_member_ids: nextState === 'blocked' ? otherIds : [],
    summary: `${nextName} 更新了今日在做：${nextFocus || '（暂无填写）'}`
  });

  return { member: getMemberById(memberId), activity };
}

export function parseMentionedMemberIds(roomId, text) {
  if (!text) return [];
  const members = listMembers(roomId);
  const found = new Set();

  if (text.includes('@全体') || text.includes('@所有人') || /@all\b/i.test(text)) {
    for (const m of members) found.add(m.id);
    return [...found];
  }

  for (const r of ROLES) {
    if (text.includes(`@${r.label}`)) {
      for (const m of members) {
        if (m.role === r.id) found.add(m.id);
      }
    }
  }

  for (const m of members) {
    if (m.name && text.includes(`@${m.name}`)) {
      found.add(m.id);
    }
  }

  return [...found];
}

// ========== Cards (Room-scoped) ==========
function getMemberNameMap(roomId) {
  const rows = db.prepare(`SELECT id, role, name FROM members WHERE room_id = ?`).all(roomId);
  return Object.fromEntries(rows.map((m) => [m.id, m]));
}

function hydrateCardRow(row, memberMap = null) {
  if (!row) return null;
  const membersById = memberMap || getMemberNameMap(row.room_id);
  const cover = db.prepare(`
    SELECT stored_name, filename FROM attachments
    WHERE card_id = ? AND mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
    ORDER BY id DESC LIMIT 1
  `).get(row.id);

  const counts = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM comments WHERE card_id = ?) AS comment_count,
      (SELECT COUNT(*) FROM attachments WHERE card_id = ?) AS attachment_count
  `).get(row.id, row.id);

  const mentionRows = db.prepare(`
    SELECT mentions FROM comments WHERE card_id = ? AND mentions != '[]'
  `).all(row.id);
  const mentionedSet = new Set();
  for (const mr of mentionRows) {
    for (const id of safeParseJsonArray(mr.mentions)) {
      mentionedSet.add(id);
    }
  }

  const creator = membersById[row.creator_id];
  const assignee = row.assignee_id ? membersById[row.assignee_id] : null;

  return {
    id: row.id,
    room_id: row.room_id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    creator_id: row.creator_id,
    creator_role: row.creator_role,
    creator_name: creator?.name || ROLE_MAP[row.creator_role]?.label || row.creator_role,
    assignee_id: row.assignee_id || null,
    assignee_role: row.assignee_role,
    assignee_name: assignee ? assignee.name : null,
    is_pool: !row.assignee_id,
    is_blocked: Boolean(row.is_blocked),
    blocker_note: row.blocker_note,
    position: row.position,
    created_at: row.created_at,
    updated_at: row.updated_at,
    comment_count: counts.comment_count,
    attachment_count: counts.attachment_count,
    mentioned_member_ids: [...mentionedSet],
    cover_url: cover ? `/uploads/${cover.stored_name}` : null
  };
}

export function listCards(roomId) {
  const memberMap = getMemberNameMap(roomId);
  const rows = db.prepare(`
    SELECT * FROM cards
    WHERE room_id = ?
    ORDER BY position ASC, updated_at DESC, id DESC
  `).all(roomId);
  return rows.map((r) => hydrateCardRow(r, memberMap));
}

export function getCardAccessInfo(cardId) {
  return db.prepare(`
    SELECT id, room_id, creator_id, creator_role, assignee_id, assignee_role, status
    FROM cards
    WHERE id = ?
  `).get(cardId) || null;
}

export function getAttachmentOwnerInfo(attachmentId) {
  return db.prepare(`
    SELECT c.room_id, c.assignee_id, c.assignee_role, c.status
    FROM attachments a
    JOIN cards c ON c.id = a.card_id
    WHERE a.id = ?
  `).get(attachmentId) || null;
}

export function getAttachmentByStoredName(storedName) {
  return db.prepare(`
    SELECT id, card_id, filename, stored_name, mime_type, size
    FROM attachments
    WHERE stored_name = ?
    LIMIT 1
  `).get(storedName) || null;
}

export function getCardDetail(cardId) {
  const row = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!row) return null;
  const card = hydrateCardRow(row);
  const comments = db.prepare(`
    SELECT id, card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at
    FROM comments
    WHERE card_id = ?
    ORDER BY id ASC
  `).all(cardId).map((c) => ({
    ...c,
    mentions: safeParseJsonArray(c.mentions)
  }));

  const attachments = db.prepare(`
    SELECT id, card_id, uploader_id, uploader_role, uploader_name, filename, stored_name, mime_type, size, created_at
    FROM attachments
    WHERE card_id = ?
    ORDER BY id DESC
  `).all(cardId).map((a) => ({
    ...a,
    is_image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(a.mime_type),
    is_video: ['video/mp4', 'video/webm'].includes(a.mime_type),
    is_audio: ['audio/mpeg', 'audio/wav', 'audio/ogg'].includes(a.mime_type),
    url: `/uploads/${a.stored_name}`
  }));

  const history = db.prepare(`
    SELECT id, actor_id, actor_role, actor_name, action, summary, created_at
    FROM activities
    WHERE card_id = ?
    ORDER BY id ASC
  `).all(cardId);

  return { ...card, comments, attachments, history };
}

export function createCard({
  title,
  description = '',
  status = 'todo',
  priority = 'normal',
  assignee_role,
  assignee_id = null,
  is_blocked = false,
  blocker_note = ''
}, actor) {
  const now = Date.now();
  const maxPosRow = db.prepare(`SELECT COALESCE(MAX(position), 0) AS max_pos FROM cards WHERE room_id = ? AND status = ?`).get(actor.room_id, status);
  const nextPos = Number(maxPosRow.max_pos || 0) + 100;

  const res = db.prepare(`
    INSERT INTO cards (
      room_id, title, description, status, priority,
      creator_id, creator_role, assignee_id, assignee_role,
      is_blocked, blocker_note, position, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    actor.room_id,
    title.trim(),
    String(description || '').trim(),
    status,
    priority,
    actor.id,
    actor.role,
    assignee_id || null,
    assignee_role,
    is_blocked ? 1 : 0,
    String(blocker_note || '').trim(),
    nextPos,
    now,
    now
  );

  const cardId = Number(res.lastInsertRowid);
  const targets = new Set(parseMentionedMemberIds(actor.room_id, `${title} ${description}`));
  let targetLabel = '';
  if (assignee_id) {
    if (assignee_id !== actor.id) targets.add(assignee_id);
    targetLabel = getMemberById(assignee_id)?.name || ROLE_MAP[assignee_role].label;
  } else {
    for (const m of getMembersByRole(actor.room_id, assignee_role)) {
      if (m.id !== actor.id) targets.add(m.id);
    }
    targetLabel = `${ROLE_MAP[assignee_role].label}组（待认领）`;
  }
  targets.delete(actor.id);

  const summary = assignee_id === actor.id
    ? `${actor.name} 新建了任务「${title.trim()}」`
    : `${actor.name} 派发了任务「${title.trim()}」给 ${targetLabel}`;

  const activity = recordActivity({
    room_id: actor.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: 'card_created',
    card_id: cardId,
    card_title: title.trim(),
    target_member_ids: [...targets],
    summary
  });

  return { card: getCardDetail(cardId), activity };
}

export function updateCard(cardId, patch, actor) {
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!existing) return null;

  const now = Date.now();
  const nextTitle = patch.title !== undefined ? String(patch.title).trim() : existing.title;
  const nextDesc = patch.description !== undefined ? String(patch.description).trim() : existing.description;
  const nextPriority = patch.priority !== undefined ? patch.priority : existing.priority;
  const nextBlocked = patch.is_blocked !== undefined ? (patch.is_blocked ? 1 : 0) : existing.is_blocked;
  const nextBlockerNote = patch.blocker_note !== undefined ? String(patch.blocker_note).trim() : existing.blocker_note;

  db.prepare(`
    UPDATE cards SET
      title = ?, description = ?, priority = ?,
      is_blocked = ?, blocker_note = ?, updated_at = ?
    WHERE id = ?
  `).run(nextTitle, nextDesc, nextPriority, nextBlocked, nextBlockerNote, now, cardId);

  let activity = null;
  if (nextBlocked !== existing.is_blocked) {
    const targets = new Set();
    if (nextBlocked) {
      if (existing.creator_id !== actor.id) targets.add(existing.creator_id);
      for (const m of listMembers(existing.room_id)) {
        if (m.id !== actor.id) targets.add(m.id);
      }
    }
    activity = recordActivity({
      room_id: existing.room_id,
      actor_id: actor.id,
      actor_role: actor.role,
      actor_name: actor.name,
      action: 'blocker_toggled',
      card_id: cardId,
      card_title: nextTitle,
      target_member_ids: [...targets],
      summary: nextBlocked
        ? `${actor.name} 将「${nextTitle}」标记为卡点${nextBlockerNote ? `（${nextBlockerNote}）` : ''}`
        : `${actor.name} 解除了「${nextTitle}」的卡点标记`
    });
  } else if (nextTitle !== existing.title || nextDesc !== existing.description || nextPriority !== existing.priority) {
    const changes = [];
    if (nextTitle !== existing.title) changes.push('标题');
    if (nextDesc !== existing.description) changes.push('说明');
    if (nextPriority !== existing.priority) {
      const pLabel = { urgent: '紧急', high: '重要', normal: '常规' };
      changes.push(`优先级 ${pLabel[existing.priority] || existing.priority} → ${pLabel[nextPriority] || nextPriority}`);
    }
    activity = recordActivity({
      room_id: existing.room_id,
      actor_id: actor.id,
      actor_role: actor.role,
      actor_name: actor.name,
      action: 'card_updated',
      card_id: cardId,
      card_title: nextTitle,
      target_member_ids: [],
      summary: `${actor.name} 更新了「${nextTitle}」（${changes.join('、')}）`
    });
  }

  return { card: getCardDetail(cardId), activity };
}

export function acceptCard(cardId, actor) {
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!existing) return null;

  const now = Date.now();
  const updateRes = db.prepare(`
    UPDATE cards
    SET assignee_id = ?, status = 'in_progress', updated_at = ?
    WHERE id = ?
      AND room_id = ?
      AND status = 'todo'
      AND assignee_role = ?
      AND (assignee_id IS NULL OR assignee_id = ?)
  `).run(actor.id, now, cardId, actor.room_id, actor.role, actor.id);

  if (updateRes.changes === 0) {
    return { conflict: true };
  }

  const wasPool = !existing.assignee_id;
  db.prepare(`
    INSERT INTO comments (card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at)
    VALUES (?, ?, ?, ?, 'system', ?, '[]', NULL, ?)
  `).run(
    cardId,
    actor.id,
    actor.role,
    actor.name,
    wasPool ? `已认领并接取任务，进入进行中` : `已确认接取任务，进入进行中`,
    now
  );

  const targets = existing.creator_id !== actor.id ? [existing.creator_id] : [];
  const activity = recordActivity({
    room_id: existing.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: 'card_accepted',
    card_id: cardId,
    card_title: existing.title,
    target_member_ids: targets,
    summary: `${actor.name} 已${wasPool ? '认领' : '接取'}「${existing.title}」，进入进行中`
  });

  return { card: getCardDetail(cardId), activity };
}

export function deliverCard(cardId, { note = '' }, actor) {
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!existing) return null;

  const now = Date.now();
  const cleanNote = String(note || '').trim();
  const isSelfCreated = existing.creator_id === actor.id;
  const nextStatus = isSelfCreated ? 'done' : 'review';

  db.prepare(`
    UPDATE cards SET status = ?, is_blocked = 0, blocker_note = '', updated_at = ?
    WHERE id = ?
  `).run(nextStatus, now, cardId);

  const creatorName = getMemberById(existing.creator_id)?.name || ROLE_MAP[existing.creator_role]?.label || existing.creator_role;
  const commentText = isSelfCreated
    ? `已完成任务${cleanNote ? `：${cleanNote}` : ''}`
    : `已完成并交付给 @${creatorName} 验收${cleanNote ? `\n交付说明：${cleanNote}` : ''}`;

  const mentions = isSelfCreated ? [] : [...new Set([existing.creator_id, ...parseMentionedMemberIds(existing.room_id, cleanNote)])];
  db.prepare(`
    INSERT INTO comments (card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at)
    VALUES (?, ?, ?, ?, 'handoff', ?, ?, NULL, ?)
  `).run(cardId, actor.id, actor.role, actor.name, commentText, JSON.stringify(mentions), now);

  const activity = recordActivity({
    room_id: existing.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: isSelfCreated ? 'card_completed' : 'card_delivered',
    card_id: cardId,
    card_title: existing.title,
    target_member_ids: isSelfCreated ? [] : [existing.creator_id],
    summary: isSelfCreated
      ? `${actor.name} 完成了「${existing.title}」`
      : `${actor.name} 已交付「${existing.title}」，请 ${creatorName} 验收${cleanNote ? `：${cleanNote.slice(0, 40)}` : ''}`
  });

  return { card: getCardDetail(cardId), activity };
}

export function reviewCard(cardId, { decision, note = '' }, actor) {
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!existing) return null;

  const now = Date.now();
  const cleanNote = String(note || '').trim();
  const approved = decision === 'approve';
  const nextStatus = approved ? 'done' : 'in_progress';
  const assigneeName = (existing.assignee_id && getMemberById(existing.assignee_id)?.name)
    || ROLE_MAP[existing.assignee_role]?.label || existing.assignee_role;

  db.prepare(`
    UPDATE cards SET status = ?, updated_at = ?
    WHERE id = ?
  `).run(nextStatus, now, cardId);

  const commentText = approved
    ? `验收通过，确认完成${cleanNote ? `：${cleanNote}` : ''}`
    : `退回 @${assigneeName} 修改${cleanNote ? `\n修改意见：${cleanNote}` : ''}`;

  const mentions = approved
    ? []
    : [...new Set([...(existing.assignee_id ? [existing.assignee_id] : []), ...parseMentionedMemberIds(existing.room_id, cleanNote)])];

  db.prepare(`
    INSERT INTO comments (card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at)
    VALUES (?, ?, ?, ?, 'handoff', ?, ?, NULL, ?)
  `).run(cardId, actor.id, actor.role, actor.name, commentText, JSON.stringify(mentions), now);

  const targets = existing.assignee_id && existing.assignee_id !== actor.id ? [existing.assignee_id] : [];
  const activity = recordActivity({
    room_id: existing.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: approved ? 'card_approved' : 'card_rejected',
    card_id: cardId,
    card_title: existing.title,
    target_member_ids: targets,
    summary: approved
      ? `${actor.name} 验收通过了「${existing.title}」`
      : `${actor.name} 退回了「${existing.title}」请 ${assigneeName} 修改${cleanNote ? `：${cleanNote.slice(0, 40)}` : ''}`
  });

  return { card: getCardDetail(cardId), activity };
}

export function handoffCard(cardId, { to_role, to_member_id = null, note = '' }, actor) {
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!existing) return null;

  const now = Date.now();
  const cleanNote = String(note || '').trim();
  const nextStatus = to_member_id === actor.id ? existing.status : 'todo';

  db.prepare(`
    UPDATE cards SET assignee_role = ?, assignee_id = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(to_role, to_member_id || null, nextStatus, now, cardId);

  const targetMember = to_member_id ? getMemberById(to_member_id) : null;
  const targetLabel = targetMember ? targetMember.name : `${ROLE_MAP[to_role].label}组（待认领）`;
  const content = `转派给 @${targetLabel}${cleanNote ? `\n转派说明：${cleanNote}` : ''}`;

  const mentions = new Set(parseMentionedMemberIds(existing.room_id, cleanNote));
  if (to_member_id) {
    mentions.add(to_member_id);
  } else {
    for (const m of getMembersByRole(existing.room_id, to_role)) mentions.add(m.id);
  }

  db.prepare(`
    INSERT INTO comments (card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at)
    VALUES (?, ?, ?, ?, 'handoff', ?, ?, NULL, ?)
  `).run(cardId, actor.id, actor.role, actor.name, content, JSON.stringify([...mentions]), now);

  const notifyIds = [...mentions].filter((id) => id !== actor.id);
  const activity = recordActivity({
    room_id: existing.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: 'card_handoff',
    card_id: cardId,
    card_title: existing.title,
    target_member_ids: notifyIds,
    summary: `${actor.name} 将「${existing.title}」转派给了 ${targetLabel}${cleanNote ? `：${cleanNote.slice(0, 40)}` : ''}`
  });

  return { card: getCardDetail(cardId), activity };
}

export function deleteCard(cardId, actor) {
  const existing = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!existing) return null;

  const attachments = db.prepare(`SELECT stored_name FROM attachments WHERE card_id = ?`).all(cardId);
  db.prepare(`DELETE FROM cards WHERE id = ?`).run(cardId);

  for (const a of attachments) {
    try {
      fs.unlinkSync(`${UPLOAD_DIR}/${a.stored_name}`);
    } catch {}
  }

  const activity = recordActivity({
    room_id: existing.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: 'card_deleted',
    card_id: null,
    card_title: existing.title,
    target_member_ids: [],
    summary: `${actor.name} 撤回/删除了任务「${existing.title}」`
  });

  return { deletedId: cardId, activity };
}

export function addComment(cardId, { content, image_url = null }, actor) {
  const card = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!card) return null;

  const cleanContent = String(content || '').trim();
  const now = Date.now();
  const mentions = parseMentionedMemberIds(card.room_id, cleanContent);

  const res = db.prepare(`
    INSERT INTO comments (card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at)
    VALUES (?, ?, ?, ?, 'comment', ?, ?, ?, ?)
  `).run(
    cardId,
    actor.id,
    actor.role,
    actor.name,
    cleanContent || (image_url ? '[图片]' : ''),
    JSON.stringify(mentions),
    image_url,
    now
  );

  db.prepare(`UPDATE cards SET updated_at = ? WHERE id = ?`).run(now, cardId);

  const targets = new Set(mentions);
  if (card.assignee_id && card.assignee_id !== actor.id) targets.add(card.assignee_id);
  if (card.creator_id !== actor.id) targets.add(card.creator_id);
  targets.delete(actor.id);

  const activity = recordActivity({
    room_id: card.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: 'comment_added',
    card_id: cardId,
    card_title: card.title,
    target_member_ids: [...targets],
    summary: `${actor.name} 评论了「${card.title}」：${(cleanContent || '[附带图片]').slice(0, 48)}`
  });

  const comment = {
    id: Number(res.lastInsertRowid),
    card_id: cardId,
    author_id: actor.id,
    author_role: actor.role,
    author_name: actor.name,
    kind: 'comment',
    content: cleanContent || (image_url ? '[图片]' : ''),
    mentions,
    image_url,
    created_at: now
  };

  return { comment, card: getCardDetail(cardId), activity };
}

export function addAttachment(cardId, { filename, stored_name, mime_type, size }, actor) {
  const card = db.prepare(`SELECT * FROM cards WHERE id = ?`).get(cardId);
  if (!card) return null;

  const now = Date.now();
  const res = db.prepare(`
    INSERT INTO attachments (card_id, uploader_id, uploader_role, uploader_name, filename, stored_name, mime_type, size, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(cardId, actor.id, actor.role, actor.name, filename, stored_name, mime_type, size, now);

  db.prepare(`UPDATE cards SET updated_at = ? WHERE id = ?`).run(now, cardId);

  const targets = new Set();
  if (card.creator_id !== actor.id) targets.add(card.creator_id);

  const activity = recordActivity({
    room_id: card.room_id,
    actor_id: actor.id,
    actor_role: actor.role,
    actor_name: actor.name,
    action: 'attachment_added',
    card_id: cardId,
    card_title: card.title,
    target_member_ids: [...targets],
    summary: `${actor.name} 给「${card.title}」上传了附件（${filename}）`
  });

  return {
    attachment: {
      id: Number(res.lastInsertRowid),
      card_id: cardId,
      uploader_id: actor.id,
      uploader_role: actor.role,
      uploader_name: actor.name,
      filename,
      stored_name,
      mime_type,
      size,
      created_at: now,
      is_image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime_type),
      is_video: ['video/mp4', 'video/webm'].includes(mime_type),
      is_audio: ['audio/mpeg', 'audio/wav', 'audio/ogg'].includes(mime_type),
      url: `/uploads/${stored_name}`
    },
    card: getCardDetail(cardId),
    activity
  };
}

export function deleteAttachment(attachmentId) {
  const att = db.prepare(`SELECT * FROM attachments WHERE id = ?`).get(attachmentId);
  if (!att) return null;

  db.prepare(`DELETE FROM attachments WHERE id = ?`).run(attachmentId);
  try {
    fs.unlinkSync(`${UPLOAD_DIR}/${att.stored_name}`);
  } catch {}
  return { card_id: att.card_id, card: getCardDetail(att.card_id) };
}

export function recordActivity({ room_id, actor_id, actor_role, actor_name, action, card_id, card_title, target_member_ids = [], summary }) {
  const now = Date.now();
  const uniqueTargets = [...new Set(target_member_ids)];
  const res = db.prepare(`
    INSERT INTO activities (room_id, actor_id, actor_role, actor_name, action, card_id, card_title, target_member_ids, summary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    room_id,
    actor_id,
    actor_role,
    actor_name,
    action,
    card_id,
    card_title,
    JSON.stringify(uniqueTargets),
    summary,
    now
  );

  return {
    id: Number(res.lastInsertRowid),
    room_id,
    actor_id,
    actor_role,
    actor_name,
    action,
    card_id,
    card_title,
    target_member_ids: uniqueTargets,
    summary,
    created_at: now
  };
}

export function listActivities(roomId, limit = 50) {
  const rows = db.prepare(`
    SELECT id, room_id, actor_id, actor_role, actor_name, action, card_id, card_title, target_member_ids, summary, created_at
    FROM activities
    WHERE room_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(roomId, limit);
  return rows.map((r) => ({
    ...r,
    target_member_ids: safeParseJsonArray(r.target_member_ids)
  }));
}

export function getNotificationSummary(roomId, memberId) {
  const cursorRow = db.prepare(`SELECT last_read_activity_id FROM member_read_cursors WHERE member_id = ?`).get(memberId);
  const lastReadId = Number(cursorRow?.last_read_activity_id || 0);
  const recent = listActivities(roomId, 80);
  const unread = recent.filter(
    (a) => a.id > lastReadId && a.actor_id !== memberId && a.target_member_ids.includes(memberId)
  );
  return {
    last_read_activity_id: lastReadId,
    unread_count: unread.length,
    unread_items: unread
  };
}

export function markNotificationsRead(roomId, memberId) {
  const latest = db.prepare(`SELECT COALESCE(MAX(id), 0) AS max_id FROM activities WHERE room_id = ?`).get(roomId);
  const maxId = Number(latest?.max_id || 0);
  db.prepare(`
    INSERT INTO member_read_cursors (member_id, last_read_activity_id)
    VALUES (?, ?)
    ON CONFLICT(member_id) DO UPDATE SET last_read_activity_id = excluded.last_read_activity_id
  `).run(memberId, maxId);
  return { last_read_activity_id: maxId, unread_count: 0 };
}

// ========== Team Group Chat & Private DM (Room-scoped) ==========
export function parseChatChannel(roomId, channel) {
  if (channel === 'group') {
    return { channel: 'group', kind: 'group', memberIds: listMembers(roomId).map((m) => m.id) };
  }
  const m = String(channel || '').match(/^dm:([a-zA-Z0-9_]+):([a-zA-Z0-9_]+)$/);
  if (!m) return null;
  const [, a, b] = m;
  if (a === b) return null;
  const ma = getMemberById(a);
  const mb = getMemberById(b);
  if (!ma || !mb || ma.room_id !== roomId || mb.room_id !== roomId) return null;
  const sorted = [a, b].sort();
  return { channel: `dm:${sorted[0]}:${sorted[1]}`, kind: 'dm', memberIds: sorted };
}

export function canAccessChatChannel(roomId, memberId, channel) {
  const parsed = parseChatChannel(roomId, channel);
  if (!parsed) return null;
  if (!parsed.memberIds.includes(memberId)) return null;
  return parsed;
}

export function getAccessibleChannelsForMember(roomId, memberId) {
  const channels = ['group'];
  for (const m of listMembers(roomId)) {
    if (m.id !== memberId) {
      const sorted = [memberId, m.id].sort();
      channels.push(`dm:${sorted[0]}:${sorted[1]}`);
    }
  }
  return channels;
}

export function listChatMessages(roomId, channel, limit = 150) {
  const rows = db.prepare(`
    SELECT id, room_id, channel, sender_id, sender_role, sender_name, content, image_url, created_at
    FROM chat_messages
    WHERE room_id = ? AND channel = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(roomId, channel, limit);
  return rows.reverse();
}

export function markChatRead(roomId, memberId, channel) {
  const latest = db.prepare(`
    SELECT COALESCE(MAX(id), 0) AS max_id FROM chat_messages WHERE room_id = ? AND channel = ?
  `).get(roomId, channel);
  const maxId = Number(latest?.max_id || 0);
  db.prepare(`
    INSERT INTO member_chat_cursors (member_id, channel, last_read_message_id)
    VALUES (?, ?, ?)
    ON CONFLICT(member_id, channel) DO UPDATE SET last_read_message_id = excluded.last_read_message_id
  `).run(memberId, channel, maxId);
  return maxId;
}

export function addChatMessage({ room_id, channel, content = '', image_url = null }, actor) {
  const now = Date.now();
  const cleanContent = String(content || '').trim();
  const res = db.prepare(`
    INSERT INTO chat_messages (room_id, channel, sender_id, sender_role, sender_name, content, image_url, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(room_id, channel, actor.id, actor.role, actor.name, cleanContent, image_url, now);

  const id = Number(res.lastInsertRowid);
  markChatRead(room_id, actor.id, channel);

  return {
    id,
    room_id,
    channel,
    sender_id: actor.id,
    sender_role: actor.role,
    sender_name: actor.name,
    content: cleanContent,
    image_url,
    created_at: now
  };
}

export function getChatUnreadSummary(roomId, memberId) {
  const channels = getAccessibleChannelsForMember(roomId, memberId);
  const byChannel = {};
  let total = 0;

  const cursorStmt = db.prepare(`SELECT last_read_message_id FROM member_chat_cursors WHERE member_id = ? AND channel = ?`);
  const countStmt = db.prepare(`
    SELECT COUNT(*) AS cnt FROM chat_messages
    WHERE room_id = ? AND channel = ? AND id > ? AND sender_id != ?
  `);

  for (const ch of channels) {
    const cursorRow = cursorStmt.get(memberId, ch);
    const lastRead = Number(cursorRow?.last_read_message_id || 0);
    const cnt = Number(countStmt.get(roomId, ch, lastRead, memberId)?.cnt || 0);
    byChannel[ch] = cnt;
    total += cnt;
  }

  return { byChannel, total };
}

export function exportRoomData(roomId) {
  const room = db.prepare(`
    SELECT id, name, created_at, updated_at
    FROM rooms
    WHERE id = ?
  `).get(String(roomId || ''));
  if (!room) return null;

  const members = db.prepare(`
    SELECT id, room_id, role, name, state, today_focus, created_at, updated_at
    FROM members
    WHERE room_id = ?
    ORDER BY created_at ASC, id ASC
  `).all(room.id);

  const cardsRaw = db.prepare(`
    SELECT id, room_id, title, description, status, priority, creator_id, creator_role,
           assignee_id, assignee_role, is_blocked, blocker_note, position, created_at, updated_at
    FROM cards
    WHERE room_id = ?
    ORDER BY id ASC
  `).all(room.id);

  const commentsStmt = db.prepare(`
    SELECT id, card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at
    FROM comments
    WHERE card_id = ?
    ORDER BY id ASC
  `);
  const attachmentsStmt = db.prepare(`
    SELECT id, card_id, uploader_id, uploader_role, uploader_name, filename, stored_name, mime_type, size, created_at
    FROM attachments
    WHERE card_id = ?
    ORDER BY id ASC
  `);

  const cards = cardsRaw.map((c) => ({
    ...c,
    is_blocked: Boolean(c.is_blocked),
    comments: commentsStmt.all(c.id).map((cm) => ({
      ...cm,
      mentions: safeParseJsonArray(cm.mentions)
    })),
    attachments: attachmentsStmt.all(c.id).map((a) => ({
      ...a,
      url: `/uploads/${a.stored_name}`
    }))
  }));

  const activities = db.prepare(`
    SELECT id, room_id, actor_id, actor_role, actor_name, action, card_id, card_title,
           target_member_ids, summary, created_at
    FROM activities
    WHERE room_id = ?
    ORDER BY id ASC
  `).all(room.id).map((a) => ({
    ...a,
    target_member_ids: safeParseJsonArray(a.target_member_ids)
  }));

  const chatMessages = db.prepare(`
    SELECT id, room_id, channel, sender_id, sender_role, sender_name, content, image_url, created_at
    FROM chat_messages
    WHERE room_id = ?
    ORDER BY id ASC
  `).all(room.id);

  return {
    exported_at: new Date().toISOString(),
    version: 1,
    room,
    members,
    cards,
    activities,
    chat_messages: chatMessages
  };
}

function safeParseJsonArray(str) {
  try {
    const parsed = JSON.parse(str || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
