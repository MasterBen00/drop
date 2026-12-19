import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import './style.css'
import App from './App.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'create', component: () => import('./pages/CreatePage.vue') },
    { path: '/demo', name: 'demo', component: () => import('./pages/DemoPage.vue') },
    { path: '/s/:id', name: 'reveal', component: () => import('./pages/RevealPage.vue') },
    { path: '/m/:id', name: 'manage', component: () => import('./pages/ManagePage.vue') },
    { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('./pages/NotFoundPage.vue') },
  ],
  scrollBehavior: () => ({ top: 0 }),
})

createApp(App).use(router).mount('#app')
