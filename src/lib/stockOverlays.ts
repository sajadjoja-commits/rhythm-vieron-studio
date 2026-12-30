// Bundled, fully offline stock overlay library.
//
// The manifest is generated together with the local PNG/MP4 assets by
// scripts/generate-stock-overlays.mjs, so the catalog stays in sync with the
// files shipped in public/audio/stock-overlays and the staging verification.

import { STOCK_OVERLAYS_MANIFEST } from "@/data/stockOverlays.generated";

export type StockOverlayCategory = "colors" | "backgrounds" | "nature" | "ads" | "shapes";
export type StockOverlayCategoryFilter = "all" | StockOverlayCategory;
export type StockOverlayType = "image" | "video";

export interface StockOverlayCategoryInfo {
  id: StockOverlayCategory;
  nameAr: string;
  nameEn: string;
}

export interface StockOverlayItem {
  id: string;
  category: StockOverlayCategory;
  type: StockOverlayType;
  nameAr: string;
  nameEn: string;
  src: string;
  width: number;
  height: number;
  duration?: number;
  tagsAr: readonly string[];
  tagsEn: readonly string[];
}

export const STOCK_OVERLAY_CATEGORIES: readonly StockOverlayCategoryInfo[] =
  STOCK_OVERLAYS_MANIFEST.categories as readonly StockOverlayCategoryInfo[];

export const STOCK_OVERLAY_ITEMS: readonly StockOverlayItem[] =
  STOCK_OVERLAYS_MANIFEST.items as readonly StockOverlayItem[];

export const STOCK_OVERLAY_LICENSE = STOCK_OVERLAYS_MANIFEST.license;

export const STOCK_OVERLAY_ROOT = "/audio/stock-overlays";

const CATEGORY_LABELS: Record<StockOverlayCategory, { ar: string; en: string }> = {
  colors: { ar: "ألوان سادة", en: "Solid Colors" },
  backgrounds: { ar: "خلفيات", en: "Backgrounds" },
  nature: { ar: "مناظر طبيعية", en: "Nature" },
  ads: { ar: "فيديوهات إعلانية", en: "Ad Videos" },
  shapes: { ar: "أشكال وملصقات", en: "Shapes & Stickers" },
};

export function getStockOverlayCategoryLabel(
  category: StockOverlayCategory,
  lang: "ar" | "en"
): string {
  return CATEGORY_LABELS[category]?.[lang] ?? category;
}

export function stockOverlayDisplayName(item: StockOverlayItem, lang: "ar" | "en"): string {
  return lang === "en" ? item.nameEn : item.nameAr;
}

export function stockOverlayFileExtension(item: StockOverlayItem): string {
  const fromSrc = item.src.split("?")[0].split(".").pop();
  if (fromSrc && fromSrc.length <= 5) return fromSrc.toLowerCase();
  return item.type === "video" ? "mp4" : "png";
}

export function stockOverlayFileName(item: StockOverlayItem, lang: "ar" | "en"): string {
  // Keep the friendly localized title as the display name in the layers list.
  return `${stockOverlayDisplayName(item, lang)}.${stockOverlayFileExtension(item)}`;
}

/** Default overlay scale per category so stock items look sensible when added. */
export function stockOverlayDefaultScale(item: StockOverlayItem): number {
  switch (item.category) {
    case "colors":
    case "backgrounds":
    case "nature":
      return 0.55;
    case "ads":
      return 0.55;
    case "shapes":
    default:
      return 0.42;
  }
}

/** Default display duration (seconds) for an added stock overlay. */
export function stockOverlayDefaultDuration(item: StockOverlayItem): number {
  if (item.type === "video" && typeof item.duration === "number" && item.duration > 0) {
    return item.duration;
  }
  return 4;
}

export function getStockOverlayCounts(
  items: readonly StockOverlayItem[] = STOCK_OVERLAY_ITEMS
): Record<StockOverlayCategoryFilter, number> {
  const counts: Record<StockOverlayCategoryFilter, number> = {
    all: items.length,
    colors: 0,
    backgrounds: 0,
    nature: 0,
    ads: 0,
    shapes: 0,
  };
  for (const item of items) {
    if (item.category in counts) counts[item.category] += 1;
  }
  return counts;
}

export interface StockOverlayFilterOptions {
  query?: string;
  category?: StockOverlayCategoryFilter;
  lang?: "ar" | "en";
  items?: readonly StockOverlayItem[];
}

/**
 * Case-insensitive, diacritic-tolerant search across both languages so an
 * Arabic query finds an item even while the UI is in English and vice versa.
 */
export function filterStockOverlays({
  query = "",
  category = "all",
  items = STOCK_OVERLAY_ITEMS,
}: StockOverlayFilterOptions = {}): StockOverlayItem[] {
  const normalizedQuery = normalizeSearchText(query);
  return items.filter((item) => {
    if (category !== "all" && item.category !== category) return false;
    if (!normalizedQuery) return true;
    const haystack = normalizeSearchText(
      [
        item.id,
        item.nameAr,
        item.nameEn,
        getStockOverlayCategoryLabel(item.category, "ar"),
        getStockOverlayCategoryLabel(item.category, "en"),
        ...item.tagsAr,
        ...item.tagsEn,
        item.type === "video" ? "video فيديو" : "image صورة",
      ].join(" ")
    );
    // Every whitespace-separated token must appear (supports "red solid").
    return normalizedQuery
      .split(/\s+/)
      .filter(Boolean)
      .every((token) => haystack.includes(token));
  });
}

function normalizeSearchText(value: string): string {
  return (value || "")
    .toString()
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    // Drop Arabic combining marks (hamza above/below, tashkeel) left by NFKD.
    .replace(/[\u064B-\u065F\u0670]/g, "")
    // Normalize common Arabic letter variants so أ/إ/آ match ا and ة matches ه.
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

/**
 * Loads a bundled stock asset as a File so it can be added through the normal
 * `addOverlay(file)` path (blob URL, preview, export and project persistence
 * all keep working without special cases).
 */
export async function fetchStockOverlayFile(
  item: StockOverlayItem,
  lang: "ar" | "en" = "ar",
  fetchImpl: typeof fetch = fetch
): Promise<File> {
  const response = await fetchImpl(item.src);
  if (!response.ok) {
    throw new Error(`Stock overlay asset unavailable (${response.status}): ${item.src}`);
  }
  const blob = await response.blob();
  const fallbackType = item.type === "video" ? "video/mp4" : "image/png";
  const type = blob.type || fallbackType;
  return new File([blob], stockOverlayFileName(item, lang), { type });
}
