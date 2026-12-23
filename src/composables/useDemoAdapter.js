import demoVideoUrl from '../assets/demo-preview.mp4';
import demoBlueprintUrl from '../assets/demo-blueprint.svg';
import { showToast } from './useToast.js';
import { getRoleInfo } from '../utils/format.js';

const DEMO_STORAGE_KEY = 'silin_demo_state_v1';

const DEMO_ROLES = [
  { id: 'planner', label: '策划' },
  { id: 'coder', label: '程序' },
  { id: 'artist', label: '美术' },
  { id: 'writer', label: '文案' }
];

const DEMO_MEMBER_STATES = [
  { id: 'working', label: '正常推进' },
  { id: 'waiting', label: '等待对接' },
  { id: 'blocked', label: '卡住了求支援' },
  { id: 'away', label: '暂离 / 休息' }
];

function createSeedData() {
  const now = Date.now();
  const min = 60_000;
  const members = [
    { id: 'dm_planner', room_id: 'demo_studio', role: 'planner', name: '阿青', state: 'working', today_focus: '验收移动端视觉稿并整理本轮迭代清单' },
    { id: 'dm_coder', room_id: 'demo_studio', role: 'coder', name: '林屿', state: 'working', today_focus: '联调视频 Range 206 流式播放与历史轨迹' },
    { id: 'dm_artist', room_id: 'demo_studio', role: 'artist', name: '苏砚', state: 'waiting', today_focus: '已交付移动端图标规范，等待策划验收' },
    { id: 'dm_writer', room_id: 'demo_studio', role: 'writer', name: '知夏', state: 'working', today_focus: '核对任务历史轨迹事件文案与提示语' }
  ];

  const cards = [
    {
      id: 1,
      room_id: 'demo_studio',
      title: '界面交互流程录屏与主控台联调',
      description: '已完成任务筛选、历史轨迹与音视频内联预览联调。点开附件可直接播放 .mp4 演示视频或查看大图。\n@策划 验收前可先查看下方演示片段。',
      status: 'in_progress',
      priority: 'high',
      creator_id: 'dm_planner',
      creator_role: 'planner',
      creator_name: '阿青',
      assignee_id: 'dm_coder',
      assignee_role: 'coder',
      assignee_name: '林屿',
      is_pool: false,
      is_blocked: false,
      blocker_note: '',
      created_at: now - 140 * min,
      updated_at: now - 12 * min,
      comment_count: 2,
      attachment_count: 2,
      mentioned_member_ids: ['dm_planner'],
      attachments: [
        {
          id: 101,
          card_id: 1,
          uploader_id: 'dm_coder',
          uploader_role: 'coder',
          uploader_name: '林屿',
          filename: 'demo-preview.mp4',
          stored_name: 'demo-preview.mp4',
          mime_type: 'video/mp4',
          size: 46069,
          created_at: now - 20 * min,
          is_image: false,
          is_video: true,
          is_audio: false,
          url: demoVideoUrl
        },
        {
          id: 102,
          card_id: 1,
          uploader_id: 'dm_coder',
          uploader_role: 'coder',
          uploader_name: '林屿',
          filename: 'architecture-blueprint.svg',
          stored_name: 'demo-blueprint.svg',
          mime_type: 'image/svg+xml',
          size: 3840,
          created_at: now - 25 * min,
          is_image: true,
          is_video: false,
          is_audio: false,
          url: demoBlueprintUrl
        }
      ],
      comments: [
        {
          id: 1,
          card_id: 1,
          author_id: 'dm_coder',
          author_role: 'coder',
          author_name: '林屿',
          kind: 'system',
          content: '林屿 确认接取了该任务，状态进入「进行中」',
          image_url: null,
          created_at: now - 120 * min
        },
        {
          id: 2,
          card_id: 1,
          author_id: 'dm_coder',
          author_role: 'coder',
          author_name: '林屿',
          kind: 'comment',
          content: '已上传交互演示录屏与前后端架构图，@策划 有空可以确认下播放效果。',
          image_url: null,
          created_at: now - 12 * min
        }
      ],
      history: [
        {
          id: 1,
          actor_id: 'dm_planner',
          actor_role: 'planner',
          actor_name: '阿青',
          action: 'card_created',
          summary: '阿青 创建了「界面交互流程录屏与主控台联调」并派发给 林屿',
          created_at: now - 140 * min
        },
        {
          id: 2,
          actor_id: 'dm_coder',
          actor_role: 'coder',
          actor_name: '林屿',
          action: 'card_accepted',
          summary: '林屿 确认接取了「界面交互流程录屏与主控台联调」',
          created_at: now - 120 * min
        },
        {
          id: 3,
          actor_id: 'dm_coder',
          actor_role: 'coder',
          actor_name: '林屿',
          action: 'attachment_added',
          summary: '林屿 给「界面交互流程录屏与主控台联调」上传了附件（demo-preview.mp4）',
          created_at: now - 20 * min
        }
      ]
    },
    {
      id: 2,
      room_id: 'demo_studio',
      title: '移动端适配规范与图标视觉验收',
      description: '已核查 390px 窄屏下的顶栏、四职能快捷 Tab 与详情抽屉底部按钮热区，无水平溢出。',
      status: 'review',
      priority: 'urgent',
      creator_id: 'dm_planner',
      creator_role: 'planner',
      creator_name: '阿青',
      assignee_id: 'dm_artist',
      assignee_role: 'artist',
      assignee_name: '苏砚',
      is_pool: false,
      is_blocked: false,
      blocker_note: '',
      created_at: now - 220 * min,
      updated_at: now - 35 * min,
      comment_count: 1,
      attachment_count: 0,
      mentioned_member_ids: ['dm_planner'],
      attachments: [],
      comments: [
        {
          id: 3,
          card_id: 2,
          author_id: 'dm_artist',
          author_role: 'artist',
          author_name: '苏砚',
          kind: 'handoff',
          content: '交付给 @阿青 验收\n交付说明：已完成手机端排版自检，切换至「策划」视角可体验验收/退回。',
          image_url: null,
          created_at: now - 35 * min
        }
      ],
      history: [
        {
          id: 4,
          actor_id: 'dm_planner',
          actor_role: 'planner',
          actor_name: '阿青',
          action: 'card_created',
          summary: '阿青 创建了「移动端适配规范与图标视觉验收」并派发给 苏砚',
          created_at: now - 220 * min
        },
        {
          id: 5,
          actor_id: 'dm_artist',
          actor_role: 'artist',
          actor_name: '苏砚',
          action: 'card_accepted',
          summary: '苏砚 确认接取了「移动端适配规范与图标视觉验收」',
          created_at: now - 160 * min
        },
        {
          id: 6,
          actor_id: 'dm_artist',
          actor_role: 'artist',
          actor_name: '苏砚',
          action: 'card_delivered',
          summary: '苏砚 交付了「移动端适配规范与图标视觉验收」等待 阿青 验收',
          created_at: now - 35 * min
        }
      ]
    },
    {
      id: 3,
      room_id: 'demo_studio',
      title: '任务历史轨迹字段文案核对',
      description: '请程序组认领后核对 card_updated / blocker_toggled 等动作对应的中文时间线标签。',
      status: 'todo',
      priority: 'normal',
      creator_id: 'dm_writer',
      creator_role: 'writer',
      creator_name: '知夏',
      assignee_id: null,
      assignee_role: 'coder',
      assignee_name: null,
      is_pool: true,
      is_blocked: true,
      blocker_note: '待确认新增动作字段是否需要额外高亮色',
      created_at: now - 85 * min,
      updated_at: now - 55 * min,
      comment_count: 0,
      attachment_count: 0,
      mentioned_member_ids: ['dm_coder'],
      attachments: [],
      comments: [],
      history: [
        {
          id: 7,
          actor_id: 'dm_writer',
          actor_role: 'writer',
          actor_name: '知夏',
          action: 'card_created',
          summary: '知夏 创建了「任务历史轨迹字段文案核对」并派给程序组（待认领）',
          created_at: now - 85 * min
        },
        {
          id: 8,
          actor_id: 'dm_writer',
          actor_role: 'writer',
          actor_name: '知夏',
          action: 'blocker_toggled',
          summary: '知夏 将「任务历史轨迹字段文案核对」标记为卡点（待确认新增动作字段是否需要额外高亮色）',
          created_at: now - 55 * min
        }
      ]
    }
  ];

  const activities = cards
    .flatMap((c) =>
      c.history.map((h) => ({
        ...h,
        room_id: 'demo_studio',
        card_id: c.id,
        card_title: c.title,
        target_member_ids: c.assignee_id ? [c.assignee_id] : ['dm_coder']
      }))
    )
    .sort((a, b) => b.id - a.id);

  const chatMessages = {
    group: [
      {
        id: 1,
        channel: 'group',
        sender_id: 'dm_planner',
        sender_role: 'planner',
        sender_name: '阿青',
        content: '@全体 当前为纯前端隔离演示沙盒，任何操作仅保存在本地浏览器会话中，不会写入真实数据库。',
        image_url: null,
        created_at: now - 50 * min
      },
      {
        id: 2,
        channel: 'group',
        sender_id: 'dm_coder',
        sender_role: 'coder',
        sender_name: '林屿',
        content: '可以点开 #001 试播内联视频和查看「历史轨迹」，也能在顶部一键切换策划 / 程序 / 美术 / 文案视角。',
        image_url: null,
        created_at: now - 15 * min
      }
    ]
  };

  return {
    activeRole: 'coder',
    members,
    cards,
    activities,
    chatMessages,
    nextCardId: 4,
    nextCommentId: 4,
    nextAttId: 103,
    nextActId: 9,
    nextMsgId: 3
  };
}

function hydrateCardSummary(c) {
  return {
    ...c,
    comment_count: (c.comments || []).length,
    attachment_count: (c.attachments || []).length,
    is_pool: !c.assignee_id
  };
}

export function createDemoAdapter(state) {
  let db = null;
  const createdObjectUrls = [];

  function revokeObjectUrls() {
    while (createdObjectUrls.length) {
      const u = createdObjectUrls.pop();
      try {
        URL.revokeObjectURL(u);
      } catch {}
    }
  }

  function loadFromSession() {
    try {
      const raw = sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.cards) && Array.isArray(parsed.members)) {
          // Restore bundled static URLs for seed attachments after reload
          for (const c of parsed.cards) {
            for (const a of c.attachments || []) {
              if (a.stored_name === 'demo-preview.mp4') a.url = demoVideoUrl;
              if (a.stored_name === 'demo-blueprint.svg') a.url = demoBlueprintUrl;
            }
          }
          return parsed;
        }
      }
    } catch {}
    return createSeedData();
  }

  function persist() {
    try {
      sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
    } catch {}
  }

  function syncState() {
    const me = db.members.find((m) => m.role === db.activeRole) || db.members[0];
    state.room = { id: 'demo_studio', name: '演示沙盒' };
    state.user = { id: me.id, room_id: me.room_id, role: me.role, name: me.name };
    state.members = db.members.map((m) => ({ ...m }));
    state.cards = db.cards.map(hydrateCardSummary);
    state.activities = db.activities.map((a) => ({ ...a }));
    state.onlineMembers = Object.fromEntries(db.members.map((m) => [m.id, true]));
    state.chatMessagesByChannel = { ...db.chatMessages };
    if (!state.activeTeamMobileRole) {
      state.activeTeamMobileRole = me.role;
    }
    if (state.activeCard) {
      const fresh = db.cards.find((c) => c.id === state.activeCard.id);
      state.activeCard = fresh ? JSON.parse(JSON.stringify(fresh)) : null;
    }
    persist();
  }

  function recordAction(card, action, summary, targetMemberIds = []) {
    const actor = state.user;
    const now = Date.now();
    const act = {
      id: db.nextActId++,
      room_id: 'demo_studio',
      actor_id: actor.id,
      actor_role: actor.role,
      actor_name: actor.name,
      action,
      card_id: card ? card.id : null,
      card_title: card ? card.title : null,
      target_member_ids: targetMemberIds,
      summary,
      created_at: now
    };
    db.activities.unshift(act);
    if (card) {
      card.history.push({
        id: act.id,
        actor_id: act.actor_id,
        actor_role: act.actor_role,
        actor_name: act.actor_name,
        action: act.action,
        summary: act.summary,
        created_at: act.created_at
      });
      card.updated_at = now;
    }
    return act;
  }

  return {
    async fetchMeta() {
      state.meta = {
        projectName: '需求黑板',
        roles: DEMO_ROLES,
        memberStates: DEMO_MEMBER_STATES,
        rooms: [{ id: 'demo_studio', name: '演示沙盒', member_count: 4, members: [] }]
      };
      return state.meta;
    },

    async init() {
      await this.fetchMeta();
      db = loadFromSession();
      state.notifications = { last_read_activity_id: 0, unread_count: 0, unread_items: [] };
      state.chatUnread = { byChannel: {}, total: 0 };
      syncState();
    },

    async loadState() {
      if (!db) db = loadFromSession();
      syncState();
    },

    switchRole(roleId) {
      if (!db.members.some((m) => m.role === roleId)) return;
      db.activeRole = roleId;
      state.activeTeamMobileRole = roleId;
      syncState();
      showToast(`已切换演示视角：${getRoleInfo(roleId, DEMO_ROLES).label}`);
    },

    reset() {
      revokeObjectUrls();
      db = createSeedData();
      state.activeCard = null;
      state.isCreateModalOpen = false;
      state.isActivityDrawerOpen = false;
      state.activeChatChannel = 'group';
      state.notifications = { last_read_activity_id: 0, unread_count: 0, unread_items: [] };
      state.chatUnread = { byChannel: {}, total: 0 };
      try {
        sessionStorage.removeItem(DEMO_STORAGE_KEY);
      } catch {}
      syncState();
      showToast('演示沙盒已重置');
    },

    async updateMyStatus(nextState, todayFocus) {
      const m = db.members.find((x) => x.id === state.user.id);
      if (m) {
        m.state = nextState;
        m.today_focus = todayFocus;
      }
      recordAction(null, 'status_updated', `${state.user.name} 更新了今日在做：${todayFocus || '（暂无填写）'}`);
      syncState();
      showToast('今日进度已更新（沙盒）');
    },

    async createCard(payload) {
      const now = Date.now();
      const targetMember = payload.assignee_member_id
        ? db.members.find((m) => m.id === payload.assignee_member_id)
        : null;
      const roleId = targetMember ? targetMember.role : (payload.assignee_role || 'coder');
      const isSelf = targetMember && targetMember.id === state.user.id;
      const card = {
        id: db.nextCardId++,
        room_id: 'demo_studio',
        title: payload.title,
        description: payload.description || '',
        status: isSelf ? 'in_progress' : 'todo',
        priority: payload.priority || 'normal',
        creator_id: state.user.id,
        creator_role: state.user.role,
        creator_name: state.user.name,
        assignee_id: targetMember ? targetMember.id : null,
        assignee_role: roleId,
        assignee_name: targetMember ? targetMember.name : null,
        is_pool: !targetMember,
        is_blocked: Boolean(payload.is_blocked),
        blocker_note: payload.blocker_note || '',
        created_at: now,
        updated_at: now,
        mentioned_member_ids: [],
        attachments: [],
        comments: [],
        history: []
      };
      db.cards.unshift(card);
      const targetLabel = targetMember ? targetMember.name : `${getRoleInfo(roleId, DEMO_ROLES).label}组（待认领）`;
      recordAction(card, 'card_created', `${state.user.name} 创建了「${card.title}」并派发给 ${targetLabel}`);
      syncState();
      return { card };
    },

    async openCardDetail(cardId) {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) throw new Error('未找到该演示任务');
      state.pendingCommentImageUrl = null;
      state.activeCard = JSON.parse(JSON.stringify(card));
      return state.activeCard;
    },

    async acceptCard(cardId) {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) return;
      card.assignee_id = state.user.id;
      card.assignee_name = state.user.name;
      card.is_pool = false;
      card.status = 'in_progress';
      recordAction(card, 'card_accepted', `${state.user.name} 确认接取了「${card.title}」`);
      syncState();
      showToast('已确认接取（沙盒）');
    },

    async deliverCard(cardId, note = '', isSelf = false) {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) return;
      card.status = isSelf ? 'done' : 'review';
      card.comments.push({
        id: db.nextCommentId++,
        card_id: card.id,
        author_id: state.user.id,
        author_role: state.user.role,
        author_name: state.user.name,
        kind: 'handoff',
        content: isSelf ? '已标记完成' : `交付给 @${card.creator_name} 验收${note ? `\n交付说明：${note}` : ''}`,
        image_url: null,
        created_at: Date.now()
      });
      recordAction(
        card,
        isSelf ? 'card_completed' : 'card_delivered',
        isSelf ? `${state.user.name} 完成了「${card.title}」` : `${state.user.name} 交付了「${card.title}」等待 ${card.creator_name} 验收`
      );
      syncState();
      showToast(isSelf ? '已标记完成（沙盒）' : '已交付验收（沙盒）');
    },

    async reviewCard(cardId, decision, note = '') {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) return;
      const approved = decision === 'approve';
      card.status = approved ? 'done' : 'in_progress';
      card.comments.push({
        id: db.nextCommentId++,
        card_id: card.id,
        author_id: state.user.id,
        author_role: state.user.role,
        author_name: state.user.name,
        kind: 'handoff',
        content: approved ? `验收通过，确认完成${note ? `：${note}` : ''}` : `退回修改${note ? `\n修改意见：${note}` : ''}`,
        image_url: null,
        created_at: Date.now()
      });
      recordAction(
        card,
        approved ? 'card_approved' : 'card_rejected',
        approved ? `${state.user.name} 验收通过了「${card.title}」` : `${state.user.name} 退回了「${card.title}」请修改`
      );
      syncState();
      showToast(approved ? '已验收完成（沙盒）' : '已退回修改（沙盒）');
    },

    async updateCard(cardId, patch, toastMsg = '已保存') {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) return;
      const prevBlocked = card.is_blocked;
      if (patch.title !== undefined) card.title = patch.title;
      if (patch.description !== undefined) card.description = patch.description;
      if (patch.priority !== undefined) card.priority = patch.priority;
      if (patch.is_blocked !== undefined) card.is_blocked = Boolean(patch.is_blocked);
      if (patch.blocker_note !== undefined) card.blocker_note = patch.blocker_note;
      if (prevBlocked !== card.is_blocked) {
        recordAction(
          card,
          'blocker_toggled',
          card.is_blocked ? `${state.user.name} 标记「${card.title}」为卡点` : `${state.user.name} 解除了「${card.title}」卡点`
        );
      } else {
        recordAction(card, 'card_updated', `${state.user.name} 更新了「${card.title}」规格`);
      }
      syncState();
      if (toastMsg) showToast(`${toastMsg}（沙盒）`);
    },

    async handoffCard(cardId, payload, targetLabel = '') {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) return;
      const member = payload.to_member_id ? db.members.find((m) => m.id === payload.to_member_id) : null;
      card.assignee_id = member ? member.id : null;
      card.assignee_name = member ? member.name : null;
      card.assignee_role = member ? member.role : (payload.to_role || card.assignee_role);
      card.status = member && member.id === state.user.id ? card.status : 'todo';
      recordAction(card, 'card_handoff', `${state.user.name} 将「${card.title}」转派给 ${targetLabel || card.assignee_name || '职能组'}`);
      syncState();
      showToast(`已转派给 ${targetLabel || '目标队友'}（沙盒）`);
    },

    async deleteCard(cardId) {
      const idx = db.cards.findIndex((c) => c.id === cardId);
      if (idx === -1) return;
      const [removed] = db.cards.splice(idx, 1);
      recordAction(null, 'card_deleted', `${state.user.name} 撤回/删除了「${removed.title}」`);
      state.activeCard = null;
      syncState();
      showToast('已删除（沙盒）');
    },

    async addComment(cardId, content, imageUrl = null) {
      const card = db.cards.find((c) => c.id === cardId);
      if (!card) return;
      card.comments.push({
        id: db.nextCommentId++,
        card_id: card.id,
        author_id: state.user.id,
        author_role: state.user.role,
        author_name: state.user.name,
        kind: 'comment',
        content: content || (imageUrl ? '[图片]' : ''),
        image_url: imageUrl,
        created_at: Date.now()
      });
      recordAction(card, 'comment_added', `${state.user.name} 评论了「${card.title}」`);
      syncState();
    },

    async uploadFile(file, cardId = null) {
      const url = URL.createObjectURL(file);
      createdObjectUrls.push(url);
      const mime = file.type || '';
      const isImage = /^image\//.test(mime) || /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name || '');
      const isVideo = /^video\/(mp4|webm)/.test(mime) || /\.(mp4|webm)$/i.test(file.name || '');
      const isAudio = /^audio\//.test(mime) || /\.(mp3|wav|ogg)$/i.test(file.name || '');

      if (cardId !== null) {
        const card = db.cards.find((c) => c.id === cardId);
        if (!card) throw new Error('未找到目标卡片');
        const att = {
          id: db.nextAttId++,
          card_id: card.id,
          uploader_id: state.user.id,
          uploader_role: state.user.role,
          uploader_name: state.user.name,
          filename: file.name || 'local-file',
          stored_name: file.name || 'local-file',
          mime_type: mime || (isVideo ? 'video/mp4' : isAudio ? 'audio/mpeg' : 'application/octet-stream'),
          size: file.size || 0,
          created_at: Date.now(),
          is_image: isImage,
          is_video: isVideo,
          is_audio: isAudio,
          url
        };
        card.attachments.unshift(att);
        recordAction(card, 'attachment_added', `${state.user.name} 给「${card.title}」上传了本地附件（${att.filename}）`);
        syncState();
        return { attachment: att, card };
      }

      return { url, filename: file.name || 'local-image', mime_type: mime, size: file.size || 0 };
    },

    async deleteAttachment(attId) {
      for (const card of db.cards) {
        const idx = card.attachments.findIndex((a) => a.id === attId);
        if (idx !== -1) {
          card.attachments.splice(idx, 1);
          syncState();
          return;
        }
      }
    },

    markNotificationsRead() {
      state.notifications.last_read_activity_id = db.activities[0]?.id || 0;
    },

    async loadChatChannel(channel) {
      if (!db.chatMessages[channel]) {
        db.chatMessages[channel] = [];
      }
      state.chatMessagesByChannel = { ...db.chatMessages };
      return db.chatMessages[channel];
    },

    async sendChatMessage(channel, content, imageUrl = null) {
      if (!db.chatMessages[channel]) db.chatMessages[channel] = [];
      const msg = {
        id: db.nextMsgId++,
        channel,
        sender_id: state.user.id,
        sender_role: state.user.role,
        sender_name: state.user.name,
        content,
        image_url: imageUrl,
        created_at: Date.now()
      };
      db.chatMessages[channel].push(msg);
      syncState();
      return { message: msg };
    }
  };
}
