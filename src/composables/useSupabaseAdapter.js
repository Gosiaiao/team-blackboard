import { normalizeBaseUrl } from './useDataSource.js';

let sdkPromise = null;
const clientCache = new Map();

async function loadSdk() {
  if (!sdkPromise) {
    sdkPromise = import('@supabase/supabase-js');
  }
  return sdkPromise;
}

export async function getSupabaseClient(url, anonKey) {
  const cleanUrl = normalizeBaseUrl(url);
  const cleanKey = String(anonKey || '').trim();
  if (!cleanUrl || !cleanKey) {
    throw new Error('请先配置 Supabase Project URL 与 Anon Key');
  }
  const cacheKey = `${cleanUrl}::${cleanKey}`;
  if (clientCache.has(cacheKey)) {
    return clientCache.get(cacheKey);
  }
  const { createClient } = await loadSdk();
  const client = createClient(cleanUrl, cleanKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
  clientCache.set(cacheKey, client);
  return client;
}

async function rpc(url, anonKey, fnName, params = {}) {
  const client = await getSupabaseClient(url, anonKey);
  const { data, error } = await client.rpc(fnName, params);
  if (error) {
    const msg = error.message || '';
    if (fnName === 'bb_ping' && /could not find|does not exist|42883|PGRST202/i.test(msg)) {
      throw new Error('已连上 Supabase，但尚未初始化表结构：请先复制 schema.sql 到 SQL Editor 点击 Run');
    }
    const err = new Error(msg || `Supabase RPC 失败 (${fnName})`);
    if (error.code === '28000' || /失效|需要管理员权限/.test(msg)) {
      err.status = 401;
    } else if (error.code === '42501') {
      err.status = 403;
    }
    throw err;
  }
  return data;
}

export async function pingSupabase(url, anonKey) {
  return rpc(url, anonKey, 'bb_ping', {});
}

export function createSupabaseAdapter(source) {
  const call = (fnName, params) => rpc(source.url, source.anonKey, fnName, params);

  return {
    // Public room entry
    async lookupRoom(code) {
      const res = await call('bb_lookup_room', { p_room_id: String(code || '').trim() });
      if (res?.ambiguous) {
        throw new Error(res.error || '该口令对应多个房间，请改用专属房间码（r_...）或邀请链接定位');
      }
      if (res?.found && res.room) {
        return { room: res.room, matched_by: res.matched_by || 'id' };
      }
      return { room: null, matched_by: null };
    },
    async checkMemberStatus(roomId, name) {
      return call('bb_check_member', {
        p_room_id: String(roomId || '').trim(),
        p_name: String(name || '').trim()
      });
    },
    async enterRoom(payload) {
      return call('bb_enter_room', {
        p_room_id: payload.room_id,
        p_role: payload.role,
        p_name: payload.name || '',
        p_password: payload.password || '',
        p_confirm_password: payload.confirm_password || '',
        p_passcode: payload.passcode || ''
      });
    },

    // Member workspace
    async getState(token) {
      return call('bb_get_state', { p_token: token });
    },
    async updateProfile(token, payload) {
      return call('bb_update_profile', {
        p_token: token,
        p_name: payload.name ?? null,
        p_state: payload.state ?? null,
        p_today_focus: payload.today_focus ?? null
      });
    },
    async getCardDetail(token, cardId) {
      return call('bb_card_detail', { p_token: token, p_card_id: Number(cardId) });
    },
    async createCard(token, payload) {
      return call('bb_create_card', { p_token: token, p_payload: payload });
    },
    async acceptCard(token, cardId) {
      return call('bb_accept_card', { p_token: token, p_card_id: Number(cardId) });
    },
    async deliverCard(token, cardId, note) {
      return call('bb_deliver_card', { p_token: token, p_card_id: Number(cardId), p_note: note || '' });
    },
    async reviewCard(token, cardId, decision, note) {
      return call('bb_review_card', {
        p_token: token,
        p_card_id: Number(cardId),
        p_decision: decision,
        p_note: note || ''
      });
    },
    async updateCard(token, cardId, payload) {
      return call('bb_update_card', { p_token: token, p_card_id: Number(cardId), p_payload: payload });
    },
    async handoffCard(token, cardId, payload) {
      return call('bb_handoff_card', { p_token: token, p_card_id: Number(cardId), p_payload: payload });
    },
    async deleteCard(token, cardId) {
      return call('bb_delete_card', { p_token: token, p_card_id: Number(cardId) });
    },
    async addComment(token, cardId, content, imageUrl = null) {
      return call('bb_add_comment', {
        p_token: token,
        p_card_id: Number(cardId),
        p_content: content || '',
        p_image_url: imageUrl || null
      });
    },
    async uploadFile(token, file, cardId = null, roomId = 'shared') {
      const client = await getSupabaseClient(source.url, source.anonKey);
      const safeName = String(file.name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 100);
      const dotIdx = safeName.lastIndexOf('.');
      const ext = dotIdx > -1 ? safeName.slice(dotIdx).toLowerCase() : '';
      const rand = Math.random().toString(16).slice(2, 10);
      const storedName = `${roomId}/${Date.now()}-${rand}${ext}`;
      const mimeType = file.type || 'application/octet-stream';

      const { error: uploadErr } = await client.storage
        .from('bb-uploads')
        .upload(storedName, file, { contentType: mimeType, upsert: false });
      if (uploadErr) {
        throw new Error(`Supabase Storage 上传失败：${uploadErr.message}`);
      }
      const { data: pubData } = client.storage.from('bb-uploads').getPublicUrl(storedName);
      const publicUrl = pubData?.publicUrl || `${source.url}/storage/v1/object/public/bb-uploads/${storedName}`;

      if (cardId !== null && cardId !== undefined) {
        return call('bb_add_attachment', {
          p_token: token,
          p_card_id: Number(cardId),
          p_filename: safeName,
          p_stored_name: storedName,
          p_mime_type: mimeType,
          p_size: Number(file.size || 0),
          p_url: publicUrl
        });
      }
      return {
        url: publicUrl,
        stored_name: storedName,
        filename: safeName,
        mime_type: mimeType,
        size: Number(file.size || 0)
      };
    },
    async deleteAttachment(token, attId) {
      const res = await call('bb_delete_attachment', { p_token: token, p_attachment_id: Number(attId) });
      if (res?.stored_name) {
        try {
          const client = await getSupabaseClient(source.url, source.anonKey);
          await client.storage.from('bb-uploads').remove([res.stored_name]);
        } catch {}
      }
      return res;
    },
    async markNotificationsRead(token) {
      return call('bb_mark_notifications_read', { p_token: token });
    },
    async listChat(token, channel) {
      return call('bb_list_chat', { p_token: token, p_channel: channel || 'group' });
    },
    async sendChat(token, channel, content, imageUrl = null) {
      return call('bb_send_chat', {
        p_token: token,
        p_channel: channel || 'group',
        p_content: content || '',
        p_image_url: imageUrl || null
      });
    },
    async markChatRead(token, channel) {
      return call('bb_mark_chat_read', { p_token: token, p_channel: channel || 'group' });
    },
    async getMailSettings(token) {
      return call('bb_mail_settings', { p_token: token, p_action: 'get' });
    },
    async saveMailSettings(token, { email, email_notify }) {
      return call('bb_mail_settings', {
        p_token: token,
        p_action: 'set',
        p_email: email || '',
        p_notify: Boolean(email_notify)
      });
    },

    // Realtime subscription (graceful degradation if Realtime unavailable)
    async subscribeRoom(roomId, member, { onBoardEvent, onChatEvent, onPresence } = {}) {
      try {
        const client = await getSupabaseClient(source.url, source.anonKey);
        const channel = client.channel(`bb-room-${roomId}`, {
          config: { presence: { key: member.id } }
        });

        channel
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'bb_realtime_events',
              filter: `room_id=eq.${roomId}`
            },
            (payload) => {
              const row = payload?.new;
              if (!row) return;
              if (row.event_type === 'chat_message' && onChatEvent) {
                onChatEvent(row.channel || 'group');
              } else if (onBoardEvent) {
                onBoardEvent(row.event_type);
              }
            }
          )
          .on('presence', { event: 'sync' }, () => {
            if (!onPresence) return;
            const state = channel.presenceState() || {};
            const online = {};
            for (const key of Object.keys(state)) {
              if (state[key]?.length) online[key] = state[key].length;
            }
            onPresence(online);
          });

        channel.subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            try {
              await channel.track({ member_id: member.id, role: member.role, name: member.name });
            } catch {}
          }
        });

        return () => {
          try {
            client.removeChannel(channel);
          } catch {}
        };
      } catch {
        return () => {};
      }
    },

    // Admin isolation RPCs
    async adminCreateRoom({ name, passcode }) {
      return call('bb_create_room', { p_name: name, p_passcode: passcode || '' });
    },
    async adminLogin(adminKey) {
      return call('bb_admin_login', { p_admin_key: adminKey });
    },
    async adminOverview(token) {
      return call('bb_admin_overview', { p_token: token });
    },
    async adminUpdateRoom(token, roomId, { name, passcode, regenerate_passcode }) {
      return call('bb_admin_update_room', {
        p_token: token,
        p_room_id: roomId,
        p_name: name ?? null,
        p_passcode: passcode ?? null,
        p_regen_passcode: Boolean(regenerate_passcode)
      });
    },
    async adminRotateKey(token, roomId) {
      return call('bb_admin_rotate_key', { p_token: token, p_room_id: roomId });
    },
    async adminDeleteRoom(token, roomId) {
      return call('bb_admin_delete_room', { p_token: token, p_room_id: roomId });
    },
    async adminExportRoom(token, roomId) {
      return call('bb_admin_export_room', { p_token: token, p_room_id: roomId });
    },
    async adminUpdateMember(token, memberId, { role, name }) {
      return call('bb_admin_update_member', {
        p_token: token,
        p_member_id: memberId,
        p_role: role ?? null,
        p_name: name ?? null
      });
    },
    async adminResetPassword(token, memberId) {
      return call('bb_admin_reset_password', { p_token: token, p_member_id: memberId });
    },
    async adminDeleteMember(token, memberId) {
      return call('bb_admin_delete_member', { p_token: token, p_member_id: memberId });
    }
  };
}
