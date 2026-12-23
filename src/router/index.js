import { createRouter, createWebHistory } from 'vue-router';
import HomeView from '../views/HomeView.vue';
import WorkspaceView from '../views/WorkspaceView.vue';
import AdminView from '../views/AdminView.vue';
import ConnectView from '../views/ConnectView.vue';

const routes = [
  {
    path: '/home',
    name: 'home',
    component: HomeView,
    meta: { title: '项目概览 // WORKSPACE OS' }
  },
  {
    path: '/connect',
    name: 'connect',
    component: ConnectView,
    meta: { title: '数据源接入 // WORKSPACE OS' }
  },
  {
    path: '/admin',
    name: 'admin',
    component: AdminView,
    meta: { title: '管理员控制台 // WORKSPACE OS' }
  },
  {
    path: '/demo',
    name: 'demo',
    component: WorkspaceView,
    props: { demoMode: true, page: 'mine' },
    meta: { title: '演示沙盒 // WORKSPACE OS' }
  },
  {
    path: '/demo/mine',
    name: 'demo-mine',
    component: WorkspaceView,
    props: { demoMode: true, page: 'mine' },
    meta: { title: '演示沙盒 // 需要我处理' }
  },
  {
    path: '/demo/team',
    name: 'demo-team',
    component: WorkspaceView,
    props: { demoMode: true, page: 'team' },
    meta: { title: '演示沙盒 // 全队进度' }
  },
  {
    path: '/demo/chat',
    name: 'demo-chat',
    component: WorkspaceView,
    props: { demoMode: true, page: 'chat' },
    meta: { title: '演示沙盒 // 团队对话' }
  },
  {
    path: '/r/:roomId',
    name: 'room-entry',
    component: WorkspaceView,
    props: { demoMode: false, page: 'mine' },
    meta: { title: '需求黑板 // WORKSPACE OS' }
  },
  {
    path: '/',
    name: 'workspace',
    component: WorkspaceView,
    props: { demoMode: false, page: 'mine' },
    meta: { title: '需求黑板 // WORKSPACE OS' }
  },
  {
    path: '/mine',
    name: 'mine',
    component: WorkspaceView,
    props: { demoMode: false, page: 'mine' },
    meta: { title: '需要我处理 // WORKSPACE OS' }
  },
  {
    path: '/team',
    name: 'team',
    component: WorkspaceView,
    props: { demoMode: false, page: 'team' },
    meta: { title: '全队进度 // WORKSPACE OS' }
  },
  {
    path: '/chat',
    name: 'chat',
    component: WorkspaceView,
    props: { demoMode: false, page: 'chat' },
    meta: { title: '团队对话 // WORKSPACE OS' }
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/'
  }
];

const router = createRouter({
  history: createWebHistory(),
  routes
});

router.afterEach((to) => {
  document.title = to.meta?.title || '需求黑板 // WORKSPACE OS';
});

export default router;
