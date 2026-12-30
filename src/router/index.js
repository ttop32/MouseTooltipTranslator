// import { createRouter, createWebHistory } from "vue-router";
import {
  createRouter,
  createWebHistory,
  createWebHashHistory,
} from "vue-router";
import { routes } from "vue-router/auto-routes";

// import PopupView from "/src/views/PopupView.vue";
// import AboutView from "/src/views/AboutView.vue";
// import HistoryView from "/src/views/HistoryView.vue";

// use auto router, vue-router/unplugin
const router = createRouter({
  // history: createWebHistory("/popup.html"),
  history: createWebHashHistory(),
  routes,
});

export default router;
