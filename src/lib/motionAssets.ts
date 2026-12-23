/**
 * Ready-made motion assets bundled with the app.
 *
 * Every entry is a local vector asset shipped under /motion/ (no downloads,
 * no remote fonts or images). They are inserted as ordinary image overlays so
 * the existing overlay engine previews and exports them identically.
 */

export type ReadyMotionCategory = "badge" | "shape" | "frame";

export interface ReadyMotionAsset {
  id: string;
  name: string;
  nameEn: string;
  url: string;
  width: number;
  height: number;
  category: ReadyMotionCategory;
  /** Default on-timeline duration in seconds. */
  defaultDuration: number;
}

export const READY_MOTION_ASSETS: ReadyMotionAsset[] = [
  {
    id: "ready-subscribe",
    name: "زر اشتراك",
    nameEn: "Subscribe button",
    url: "/motion/subscribe-badge.svg",
    width: 512,
    height: 180,
    category: "badge",
    defaultDuration: 3,
  },
  {
    id: "ready-heart",
    name: "قلب إعجاب",
    nameEn: "Like heart",
    url: "/motion/like-heart.svg",
    width: 320,
    height: 320,
    category: "badge",
    defaultDuration: 2.5,
  },
  {
    id: "ready-bell",
    name: "جرس التنبيه",
    nameEn: "Notification bell",
    url: "/motion/bell-alert.svg",
    width: 300,
    height: 320,
    category: "badge",
    defaultDuration: 2.5,
  },
  {
    id: "ready-fire",
    name: "شارة نار",
    nameEn: "Fire badge",
    url: "/motion/fire-burst.svg",
    width: 320,
    height: 360,
    category: "badge",
    defaultDuration: 2.5,
  },
  {
    id: "ready-star",
    name: "نجمة جديدة",
    nameEn: "New star burst",
    url: "/motion/star-burst.svg",
    width: 360,
    height: 360,
    category: "shape",
    defaultDuration: 2.5,
  },
  {
    id: "ready-arrow",
    name: "سهم منحني",
    nameEn: "Curved arrow",
    url: "/motion/arrow-curved.svg",
    width: 320,
    height: 320,
    category: "shape",
    defaultDuration: 2.5,
  },
  {
    id: "ready-comment",
    name: "فقاعة تعليق",
    nameEn: "Comment bubble",
    url: "/motion/comment-bubble.svg",
    width: 400,
    height: 300,
    category: "shape",
    defaultDuration: 2.5,
  },
  {
    id: "ready-location",
    name: "دبوس موقع",
    nameEn: "Location pin",
    url: "/motion/location-pin.svg",
    width: 300,
    height: 360,
    category: "badge",
    defaultDuration: 2.5,
  },
  {
    id: "ready-lower-third",
    name: "شريط سفلي",
    nameEn: "Lower third bar",
    url: "/motion/lower-third.svg",
    width: 640,
    height: 160,
    category: "frame",
    defaultDuration: 4,
  },
];

export const READY_MOTION_CATEGORIES: Array<{ id: ReadyMotionCategory; labelAr: string; labelEn: string }> = [
  { id: "badge", labelAr: "شارات", labelEn: "Badges" },
  { id: "shape", labelAr: "أشكال", labelEn: "Shapes" },
  { id: "frame", labelAr: "إطارات", labelEn: "Frames" },
];
