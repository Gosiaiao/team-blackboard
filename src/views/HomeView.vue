<script setup>
import { RouterLink } from 'vue-router';
import { useTheme } from '../composables/useTheme.js';
import demoVideoUrl from '../assets/demo-preview.mp4';

const { themeLabel, toggleTheme } = useTheme();

const techTags = ['Vue 3', 'Vue Router', 'Vite', 'Node.js 22', 'node:sqlite', 'SSE 实时推送', 'HTTP Range 206', '响应式布局'];

const workflowSteps = [
  { num: '01', title: '派发 / 待认领', desc: '可指派具体成员，或投递至职能组公共池，组内先接先得防撞单。', cls: '' },
  { num: '02', title: '确认接取 / 进行中', desc: '接取后锁定负责人；执行人可标卡点、传附件、转派并记录轨迹。', cls: 'is-active' },
  { num: '03', title: '交付待验收', desc: '上传截图、演示视频或源文件后提交验收，发起人收到即时提醒。', cls: 'is-review' },
  { num: '04', title: '验收完成 / 退回', desc: '仅发起人决定通过或打回修改，全程留痕，杜绝需求失真与漏单。', cls: '' }
];

const features = [
  {
    title: '角色优先队列与搜索排序',
    desc: '默认聚焦「需要我处理」待办，内置实时关键词搜索、优先级/卡点筛选及重要度优先排序，任务变多依然清爽。'
  },
  {
    title: '单任务全链路历史轨迹',
    desc: '详情抽屉双页签切换讨论与历史轨迹，完整记录创建、接取、规格变更、卡点、附件、转派、交付与验收过程。'
  },
  {
    title: '多媒体附件内联流式预览',
    desc: '服务端原生支持 HTTP Range 206 分片传输，任务内可直接播放 .mp4/.webm 录屏、试听音频并预览高清图片（上限 100MB）。'
  },
  {
    title: '支持 BYOB 数据自管（方案 A / C）',
    desc: '本站点可作为公共前端外壳运行，管理员可在「数据源接入」连接自己的免费 Supabase 或 Docker 自托管后端，并通过 #c= 锚点链接实现零主站泄密一键直达。'
  }
];
</script>

<template>
  <div class="home-shell">
    <header class="topbar">
      <div class="topbar-group topbar-left">
        <div class="brand">
          <span class="brand-box" aria-hidden="true"><span class="brand-box-pip"></span></span>
          <div class="brand-stack">
            <span class="brand-name">需求黑板</span>
            <span class="brand-code">PROJECT // OVERVIEW</span>
          </div>
        </div>
        <nav class="nav-tabs" aria-label="主导航">
          <RouterLink to="/home" class="nav-tab active" style="text-decoration:none;">
            <span class="nav-idx">01</span><span>项目概览</span>
          </RouterLink>
          <RouterLink to="/connect" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">02</span><span>数据源接入</span>
          </RouterLink>
          <RouterLink to="/demo" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">03</span><span>交互沙盒</span>
          </RouterLink>
          <RouterLink to="/" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">04</span><span>团队工作台</span>
          </RouterLink>
          <RouterLink to="/admin" class="nav-tab" style="text-decoration:none;">
            <span class="nav-idx">05</span><span>管理控制台</span>
          </RouterLink>
        </nav>
      </div>
      <div class="topbar-group topbar-right">
        <button type="button" class="btn-secondary btn-sm js-theme-toggle" @click="toggleTheme">
          THEME: <span class="js-theme-label">{{ themeLabel }}</span>
        </button>
      </div>
    </header>

    <main class="home-main">
      <section class="home-hero">
        <article class="home-hero-card">
          <div class="dossier-kicker">
            <i class="sq"></i>
            <span>MULTI-ROOM COLLABORATION PLATFORM</span>
          </div>
          <h1 class="home-title">需求黑板 // WORKSPACE OS</h1>
          <p class="home-lead">
            面向 <strong>策划 / 程序 / 美术 / 文案</strong> 跨职能小团队的轻量级需求流转、多媒体交付与实时沟通平台。前端基于 Vue 3 + Vue Router + Vite 重构，服务端保持 Node.js 22 零运行时依赖与 SQLite 单库持久化。
          </p>
          <div class="home-tech-row">
            <span v-for="t in techTags" :key="t" class="tag">{{ t }}</span>
          </div>
          <div class="home-cta-row">
            <RouterLink to="/demo" class="btn-primary" style="text-decoration:none;">
              <span>免登录体验交互沙盒</span>
              <svg class="i-arrow-sm" viewBox="0 0 16 12" aria-hidden="true">
                <rect y="5" width="14" height="2" />
                <rect x="9" y="1" width="7" height="2" transform="rotate(45 9 2)" />
                <rect x="9" y="9" width="7" height="2" transform="rotate(-45 9 10)" />
              </svg>
            </RouterLink>
            <RouterLink to="/" class="btn-secondary" style="text-decoration:none;">进入团队工作台</RouterLink>
            <RouterLink to="/connect" class="btn-secondary" style="text-decoration:none;">接入自有数据库/后端</RouterLink>
            <RouterLink to="/admin?mode=create" class="btn-secondary" style="text-decoration:none;">创建私有房间</RouterLink>
          </div>
        </article>

        <aside class="home-media-card">
          <div class="dossier-kicker" style="margin-bottom:10px;">
            <i class="lime-sq"></i>
            <span>PREVIEW // WORKFLOW STREAM (.MP4)</span>
          </div>
          <video controls preload="metadata" playsinline :src="demoVideoUrl"></video>
          <p class="muted-text" style="margin:10px 0 0;">
            内置短录屏预览（服务端支持 HTTP Range 206 分片拖曳播放）；进入「交互沙盒」可在 #001 任务中直接体验附件预览与历史轨迹追踪。
          </p>
        </aside>
      </section>

      <section class="home-panel">
        <div class="section-head" style="margin-bottom:12px;">
          <h2><i class="sq-sm"></i>四阶段强约束协作闭环 <span class="sec-en">WORKFLOW</span></h2>
          <span class="mono-sub">TODO → ACTIVE → REVIEW → DONE</span>
        </div>
        <div class="home-workflow">
          <div v-for="s in workflowSteps" :key="s.num" class="home-step" :class="s.cls">
            <div class="home-step-num">STEP {{ s.num }}</div>
            <div class="home-step-title">{{ s.title }}</div>
            <div class="home-step-desc">{{ s.desc }}</div>
          </div>
        </div>
      </section>

      <section class="home-feature-grid">
        <article v-for="f in features" :key="f.title" class="home-feature-card">
          <h3>{{ f.title }}</h3>
          <p>{{ f.desc }}</p>
        </article>
      </section>
    </main>

    <footer class="auth-footer" style="padding:14px 20px;border-top:1px solid var(--faint);background:var(--card);">
      <div class="auth-footer-l">
        <span class="footer-bar"></span>
        <span>BLACKBOARD · VUE 3 + NODE 22</span>
      </div>
      <div class="auth-footer-r">
        <RouterLink to="/demo" class="footer-action" style="text-decoration:none;">■ SANDBOX</RouterLink>
        <span class="footer-sep"></span>
        <RouterLink to="/" class="footer-action" style="text-decoration:none;">■ WORKSPACE</RouterLink>
        <span class="footer-sep"></span>
        <span>POWERED BY <b>STUDIO OS</b></span>
      </div>
    </footer>
  </div>
</template>
