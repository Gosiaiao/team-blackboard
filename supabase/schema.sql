-- =====================================================================
-- 需求黑板 (Team Blackboard // BYO Supabase) 一键初始化 SQL 脚本
-- 用法：在你的 Supabase 项目 -> SQL Editor 中粘贴全部内容并点击 Run（支持重复执行）
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. 核心数据表
CREATE TABLE IF NOT EXISTS bb_rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  passcode TEXT NOT NULL,
  admin_key_hash TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_members (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES bb_rooms(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  email_notify BOOLEAN NOT NULL DEFAULT FALSE,
  state TEXT NOT NULL DEFAULT 'working',
  today_focus TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_cards (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES bb_rooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'normal',
  creator_id TEXT NOT NULL,
  creator_role TEXT NOT NULL,
  assignee_id TEXT,
  assignee_role TEXT NOT NULL,
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  blocker_note TEXT NOT NULL DEFAULT '',
  position DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_comments (
  id BIGSERIAL PRIMARY KEY,
  card_id BIGINT NOT NULL REFERENCES bb_cards(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL,
  author_role TEXT NOT NULL,
  author_name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comment',
  content TEXT NOT NULL,
  mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
  image_url TEXT,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_attachments (
  id BIGSERIAL PRIMARY KEY,
  card_id BIGINT NOT NULL REFERENCES bb_cards(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL,
  uploader_role TEXT NOT NULL,
  uploader_name TEXT NOT NULL,
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size BIGINT NOT NULL,
  url TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_activities (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES bb_rooms(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  card_id BIGINT,
  card_title TEXT,
  target_member_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_member_read_cursors (
  member_id TEXT PRIMARY KEY REFERENCES bb_members(id) ON DELETE CASCADE,
  last_read_activity_id BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bb_chat_messages (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES bb_rooms(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_member_chat_cursors (
  member_id TEXT NOT NULL REFERENCES bb_members(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  last_read_message_id BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, channel)
);

CREATE TABLE IF NOT EXISTS bb_sessions (
  token TEXT PRIMARY KEY,
  kind TEXT NOT NULL, -- 'member' | 'room_admin'
  room_id TEXT NOT NULL REFERENCES bb_rooms(id) ON DELETE CASCADE,
  member_id TEXT,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS bb_realtime_events (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  channel TEXT,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bb_members_room ON bb_members(room_id);
CREATE INDEX IF NOT EXISTS idx_bb_cards_room ON bb_cards(room_id);
CREATE INDEX IF NOT EXISTS idx_bb_activities_room ON bb_activities(room_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_bb_chat_room_channel ON bb_chat_messages(room_id, channel, id DESC);
CREATE INDEX IF NOT EXISTS idx_bb_rt_room ON bb_realtime_events(room_id, id DESC);

-- 2. RLS 隔离：所有业务表禁止 anon 直读直写，统一走下方 SECURITY DEFINER RPC
ALTER TABLE bb_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_member_read_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_member_chat_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bb_realtime_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bb_rt_read_anon ON bb_realtime_events;
CREATE POLICY bb_rt_read_anon ON bb_realtime_events FOR SELECT TO anon, authenticated USING (true);

-- 3. 启用 Realtime 广播表
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE bb_realtime_events;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- 4. 初始化附件存储桶 bb-uploads
INSERT INTO storage.buckets (id, name, public)
VALUES ('bb-uploads', 'bb-uploads', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS bb_uploads_select ON storage.objects;
DROP POLICY IF EXISTS bb_uploads_insert ON storage.objects;
DROP POLICY IF EXISTS bb_uploads_delete ON storage.objects;
CREATE POLICY bb_uploads_select ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'bb-uploads');
CREATE POLICY bb_uploads_insert ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'bb-uploads');
CREATE POLICY bb_uploads_delete ON storage.objects FOR DELETE TO anon, authenticated USING (bucket_id = 'bb-uploads');

-- 5. 内部辅助函数
CREATE OR REPLACE FUNCTION bb_now_ms() RETURNS BIGINT
LANGUAGE sql STABLE AS $$
  SELECT (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT;
$$;

CREATE OR REPLACE FUNCTION bb_role_label(p_role TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_role
    WHEN 'planner' THEN '策划'
    WHEN 'coder' THEN '程序'
    WHEN 'artist' THEN '美术'
    WHEN 'writer' THEN '文案'
    ELSE p_role
  END;
$$;

CREATE OR REPLACE FUNCTION bb_role_color(p_role TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_role
    WHEN 'planner' THEN '#f6d365'
    WHEN 'coder' THEN '#7dd3fc'
    WHEN 'artist' THEN '#fda4af'
    WHEN 'writer' THEN '#86efac'
    ELSE '#9ba8a3'
  END;
$$;

CREATE OR REPLACE FUNCTION bb_is_valid_role(p_role TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_role IN ('planner', 'coder', 'artist', 'writer');
$$;

CREATE OR REPLACE FUNCTION bb_emit_event(p_room_id TEXT, p_event_type TEXT, p_channel TEXT DEFAULT NULL) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_now BIGINT := bb_now_ms();
BEGIN
  INSERT INTO bb_realtime_events (room_id, event_type, channel, created_at)
  VALUES (p_room_id, p_event_type, p_channel, v_now);
  DELETE FROM bb_realtime_events WHERE created_at < v_now - 3600000;
END;
$$;

CREATE OR REPLACE FUNCTION bb_require_member(p_token TEXT) RETURNS bb_members
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_sess bb_sessions%ROWTYPE;
  v_member bb_members%ROWTYPE;
BEGIN
  SELECT * INTO v_sess FROM bb_sessions WHERE token = p_token AND kind = 'member';
  IF NOT FOUND THEN
    RAISE EXCEPTION '登录状态已失效，请重新登录房间' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_member FROM bb_members WHERE id = v_sess.member_id AND room_id = v_sess.room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '成员不存在或已被移出房间' USING ERRCODE = '28000';
  END IF;
  RETURN v_member;
END;
$$;

CREATE OR REPLACE FUNCTION bb_require_admin(p_token TEXT) RETURNS bb_rooms
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_sess bb_sessions%ROWTYPE;
  v_room bb_rooms%ROWTYPE;
BEGIN
  SELECT * INTO v_sess FROM bb_sessions WHERE token = p_token AND kind = 'room_admin';
  IF NOT FOUND THEN
    RAISE EXCEPTION '需要管理员权限，请先输入管理密钥登录' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_room FROM bb_rooms WHERE id = v_sess.room_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '未找到对应房间' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_room;
END;
$$;

CREATE OR REPLACE FUNCTION bb_parse_mentions(p_room_id TEXT, p_text TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_ids TEXT[] := ARRAY[]::TEXT[];
  v_m RECORD;
BEGIN
  IF COALESCE(p_text, '') = '' THEN
    RETURN '[]'::jsonb;
  END IF;
  IF p_text LIKE '%@全体%' OR p_text LIKE '%@所有人%' OR lower(p_text) ~ '@all\M' THEN
    SELECT COALESCE(array_agg(id), ARRAY[]::TEXT[]) INTO v_ids FROM bb_members WHERE room_id = p_room_id;
    RETURN to_jsonb(v_ids);
  END IF;
  FOR v_m IN SELECT id, role, name FROM bb_members WHERE room_id = p_room_id LOOP
    IF p_text LIKE ('%@' || bb_role_label(v_m.role) || '%') OR (v_m.name <> '' AND p_text LIKE ('%@' || v_m.name || '%')) THEN
      v_ids := array_append(v_ids, v_m.id);
    END IF;
  END LOOP;
  RETURN to_jsonb(v_ids);
END;
$$;

CREATE OR REPLACE FUNCTION bb_record_activity(
  p_room_id TEXT, p_actor_id TEXT, p_actor_role TEXT, p_actor_name TEXT,
  p_action TEXT, p_card_id BIGINT, p_card_title TEXT, p_targets JSONB, p_summary TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_now BIGINT := bb_now_ms();
  v_row bb_activities%ROWTYPE;
BEGIN
  INSERT INTO bb_activities (
    room_id, actor_id, actor_role, actor_name, action, card_id, card_title, target_member_ids, summary, created_at
  ) VALUES (
    p_room_id, p_actor_id, p_actor_role, p_actor_name, p_action, p_card_id, p_card_title, COALESCE(p_targets, '[]'::jsonb), p_summary, v_now
  ) RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION bb_member_json(p_m bb_members) RETURNS JSONB
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'id', p_m.id,
    'room_id', p_m.room_id,
    'role', p_m.role,
    'role_label', bb_role_label(p_m.role),
    'color', bb_role_color(p_m.role),
    'name', p_m.name,
    'state', p_m.state,
    'today_focus', p_m.today_focus,
    'created_at', p_m.created_at,
    'updated_at', p_m.updated_at
  );
$$;

CREATE OR REPLACE FUNCTION bb_card_summary_json(p_card_id BIGINT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_c bb_cards%ROWTYPE;
  v_creator_name TEXT;
  v_assignee_name TEXT;
  v_cmt_cnt INT;
  v_att_cnt INT;
  v_mentions JSONB;
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT name INTO v_creator_name FROM bb_members WHERE id = v_c.creator_id;
  IF v_c.assignee_id IS NOT NULL THEN
    SELECT name INTO v_assignee_name FROM bb_members WHERE id = v_c.assignee_id;
  END IF;
  SELECT COUNT(*) INTO v_cmt_cnt FROM bb_comments WHERE card_id = v_c.id;
  SELECT COUNT(*) INTO v_att_cnt FROM bb_attachments WHERE card_id = v_c.id;
  SELECT COALESCE(jsonb_agg(DISTINCT elem), '[]'::jsonb) INTO v_mentions
  FROM bb_comments, jsonb_array_elements(mentions) elem
  WHERE card_id = v_c.id;

  RETURN jsonb_build_object(
    'id', v_c.id,
    'room_id', v_c.room_id,
    'title', v_c.title,
    'description', v_c.description,
    'status', v_c.status,
    'priority', v_c.priority,
    'creator_id', v_c.creator_id,
    'creator_role', v_c.creator_role,
    'creator_name', COALESCE(v_creator_name, bb_role_label(v_c.creator_role)),
    'assignee_id', v_c.assignee_id,
    'assignee_role', v_c.assignee_role,
    'assignee_name', CASE WHEN v_c.assignee_id IS NOT NULL THEN COALESCE(v_assignee_name, bb_role_label(v_c.assignee_role)) ELSE NULL END,
    'is_pool', (v_c.assignee_id IS NULL),
    'is_blocked', v_c.is_blocked,
    'blocker_note', v_c.blocker_note,
    'position', v_c.position,
    'created_at', v_c.created_at,
    'updated_at', v_c.updated_at,
    'comment_count', v_cmt_cnt,
    'attachment_count', v_att_cnt,
    'mentioned_member_ids', COALESCE(v_mentions, '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_card_detail_json(p_card_id BIGINT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_base JSONB := bb_card_summary_json(p_card_id);
  v_comments JSONB;
  v_attachments JSONB;
  v_history JSONB;
BEGIN
  IF v_base IS NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.id ASC), '[]'::jsonb) INTO v_comments
  FROM bb_comments c WHERE c.card_id = p_card_id;

  SELECT COALESCE(jsonb_agg(
    to_jsonb(a) || jsonb_build_object(
      'is_image', lower(a.mime_type) LIKE 'image/%',
      'is_video', lower(a.mime_type) IN ('video/mp4', 'video/webm'),
      'is_audio', lower(a.mime_type) IN ('audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/ogg')
    ) ORDER BY a.id ASC
  ), '[]'::jsonb) INTO v_attachments
  FROM bb_attachments a WHERE a.card_id = p_card_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(act) ORDER BY act.id ASC), '[]'::jsonb) INTO v_history
  FROM bb_activities act WHERE act.card_id = p_card_id;

  RETURN v_base || jsonb_build_object(
    'comments', v_comments,
    'attachments', v_attachments,
    'history', v_history
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_list_cards_json(p_room_id TEXT) RETURNS JSONB
LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions AS $$
  SELECT COALESCE(jsonb_agg(bb_card_summary_json(id) ORDER BY position ASC, updated_at DESC), '[]'::jsonb)
  FROM bb_cards WHERE room_id = p_room_id;
$$;

CREATE OR REPLACE FUNCTION bb_list_members_json(p_room_id TEXT) RETURNS JSONB
LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions AS $$
  SELECT COALESCE(jsonb_agg(bb_member_json(m) ORDER BY
    CASE m.role WHEN 'planner' THEN 0 WHEN 'coder' THEN 1 WHEN 'artist' THEN 2 WHEN 'writer' THEN 3 ELSE 9 END,
    m.created_at ASC, m.id ASC
  ), '[]'::jsonb)
  FROM bb_members m WHERE m.room_id = p_room_id;
$$;

CREATE OR REPLACE FUNCTION bb_admin_room_json(p_room_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE;
  v_members JSONB;
  v_card_cnt INT;
  v_active_cnt INT;
  v_chat_cnt INT;
BEGIN
  SELECT * INTO v_r FROM bb_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE status <> 'done') INTO v_card_cnt, v_active_cnt FROM bb_cards WHERE room_id = v_r.id;
  SELECT COUNT(*) INTO v_chat_cnt FROM bb_chat_messages WHERE room_id = v_r.id;
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id, 'room_id', m.room_id, 'role', m.role, 'role_label', bb_role_label(m.role),
      'name', m.name, 'state', m.state, 'today_focus', m.today_focus,
      'has_password', (m.password_hash <> ''), 'online', false, 'created_at', m.created_at
    ) ORDER BY CASE m.role WHEN 'planner' THEN 0 WHEN 'coder' THEN 1 WHEN 'artist' THEN 2 WHEN 'writer' THEN 3 ELSE 9 END, m.created_at ASC
  ), '[]'::jsonb) INTO v_members FROM bb_members m WHERE m.room_id = v_r.id;

  RETURN jsonb_build_object(
    'id', v_r.id, 'name', v_r.name, 'passcode', v_r.passcode,
    'has_admin_key', (v_r.admin_key_hash <> ''),
    'created_at', v_r.created_at, 'updated_at', v_r.updated_at,
    'card_count', v_card_cnt, 'active_card_count', v_active_cnt, 'chat_count', v_chat_cnt,
    'members', v_members
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_chat_unread_json(p_room_id TEXT, p_member_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_by JSONB := '{}'::jsonb;
  v_total INT := 0;
  v_cnt INT;
  v_last BIGINT;
  v_peer RECORD;
  v_ch TEXT;
BEGIN
  SELECT COALESCE(last_read_message_id, 0) INTO v_last FROM bb_member_chat_cursors WHERE member_id = p_member_id AND channel = 'group';
  SELECT COUNT(*) INTO v_cnt FROM bb_chat_messages WHERE room_id = p_room_id AND channel = 'group' AND id > COALESCE(v_last, 0) AND sender_id <> p_member_id;
  v_by := v_by || jsonb_build_object('group', v_cnt);
  v_total := v_total + v_cnt;

  FOR v_peer IN SELECT id FROM bb_members WHERE room_id = p_room_id AND id <> p_member_id LOOP
    v_ch := CASE WHEN p_member_id < v_peer.id THEN 'dm:' || p_member_id || ':' || v_peer.id ELSE 'dm:' || v_peer.id || ':' || p_member_id END;
    SELECT COALESCE(last_read_message_id, 0) INTO v_last FROM bb_member_chat_cursors WHERE member_id = p_member_id AND channel = v_ch;
    SELECT COUNT(*) INTO v_cnt FROM bb_chat_messages WHERE room_id = p_room_id AND channel = v_ch AND id > COALESCE(v_last, 0) AND sender_id <> p_member_id;
    v_by := v_by || jsonb_build_object(v_ch, v_cnt);
    v_total := v_total + v_cnt;
  END LOOP;
  RETURN jsonb_build_object('byChannel', v_by, 'total', v_total);
END;
$$;

-- 6. 公开与连接 RPC
CREATE OR REPLACE FUNCTION bb_ping() RETURNS JSONB
LANGUAGE sql SECURITY DEFINER SET search_path = public, extensions AS $$
  SELECT jsonb_build_object('ok', true, 'service', 'team-blackboard-supabase', 'version', '2.0');
$$;

CREATE OR REPLACE FUNCTION bb_lookup_room(p_room_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_clean TEXT := trim(COALESCE(p_room_id, ''));
  v_r bb_rooms%ROWTYPE;
  v_cnt INT;
  v_pass_cnt INT;
BEGIN
  IF v_clean = '' THEN
    RETURN jsonb_build_object('found', false);
  END IF;
  SELECT * INTO v_r FROM bb_rooms WHERE id = v_clean;
  IF FOUND THEN
    SELECT COUNT(*) INTO v_cnt FROM bb_members WHERE room_id = v_r.id;
    RETURN jsonb_build_object('found', true, 'matched_by', 'id', 'room', jsonb_build_object('id', v_r.id, 'name', v_r.name, 'member_count', v_cnt));
  END IF;
  IF length(v_clean) >= 4 THEN
    SELECT COUNT(*) INTO v_pass_cnt FROM bb_rooms WHERE passcode = v_clean;
    IF v_pass_cnt = 1 THEN
      SELECT * INTO v_r FROM bb_rooms WHERE passcode = v_clean LIMIT 1;
      SELECT COUNT(*) INTO v_cnt FROM bb_members WHERE room_id = v_r.id;
      RETURN jsonb_build_object('found', true, 'matched_by', 'passcode', 'room', jsonb_build_object('id', v_r.id, 'name', v_r.name, 'member_count', v_cnt));
    ELSIF v_pass_cnt > 1 THEN
      RETURN jsonb_build_object('found', false, 'ambiguous', true, 'error', '该口令对应多个房间，请改用专属房间码（r_...）或邀请链接定位');
    END IF;
  END IF;
  RETURN jsonb_build_object('found', false);
END;
$$;

CREATE OR REPLACE FUNCTION bb_check_member(p_room_id TEXT, p_name TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE;
BEGIN
  SELECT * INTO v_m FROM bb_members WHERE room_id = trim(COALESCE(p_room_id, '')) AND lower(name) = lower(trim(COALESCE(p_name, '')));
  IF NOT FOUND THEN
    RETURN jsonb_build_object('exists', false, 'has_password', false, 'role', NULL);
  END IF;
  RETURN jsonb_build_object('exists', true, 'has_password', (v_m.password_hash <> ''), 'role', v_m.role);
END;
$$;

CREATE OR REPLACE FUNCTION bb_create_room(p_name TEXT, p_passcode TEXT DEFAULT '') RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_name TEXT := left(trim(COALESCE(p_name, '')), 40);
  v_pass TEXT := left(trim(COALESCE(p_passcode, '')), 64);
  v_id TEXT := 'r_' || encode(gen_random_bytes(5), 'hex');
  v_admin_key TEXT;
  v_token TEXT := encode(gen_random_bytes(24), 'hex');
  v_now BIGINT := bb_now_ms();
  v_room JSONB;
BEGIN
  IF v_name = '' THEN RAISE EXCEPTION '请填写房间名称'; END IF;
  IF v_pass = '' THEN v_pass := encode(gen_random_bytes(6), 'hex'); END IF;
  IF length(v_pass) < 4 THEN RAISE EXCEPTION '房间口令至少 4 位（或留空自动随机生成）'; END IF;
  v_admin_key := 'rmk_' || v_id || '_' || encode(gen_random_bytes(12), 'hex');

  INSERT INTO bb_rooms (id, name, passcode, admin_key_hash, created_at, updated_at)
  VALUES (v_id, v_name, v_pass, crypt(v_admin_key, gen_salt('bf')), v_now, v_now);

  INSERT INTO bb_sessions (token, kind, room_id, member_id, created_at)
  VALUES (v_token, 'room_admin', v_id, NULL, v_now);

  v_room := bb_admin_room_json(v_id);
  RETURN jsonb_build_object('scope', 'room', 'room_id', v_id, 'token', v_token, 'admin_key', v_admin_key, 'room', v_room, 'rooms', jsonb_build_array(v_room));
END;
$$;

-- 7. 管理员隔离 RPC
CREATE OR REPLACE FUNCTION bb_admin_login(p_admin_key TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_key TEXT := trim(COALESCE(p_admin_key, ''));
  v_match TEXT[];
  v_r bb_rooms%ROWTYPE;
  v_token TEXT := encode(gen_random_bytes(24), 'hex');
BEGIN
  v_match := regexp_match(v_key, '^rmk_(r_[a-zA-Z0-9_-]+)_[a-f0-9]{16,}$', 'i');
  IF v_match IS NULL THEN
    RAISE EXCEPTION '管理密钥不正确' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_r FROM bb_rooms WHERE id = v_match[1];
  IF NOT FOUND OR v_r.admin_key_hash = '' OR v_r.admin_key_hash <> crypt(v_key, v_r.admin_key_hash) THEN
    RAISE EXCEPTION '管理密钥不正确' USING ERRCODE = '28000';
  END IF;
  INSERT INTO bb_sessions (token, kind, room_id, member_id, created_at)
  VALUES (v_token, 'room_admin', v_r.id, NULL, bb_now_ms());
  RETURN jsonb_build_object('token', v_token, 'scope', 'room', 'room_id', v_r.id);
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_overview(p_token TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
BEGIN
  RETURN jsonb_build_object(
    'scope', 'room',
    'room_id', v_r.id,
    'roles', jsonb_build_array(
      jsonb_build_object('id', 'planner', 'label', '策划'),
      jsonb_build_object('id', 'coder', 'label', '程序'),
      jsonb_build_object('id', 'artist', 'label', '美术'),
      jsonb_build_object('id', 'writer', 'label', '文案')
    ),
    'rooms', jsonb_build_array(bb_admin_room_json(v_r.id))
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_update_room(p_token TEXT, p_room_id TEXT, p_name TEXT DEFAULT NULL, p_passcode TEXT DEFAULT NULL, p_regen_passcode BOOLEAN DEFAULT FALSE) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
  v_name TEXT;
  v_pass TEXT;
  v_room JSONB;
BEGIN
  IF v_r.id <> p_room_id THEN RAISE EXCEPTION '无权操作其他房间' USING ERRCODE = '42501'; END IF;
  v_name := CASE WHEN p_name IS NOT NULL THEN left(trim(p_name), 40) ELSE v_r.name END;
  IF v_name = '' THEN RAISE EXCEPTION '房间名称不能为空'; END IF;
  IF p_regen_passcode THEN
    v_pass := encode(gen_random_bytes(6), 'hex');
  ELSIF p_passcode IS NOT NULL THEN
    v_pass := left(trim(p_passcode), 64);
    IF length(v_pass) < 4 THEN RAISE EXCEPTION '房间口令至少 4 位'; END IF;
  ELSE
    v_pass := v_r.passcode;
  END IF;
  UPDATE bb_rooms SET name = v_name, passcode = v_pass, updated_at = bb_now_ms() WHERE id = v_r.id;
  PERFORM bb_emit_event(v_r.id, 'board_update');
  v_room := bb_admin_room_json(v_r.id);
  RETURN jsonb_build_object('room', v_room, 'rooms', jsonb_build_array(v_room));
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_rotate_key(p_token TEXT, p_room_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
  v_new_key TEXT;
  v_room JSONB;
BEGIN
  IF v_r.id <> p_room_id THEN RAISE EXCEPTION '无权操作其他房间' USING ERRCODE = '42501'; END IF;
  v_new_key := 'rmk_' || v_r.id || '_' || encode(gen_random_bytes(12), 'hex');
  UPDATE bb_rooms SET admin_key_hash = crypt(v_new_key, gen_salt('bf')), updated_at = bb_now_ms() WHERE id = v_r.id;
  v_room := bb_admin_room_json(v_r.id);
  RETURN jsonb_build_object('room', v_room, 'admin_key', v_new_key, 'rooms', jsonb_build_array(v_room));
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_delete_room(p_token TEXT, p_room_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
BEGIN
  IF v_r.id <> p_room_id THEN RAISE EXCEPTION '无权操作其他房间' USING ERRCODE = '42501'; END IF;
  DELETE FROM bb_rooms WHERE id = v_r.id;
  RETURN jsonb_build_object('deletedId', v_r.id, 'rooms', '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_export_room(p_token TEXT, p_room_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
BEGIN
  IF v_r.id <> p_room_id THEN RAISE EXCEPTION '无权导出其他房间的数据' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'exported_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'version', 1,
    'room', jsonb_build_object('id', v_r.id, 'name', v_r.name, 'created_at', v_r.created_at, 'updated_at', v_r.updated_at),
    'members', bb_list_members_json(v_r.id),
    'cards', COALESCE((SELECT jsonb_agg(bb_card_detail_json(id) ORDER BY id ASC) FROM bb_cards WHERE room_id = v_r.id), '[]'::jsonb),
    'activities', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY id ASC) FROM bb_activities a WHERE a.room_id = v_r.id), '[]'::jsonb),
    'chat_messages', COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY id ASC) FROM bb_chat_messages m WHERE m.room_id = v_r.id), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_update_member(p_token TEXT, p_member_id TEXT, p_role TEXT DEFAULT NULL, p_name TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
  v_m bb_members%ROWTYPE;
BEGIN
  SELECT * INTO v_m FROM bb_members WHERE id = p_member_id;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该成员'; END IF;
  IF v_m.room_id <> v_r.id THEN RAISE EXCEPTION '无权操作其他房间的成员' USING ERRCODE = '42501'; END IF;
  IF p_role IS NOT NULL AND NOT bb_is_valid_role(p_role) THEN RAISE EXCEPTION '无效的职能'; END IF;
  UPDATE bb_members SET role = COALESCE(p_role, role), name = COALESCE(NULLIF(left(trim(p_name), 20), ''), name), updated_at = bb_now_ms() WHERE id = v_m.id RETURNING * INTO v_m;
  PERFORM bb_emit_event(v_r.id, 'board_update');
  RETURN jsonb_build_object('member', bb_member_json(v_m), 'rooms', jsonb_build_array(bb_admin_room_json(v_r.id)));
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_reset_password(p_token TEXT, p_member_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
  v_m bb_members%ROWTYPE;
BEGIN
  SELECT * INTO v_m FROM bb_members WHERE id = p_member_id;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该成员'; END IF;
  IF v_m.room_id <> v_r.id THEN RAISE EXCEPTION '无权操作其他房间的成员' USING ERRCODE = '42501'; END IF;
  UPDATE bb_members SET password_hash = '', updated_at = bb_now_ms() WHERE id = v_m.id RETURNING * INTO v_m;
  RETURN jsonb_build_object('member', bb_member_json(v_m), 'rooms', jsonb_build_array(bb_admin_room_json(v_r.id)));
END;
$$;

CREATE OR REPLACE FUNCTION bb_admin_delete_member(p_token TEXT, p_member_id TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE := bb_require_admin(p_token);
  v_m bb_members%ROWTYPE;
BEGIN
  SELECT * INTO v_m FROM bb_members WHERE id = p_member_id;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该成员'; END IF;
  IF v_m.room_id <> v_r.id THEN RAISE EXCEPTION '无权操作其他房间的成员' USING ERRCODE = '42501'; END IF;
  UPDATE bb_cards SET assignee_id = NULL, status = CASE WHEN status = 'in_progress' THEN 'todo' ELSE status END, updated_at = bb_now_ms()
  WHERE room_id = v_r.id AND assignee_id = v_m.id AND status <> 'done';
  DELETE FROM bb_sessions WHERE member_id = v_m.id;
  DELETE FROM bb_members WHERE id = v_m.id;
  PERFORM bb_emit_event(v_r.id, 'board_update');
  RETURN jsonb_build_object('deletedId', v_m.id, 'rooms', jsonb_build_array(bb_admin_room_json(v_r.id)));
END;
$$;

-- 8. 成员工作区 RPC
CREATE OR REPLACE FUNCTION bb_enter_room(
  p_room_id TEXT, p_role TEXT, p_name TEXT, p_password TEXT, p_confirm_password TEXT DEFAULT '', p_passcode TEXT DEFAULT ''
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_r bb_rooms%ROWTYPE;
  v_name TEXT;
  v_m bb_members%ROWTYPE;
  v_token TEXT := encode(gen_random_bytes(24), 'hex');
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_r FROM bb_rooms WHERE id = trim(COALESCE(p_room_id, ''));
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该房间，请核对房间码或先创建新房间'; END IF;
  IF NOT bb_is_valid_role(p_role) THEN RAISE EXCEPTION '请选择有效的职能（策划/程序/美术/文案）'; END IF;
  v_name := COALESCE(NULLIF(left(trim(COALESCE(p_name, '')), 20), ''), bb_role_label(p_role));
  IF COALESCE(p_password, '') = '' THEN RAISE EXCEPTION '请输入密码'; END IF;

  SELECT * INTO v_m FROM bb_members WHERE room_id = v_r.id AND lower(name) = lower(v_name);
  IF FOUND AND v_m.role <> p_role THEN
    RAISE EXCEPTION '昵称「%」已属于该房间的%，请选对应职能或换个昵称', v_m.name, bb_role_label(v_m.role);
  END IF;

  IF FOUND AND v_m.password_hash <> '' THEN
    IF v_m.password_hash <> crypt(p_password, v_m.password_hash) THEN
      RAISE EXCEPTION '密码不正确' USING ERRCODE = '28000';
    END IF;
  ELSE
    IF length(p_password) < 4 THEN RAISE EXCEPTION '首次设置密码长度至少为 4 位'; END IF;
    IF p_password <> COALESCE(p_confirm_password, '') THEN RAISE EXCEPTION '两次输入的密码不一致'; END IF;
    IF trim(COALESCE(p_passcode, '')) <> v_r.passcode THEN RAISE EXCEPTION '该房间的加入口令不正确' USING ERRCODE = '28000'; END IF;
    IF FOUND THEN
      UPDATE bb_members SET password_hash = crypt(p_password, gen_salt('bf')), updated_at = v_now WHERE id = v_m.id RETURNING * INTO v_m;
    ELSE
      INSERT INTO bb_members (id, room_id, role, name, password_hash, created_at, updated_at)
      VALUES ('m_' || encode(gen_random_bytes(5), 'hex'), v_r.id, p_role, v_name, crypt(p_password, gen_salt('bf')), v_now, v_now)
      RETURNING * INTO v_m;
    END IF;
    PERFORM bb_emit_event(v_r.id, 'board_update');
  END IF;

  INSERT INTO bb_sessions (token, kind, room_id, member_id, created_at)
  VALUES (v_token, 'member', v_r.id, v_m.id, v_now);

  RETURN jsonb_build_object(
    'token', v_token,
    'room', jsonb_build_object('id', v_r.id, 'name', v_r.name),
    'user', jsonb_build_object('id', v_m.id, 'room_id', v_r.id, 'role', v_m.role, 'name', v_m.name)
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_get_state(p_token TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_r bb_rooms%ROWTYPE;
  v_last_read BIGINT := 0;
  v_unread JSONB;
BEGIN
  SELECT * INTO v_r FROM bb_rooms WHERE id = v_m.room_id;
  SELECT COALESCE(last_read_activity_id, 0) INTO v_last_read FROM bb_member_read_cursors WHERE member_id = v_m.id;
  v_last_read := COALESCE(v_last_read, 0);

  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id DESC), '[]'::jsonb) INTO v_unread
  FROM bb_activities a
  WHERE a.room_id = v_m.room_id AND a.id > v_last_read AND a.actor_id <> v_m.id AND a.target_member_ids ? v_m.id;

  RETURN jsonb_build_object(
    'room', jsonb_build_object('id', v_r.id, 'name', v_r.name),
    'user', jsonb_build_object('id', v_m.id, 'room_id', v_m.room_id, 'role', v_m.role, 'name', v_m.name),
    'myMailEnabled', v_m.email_notify,
    'members', bb_list_members_json(v_m.room_id),
    'cards', bb_list_cards_json(v_m.room_id),
    'activities', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id DESC) FROM (SELECT * FROM bb_activities WHERE room_id = v_m.room_id ORDER BY id DESC LIMIT 50) t), '[]'::jsonb),
    'notifications', jsonb_build_object('last_read_activity_id', v_last_read, 'unread_count', jsonb_array_length(v_unread), 'unread_items', v_unread),
    'chatUnread', bb_chat_unread_json(v_m.room_id, v_m.id),
    'onlineMembers', jsonb_build_object(v_m.id, 1)
  );
END;
$$;

CREATE OR REPLACE FUNCTION bb_update_profile(p_token TEXT, p_name TEXT DEFAULT NULL, p_state TEXT DEFAULT NULL, p_today_focus TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_name TEXT := COALESCE(NULLIF(left(trim(p_name), 20), ''), v_m.name);
  v_state TEXT := COALESCE(p_state, v_m.state);
  v_focus TEXT := COALESCE(left(trim(p_today_focus), 120), v_m.today_focus);
  v_targets JSONB := '[]'::jsonb;
  v_act JSONB;
BEGIN
  UPDATE bb_members SET name = v_name, state = v_state, today_focus = v_focus, updated_at = bb_now_ms() WHERE id = v_m.id RETURNING * INTO v_m;
  IF v_state = 'blocked' THEN
    SELECT COALESCE(to_jsonb(array_agg(id)), '[]'::jsonb) INTO v_targets FROM bb_members WHERE room_id = v_m.room_id AND id <> v_m.id;
  END IF;
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'status_updated', NULL, NULL, v_targets, v_m.name || ' 更新了今日在做：' || COALESCE(NULLIF(v_focus, ''), '（暂无填写）'));
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('member', bb_member_json(v_m), 'activity', v_act, 'token', p_token);
END;
$$;

CREATE OR REPLACE FUNCTION bb_card_detail(p_token TEXT, p_card_id BIGINT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_room_id TEXT;
BEGIN
  SELECT room_id INTO v_room_id FROM bb_cards WHERE id = p_card_id;
  IF v_room_id IS NULL OR v_room_id <> v_m.room_id THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  RETURN jsonb_build_object('card', bb_card_detail_json(p_card_id));
END;
$$;

CREATE OR REPLACE FUNCTION bb_create_card(p_token TEXT, p_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_title TEXT := left(trim(COALESCE(p_payload->>'title', '')), 120);
  v_desc TEXT := left(trim(COALESCE(p_payload->>'description', '')), 5000);
  v_priority TEXT := COALESCE(NULLIF(p_payload->>'priority', ''), 'normal');
  v_assignee_id TEXT := NULLIF(p_payload->>'assignee_member_id', '');
  v_assignee_role TEXT := p_payload->>'assignee_role';
  v_target bb_members%ROWTYPE;
  v_status TEXT;
  v_pos DOUBLE PRECISION;
  v_card bb_cards%ROWTYPE;
  v_targets JSONB;
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  IF v_title = '' THEN RAISE EXCEPTION '请填写需求标题'; END IF;
  IF v_assignee_id IS NOT NULL THEN
    SELECT * INTO v_target FROM bb_members WHERE id = v_assignee_id AND room_id = v_m.room_id;
    IF NOT FOUND THEN RAISE EXCEPTION '指定的负责成员不存在于当前房间'; END IF;
    v_assignee_role := v_target.role;
  ELSIF NOT bb_is_valid_role(v_assignee_role) THEN
    RAISE EXCEPTION '请选择有效的职能组或具体成员';
  END IF;
  v_status := CASE WHEN v_assignee_id = v_m.id THEN 'in_progress' ELSE 'todo' END;
  SELECT COALESCE(MAX(position), 0) + 100 INTO v_pos FROM bb_cards WHERE room_id = v_m.room_id AND status = v_status;
  INSERT INTO bb_cards (
    room_id, title, description, status, priority, creator_id, creator_role, assignee_id, assignee_role,
    is_blocked, blocker_note, position, created_at, updated_at
  ) VALUES (
    v_m.room_id, v_title, v_desc, v_status, v_priority, v_m.id, v_m.role, v_assignee_id, v_assignee_role,
    COALESCE((p_payload->>'is_blocked')::boolean, false), left(trim(COALESCE(p_payload->>'blocker_note', '')), 300), v_pos, v_now, v_now
  ) RETURNING * INTO v_card;

  IF v_assignee_id IS NOT NULL THEN
    v_targets := CASE WHEN v_assignee_id <> v_m.id THEN jsonb_build_array(v_assignee_id) ELSE '[]'::jsonb END;
  ELSE
    SELECT COALESCE(to_jsonb(array_agg(id)), '[]'::jsonb) INTO v_targets FROM bb_members WHERE room_id = v_m.room_id AND role = v_assignee_role AND id <> v_m.id;
  END IF;
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'card_created', v_card.id, v_card.title, v_targets,
    v_m.name || ' 创建了「' || v_card.title || '」并派发给 ' || COALESCE(v_target.name, bb_role_label(v_assignee_role) || '组（待认领）'));
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_card.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_accept_card(p_token TEXT, p_card_id BIGINT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF v_c.status <> 'todo' THEN RAISE EXCEPTION '当前任务不处于待接取状态'; END IF;
  IF v_c.assignee_id IS NOT NULL AND v_c.assignee_id <> v_m.id THEN RAISE EXCEPTION '只有被指派的成员可以确认接取' USING ERRCODE = '42501'; END IF;
  IF v_c.assignee_id IS NULL AND v_c.assignee_role <> v_m.role THEN RAISE EXCEPTION '只有同职能组成员可以认领' USING ERRCODE = '42501'; END IF;
  UPDATE bb_cards SET assignee_id = v_m.id, assignee_role = v_m.role, status = 'in_progress', updated_at = v_now WHERE id = v_c.id;
  INSERT INTO bb_comments (card_id, author_id, author_role, author_name, kind, content, created_at)
  VALUES (v_c.id, v_m.id, v_m.role, v_m.name, 'system', v_m.name || ' 确认接取了该任务，状态进入「进行中」', v_now);
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'card_accepted', v_c.id, v_c.title,
    CASE WHEN v_c.creator_id <> v_m.id THEN jsonb_build_array(v_c.creator_id) ELSE '[]'::jsonb END,
    v_m.name || ' 确认接取了「' || v_c.title || '」');
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_deliver_card(p_token TEXT, p_card_id BIGINT, p_note TEXT DEFAULT '') RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_self BOOLEAN;
  v_next TEXT;
  v_note TEXT := left(trim(COALESCE(p_note, '')), 600);
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF v_c.assignee_id <> v_m.id THEN RAISE EXCEPTION '只有当前负责成员可以交付任务' USING ERRCODE = '42501'; END IF;
  v_self := (v_c.creator_id = v_m.id);
  v_next := CASE WHEN v_self THEN 'done' ELSE 'review' END;
  UPDATE bb_cards SET status = v_next, is_blocked = false, blocker_note = '', updated_at = v_now WHERE id = v_c.id;
  INSERT INTO bb_comments (card_id, author_id, author_role, author_name, kind, content, created_at)
  VALUES (v_c.id, v_m.id, v_m.role, v_m.name, 'handoff', CASE WHEN v_self THEN '已完成任务' ELSE '已完成并交付验收' END || CASE WHEN v_note <> '' THEN '：' || v_note ELSE '' END, v_now);
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, CASE WHEN v_self THEN 'card_completed' ELSE 'card_delivered' END, v_c.id, v_c.title,
    CASE WHEN v_self THEN '[]'::jsonb ELSE jsonb_build_array(v_c.creator_id) END,
    v_m.name || CASE WHEN v_self THEN ' 完成了「' ELSE ' 交付了「' END || v_c.title || '」' || CASE WHEN v_self THEN '' ELSE '，等待验收' END);
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_review_card(p_token TEXT, p_card_id BIGINT, p_decision TEXT, p_note TEXT DEFAULT '') RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_approved BOOLEAN := (p_decision = 'approve');
  v_note TEXT := left(trim(COALESCE(p_note, '')), 600);
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF v_c.creator_id <> v_m.id THEN RAISE EXCEPTION '只有需求发起人可以决定是否验收完成' USING ERRCODE = '42501'; END IF;
  UPDATE bb_cards SET status = CASE WHEN v_approved THEN 'done' ELSE 'in_progress' END, updated_at = v_now WHERE id = v_c.id;
  INSERT INTO bb_comments (card_id, author_id, author_role, author_name, kind, content, created_at)
  VALUES (v_c.id, v_m.id, v_m.role, v_m.name, 'handoff',
    CASE WHEN v_approved THEN '验收通过，确认完成' ELSE '退回修改' END || CASE WHEN v_note <> '' THEN '：' || v_note ELSE '' END, v_now);
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name,
    CASE WHEN v_approved THEN 'card_approved' ELSE 'card_rejected' END, v_c.id, v_c.title,
    CASE WHEN v_c.assignee_id IS NOT NULL AND v_c.assignee_id <> v_m.id THEN jsonb_build_array(v_c.assignee_id) ELSE '[]'::jsonb END,
    v_m.name || CASE WHEN v_approved THEN ' 验收通过了「' ELSE ' 退回了「' END || v_c.title || '」');
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_update_card(p_token TEXT, p_card_id BIGINT, p_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_self BOOLEAN;
  v_now BIGINT := bb_now_ms();
  v_act JSONB;
  v_blocked BOOLEAN;
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF v_c.assignee_id <> v_m.id OR v_c.status <> 'in_progress' THEN RAISE EXCEPTION '仅进行中的本人任务可更新' USING ERRCODE = '42501'; END IF;
  v_self := (v_c.creator_id = v_m.id);
  v_blocked := CASE WHEN p_payload ? 'is_blocked' THEN (p_payload->>'is_blocked')::boolean ELSE v_c.is_blocked END;
  UPDATE bb_cards SET
    title = CASE WHEN v_self AND p_payload ? 'title' THEN left(trim(p_payload->>'title'), 120) ELSE title END,
    description = CASE WHEN v_self AND p_payload ? 'description' THEN left(trim(p_payload->>'description'), 5000) ELSE description END,
    priority = CASE WHEN v_self AND p_payload ? 'priority' THEN p_payload->>'priority' ELSE priority END,
    is_blocked = v_blocked,
    blocker_note = CASE WHEN p_payload ? 'blocker_note' THEN left(trim(p_payload->>'blocker_note'), 300) ELSE blocker_note END,
    updated_at = v_now
  WHERE id = v_c.id RETURNING * INTO v_c;
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name,
    CASE WHEN p_payload ? 'is_blocked' THEN 'blocker_toggled' ELSE 'card_updated' END, v_c.id, v_c.title, '[]'::jsonb,
    v_m.name || CASE WHEN v_blocked THEN ' 标记了卡点：「' ELSE ' 更新了任务：「' END || v_c.title || '」');
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_handoff_card(p_token TEXT, p_card_id BIGINT, p_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_to_member_id TEXT := NULLIF(p_payload->>'to_member_id', '');
  v_to_role TEXT := p_payload->>'to_role';
  v_target bb_members%ROWTYPE;
  v_note TEXT := left(trim(COALESCE(p_payload->>'note', '')), 600);
  v_targets JSONB;
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF v_c.assignee_id <> v_m.id THEN RAISE EXCEPTION '只有当前负责成员可以转派此任务' USING ERRCODE = '42501'; END IF;
  IF v_to_member_id IS NOT NULL THEN
    SELECT * INTO v_target FROM bb_members WHERE id = v_to_member_id AND room_id = v_m.room_id;
    IF NOT FOUND THEN RAISE EXCEPTION '转派目标成员不存在'; END IF;
    v_to_role := v_target.role;
    v_targets := CASE WHEN v_to_member_id <> v_m.id THEN jsonb_build_array(v_to_member_id) ELSE '[]'::jsonb END;
  ELSE
    IF NOT bb_is_valid_role(v_to_role) THEN RAISE EXCEPTION '无效的转派职能'; END IF;
    SELECT COALESCE(to_jsonb(array_agg(id)), '[]'::jsonb) INTO v_targets FROM bb_members WHERE room_id = v_m.room_id AND role = v_to_role AND id <> v_m.id;
  END IF;
  UPDATE bb_cards SET assignee_role = v_to_role, assignee_id = v_to_member_id, status = 'todo', updated_at = v_now WHERE id = v_c.id;
  INSERT INTO bb_comments (card_id, author_id, author_role, author_name, kind, content, created_at)
  VALUES (v_c.id, v_m.id, v_m.role, v_m.name, 'handoff', '转派给 @' || COALESCE(v_target.name, bb_role_label(v_to_role) || '组（待认领）') || CASE WHEN v_note <> '' THEN E'\n转派说明：' || v_note ELSE '' END, v_now);
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'card_handoff', v_c.id, v_c.title, v_targets,
    v_m.name || ' 将「' || v_c.title || '」转派给了 ' || COALESCE(v_target.name, bb_role_label(v_to_role) || '组'));
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_delete_card(p_token TEXT, p_card_id BIGINT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_act JSONB;
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF NOT ((v_c.creator_id = v_m.id AND v_c.status = 'todo') OR (v_c.creator_id = v_m.id AND v_c.assignee_id = v_m.id AND v_c.status <> 'done')) THEN
    RAISE EXCEPTION '仅可删除自建任务，或在对方接取前由发起人撤回' USING ERRCODE = '42501';
  END IF;
  DELETE FROM bb_cards WHERE id = v_c.id;
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'card_deleted', v_c.id, v_c.title, '[]'::jsonb, v_m.name || ' 撤回删除了「' || v_c.title || '」');
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('deletedId', v_c.id, 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_add_comment(p_token TEXT, p_card_id BIGINT, p_content TEXT, p_image_url TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_content TEXT := left(trim(COALESCE(p_content, '')), 2000);
  v_mentions JSONB;
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该需求卡片'; END IF;
  IF v_content = '' AND COALESCE(p_image_url, '') = '' THEN RAISE EXCEPTION '请输入评论内容或上传图片'; END IF;
  v_mentions := bb_parse_mentions(v_m.room_id, v_content);
  INSERT INTO bb_comments (card_id, author_id, author_role, author_name, kind, content, mentions, image_url, created_at)
  VALUES (v_c.id, v_m.id, v_m.role, v_m.name, 'comment', CASE WHEN v_content <> '' THEN v_content ELSE '[图片]' END, v_mentions, NULLIF(p_image_url, ''), v_now);
  UPDATE bb_cards SET updated_at = v_now WHERE id = v_c.id;
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'comment_added', v_c.id, v_c.title, v_mentions, v_m.name || ' 在「' || v_c.title || '」发表了讨论');
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_add_attachment(p_token TEXT, p_card_id BIGINT, p_filename TEXT, p_stored_name TEXT, p_mime_type TEXT, p_size BIGINT, p_url TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_c bb_cards%ROWTYPE;
  v_act JSONB;
  v_now BIGINT := bb_now_ms();
BEGIN
  SELECT * INTO v_c FROM bb_cards WHERE id = p_card_id AND room_id = v_m.room_id;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到目标卡片'; END IF;
  IF v_c.assignee_id <> v_m.id OR v_c.status <> 'in_progress' THEN RAISE EXCEPTION '仅进行中的本人任务可上传附件' USING ERRCODE = '42501'; END IF;
  INSERT INTO bb_attachments (card_id, uploader_id, uploader_role, uploader_name, filename, stored_name, mime_type, size, url, created_at)
  VALUES (v_c.id, v_m.id, v_m.role, v_m.name, p_filename, p_stored_name, p_mime_type, p_size, p_url, v_now);
  UPDATE bb_cards SET updated_at = v_now WHERE id = v_c.id;
  v_act := bb_record_activity(v_m.room_id, v_m.id, v_m.role, v_m.name, 'attachment_added', v_c.id, v_c.title, '[]'::jsonb, v_m.name || ' 为「' || v_c.title || '」上传了附件 ' || p_filename);
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('card', bb_card_detail_json(v_c.id), 'activity', v_act);
END;
$$;

CREATE OR REPLACE FUNCTION bb_delete_attachment(p_token TEXT, p_attachment_id BIGINT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_att bb_attachments%ROWTYPE;
  v_c bb_cards%ROWTYPE;
BEGIN
  SELECT * INTO v_att FROM bb_attachments WHERE id = p_attachment_id;
  IF NOT FOUND THEN RAISE EXCEPTION '未找到该附件'; END IF;
  SELECT * INTO v_c FROM bb_cards WHERE id = v_att.card_id AND room_id = v_m.room_id;
  IF NOT FOUND OR v_c.assignee_id <> v_m.id OR v_c.status <> 'in_progress' THEN RAISE EXCEPTION '无权删除该附件' USING ERRCODE = '42501'; END IF;
  DELETE FROM bb_attachments WHERE id = v_att.id;
  PERFORM bb_emit_event(v_m.room_id, 'board_update');
  RETURN jsonb_build_object('deletedId', v_att.id, 'stored_name', v_att.stored_name, 'card', bb_card_detail_json(v_c.id));
END;
$$;

CREATE OR REPLACE FUNCTION bb_mark_notifications_read(p_token TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_max BIGINT;
BEGIN
  SELECT COALESCE(MAX(id), 0) INTO v_max FROM bb_activities WHERE room_id = v_m.room_id;
  INSERT INTO bb_member_read_cursors (member_id, last_read_activity_id) VALUES (v_m.id, v_max)
  ON CONFLICT (member_id) DO UPDATE SET last_read_activity_id = EXCLUDED.last_read_activity_id;
  RETURN jsonb_build_object('last_read_activity_id', v_max, 'unread_count', 0, 'unread_items', '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION bb_list_chat(p_token TEXT, p_channel TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_ch TEXT := COALESCE(NULLIF(p_channel, ''), 'group');
  v_msgs JSONB;
BEGIN
  IF v_ch <> 'group' AND NOT (v_ch LIKE 'dm:%' AND position(v_m.id IN v_ch) > 0) THEN
    RAISE EXCEPTION '无权查看该对话频道' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id ASC), '[]'::jsonb) INTO v_msgs
  FROM (SELECT * FROM bb_chat_messages WHERE room_id = v_m.room_id AND channel = v_ch ORDER BY id DESC LIMIT 150) t;
  PERFORM bb_mark_chat_read(p_token, v_ch);
  RETURN jsonb_build_object('channel', v_ch, 'messages', v_msgs, 'chatUnread', bb_chat_unread_json(v_m.room_id, v_m.id));
END;
$$;

CREATE OR REPLACE FUNCTION bb_send_chat(p_token TEXT, p_channel TEXT, p_content TEXT, p_image_url TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_ch TEXT := COALESCE(NULLIF(p_channel, ''), 'group');
  v_content TEXT := left(trim(COALESCE(p_content, '')), 2000);
  v_msg bb_chat_messages%ROWTYPE;
BEGIN
  IF v_ch <> 'group' AND NOT (v_ch LIKE 'dm:%' AND position(v_m.id IN v_ch) > 0) THEN
    RAISE EXCEPTION '无权在该对话频道发言' USING ERRCODE = '42501';
  END IF;
  IF v_content = '' AND COALESCE(p_image_url, '') = '' THEN RAISE EXCEPTION '请输入消息内容或粘贴图片'; END IF;
  INSERT INTO bb_chat_messages (room_id, channel, sender_id, sender_role, sender_name, content, image_url, created_at)
  VALUES (v_m.room_id, v_ch, v_m.id, v_m.role, v_m.name, v_content, NULLIF(p_image_url, ''), bb_now_ms())
  RETURNING * INTO v_msg;
  PERFORM bb_mark_chat_read(p_token, v_ch);
  PERFORM bb_emit_event(v_m.room_id, 'chat_message', v_ch);
  RETURN jsonb_build_object('message', to_jsonb(v_msg), 'chatUnread', bb_chat_unread_json(v_m.room_id, v_m.id));
END;
$$;

CREATE OR REPLACE FUNCTION bb_mark_chat_read(p_token TEXT, p_channel TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_ch TEXT := COALESCE(NULLIF(p_channel, ''), 'group');
  v_max BIGINT;
BEGIN
  SELECT COALESCE(MAX(id), 0) INTO v_max FROM bb_chat_messages WHERE room_id = v_m.room_id AND channel = v_ch;
  INSERT INTO bb_member_chat_cursors (member_id, channel, last_read_message_id) VALUES (v_m.id, v_ch, v_max)
  ON CONFLICT (member_id, channel) DO UPDATE SET last_read_message_id = EXCLUDED.last_read_message_id;
  RETURN jsonb_build_object('chatUnread', bb_chat_unread_json(v_m.room_id, v_m.id));
END;
$$;

CREATE OR REPLACE FUNCTION bb_mail_settings(p_token TEXT, p_action TEXT DEFAULT 'get', p_email TEXT DEFAULT NULL, p_notify BOOLEAN DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_m bb_members%ROWTYPE := bb_require_member(p_token);
  v_email TEXT;
  v_notify BOOLEAN;
BEGIN
  IF p_action = 'set' THEN
    v_email := left(lower(trim(COALESCE(p_email, ''))), 120);
    v_notify := COALESCE(p_notify, false);
    IF v_email <> '' AND v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' THEN
      RAISE EXCEPTION '请输入有效的邮箱地址';
    END IF;
    IF v_notify AND v_email = '' THEN
      RAISE EXCEPTION '开启离线提醒前请先填写接收邮箱';
    END IF;
    UPDATE bb_members SET email = v_email, email_notify = v_notify, updated_at = bb_now_ms() WHERE id = v_m.id RETURNING * INTO v_m;
  END IF;
  RETURN jsonb_build_object(
    'email', v_m.email,
    'email_notify', v_m.email_notify,
    'mailService', jsonb_build_object('provider', 'off', 'configured', false, 'batchWindowMs', 180000, 'offlineGraceMs', 30000)
  );
END;
$$;

-- 9. 授权给 Supabase anon / authenticated 角色执行 RPC
GRANT EXECUTE ON FUNCTION bb_ping() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_lookup_room(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_check_member(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_create_room(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_login(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_overview(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_update_room(TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_rotate_key(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_delete_room(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_export_room(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_update_member(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_reset_password(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_admin_delete_member(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_enter_room(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_get_state(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_update_profile(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_card_detail(TEXT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_create_card(TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_accept_card(TEXT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_deliver_card(TEXT, BIGINT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_review_card(TEXT, BIGINT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_update_card(TEXT, BIGINT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_handoff_card(TEXT, BIGINT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_delete_card(TEXT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_add_comment(TEXT, BIGINT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_add_attachment(TEXT, BIGINT, TEXT, TEXT, TEXT, BIGINT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_delete_attachment(TEXT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_mark_notifications_read(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_list_chat(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_send_chat(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_mark_chat_read(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bb_mail_settings(TEXT, TEXT, TEXT, BOOLEAN) TO anon, authenticated;
