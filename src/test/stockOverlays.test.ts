import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  STOCK_OVERLAY_CATEGORIES,
  STOCK_OVERLAY_ITEMS,
  STOCK_OVERLAY_LICENSE,
  filterStockOverlays,
  fetchStockOverlayFile,
  getStockOverlayCategoryLabel,
  getStockOverlayCounts,
  stockOverlayDefaultDuration,
  stockOverlayDefaultScale,
  stockOverlayDisplayName,
  stockOverlayFileExtension,
  stockOverlayFileName,
  type StockOverlayItem,
} from "@/lib/stockOverlays";

const ITEMS = STOCK_OVERLAY_ITEMS as readonly StockOverlayItem[];

describe("bundled stock overlay library", () => {
  it("ships a complete manifest with colors, backgrounds, nature, ads and shapes", () => {
    expect(ITEMS.length).toBeGreaterThanOrEqual(40);
    expect(STOCK_OVERLAY_LICENSE.toLowerCase()).toContain("original");
    const categories = STOCK_OVERLAY_CATEGORIES.map((c) => c.id);
    expect(categories).toEqual(["colors", "backgrounds", "nature", "ads", "shapes"]);

    const counts = getStockOverlayCounts(ITEMS);
    expect(counts.all).toBe(ITEMS.length);
    expect(counts.colors).toBeGreaterThanOrEqual(12);
    expect(counts.backgrounds).toBeGreaterThanOrEqual(8);
    expect(counts.nature).toBeGreaterThanOrEqual(8);
    expect(counts.ads).toBeGreaterThanOrEqual(4);
    expect(counts.shapes).toBeGreaterThanOrEqual(6);
    expect(categories.reduce((sum, id) => sum + counts[id as keyof typeof counts], 0)).toBe(counts.all);
  });

  it("includes solid black, red and green images and at least one vertical ad video", () => {
    for (const id of ["color-black", "color-red", "color-green"]) {
      const item = ITEMS.find((i) => i.id === id);
      expect(item).toBeTruthy();
      expect(item?.category).toBe("colors");
      expect(item?.type).toBe("image");
    }
    const ads = ITEMS.filter((i) => i.category === "ads");
    expect(ads.every((a) => a.type === "video")).toBe(true);
    for (const ad of ads) {
      expect(ad.src.endsWith(".mp4")).toBe(true);
      expect(ad.height).toBeGreaterThan(ad.width);
      expect(ad.duration).toBeGreaterThan(0);
    }
  });

  it("has unique ids and every referenced asset exists locally on disk", () => {
    const ids = new Set<string>();
    for (const item of ITEMS) {
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
      expect(item.src.startsWith("/audio/stock-overlays/")).toBe(true);
      expect(item.width).toBeGreaterThan(0);
      expect(item.height).toBeGreaterThan(0);
      expect(item.tagsAr.length).toBeGreaterThan(0);
      expect(item.tagsEn.length).toBeGreaterThan(0);
      const diskPath = path.resolve(process.cwd(), "public", item.src.replace(/^\//, ""));
      expect(fs.existsSync(diskPath), `missing stock asset ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(100);
    }
    const manifestPath = path.resolve(process.cwd(), "public/audio/stock-overlays/manifest.json");
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    expect(manifest.items).toHaveLength(ITEMS.length);
    expect(manifest.categories).toHaveLength(STOCK_OVERLAY_CATEGORIES.length);
  });

  it("searches by Arabic and English names, tags and categories", () => {
    const byArabicColor = filterStockOverlays({ query: "أحمر" }).map((i) => i.id);
    expect(byArabicColor).toContain("color-red");

    // Arabic letter variants (ا instead of أ) still match.
    const variant = filterStockOverlays({ query: "احمر" }).map((i) => i.id);
    expect(variant).toContain("color-red");

    const red = filterStockOverlays({ query: "red" }).map((i) => i.id);
    expect(red).toContain("color-red");
    expect(red).not.toContain("color-green");

    const ocean = filterStockOverlays({ query: "ocean" }).map((i) => i.id);
    expect(ocean).toEqual(expect.arrayContaining(["bg-ocean-gradient", "nature-sunset-beach", "nature-ocean-waves-loop"]));

    const natureVideos = filterStockOverlays({ query: "video", category: "nature" });
    expect(natureVideos.length).toBeGreaterThanOrEqual(2);
    expect(natureVideos.every((i) => i.type === "video" && i.category === "nature")).toBe(true);

    const arabicSearch = filterStockOverlays({ query: "إعلان" }).map((i) => i.category);
    expect(new Set(arabicSearch)).toEqual(new Set(["ads"]));

    const adsOnly = filterStockOverlays({ category: "ads" });
    expect(adsOnly.every((i) => i.category === "ads")).toBe(true);

    // Multiple tokens must all match (AND semantics).
    const multiToken = filterStockOverlays({ query: "solid green" }).map((i) => i.id);
    expect(multiToken).toEqual(["color-green"]);

    expect(filterStockOverlays({ query: "لا-يوجد-عنصر-كهذا" })).toEqual([]);
    expect(filterStockOverlays({})).toHaveLength(ITEMS.length);
  });

  it("produces localized display names, filenames and sensible defaults", () => {
    const green = ITEMS.find((i) => i.id === "color-green")!;
    expect(stockOverlayDisplayName(green, "en")).toBe("Green Solid");
    expect(stockOverlayDisplayName(green, "ar")).toContain("أخضر");
    expect(stockOverlayFileExtension(green)).toBe("png");
    expect(stockOverlayFileName(green, "en")).toBe("Green Solid.png");
    expect(stockOverlayDefaultDuration(green)).toBe(4);
    expect(stockOverlayDefaultScale(green)).toBeGreaterThan(0.4);

    const ad = ITEMS.find((i) => i.category === "ads")!;
    expect(stockOverlayFileExtension(ad)).toBe("mp4");
    expect(stockOverlayFileName(ad, "en").endsWith(".mp4")).toBe(true);
    expect(stockOverlayDefaultDuration(ad)).toBeCloseTo(ad.duration!, 5);

    expect(getStockOverlayCategoryLabel("colors", "en")).toBe("Solid Colors");
    expect(getStockOverlayCategoryLabel("colors", "ar")).toBeTruthy();
  });

  it("fetches a bundled asset as a File and fails loudly when the asset cannot be loaded", async () => {
    const item = ITEMS.find((i) => i.id === "color-black")!;
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    const fetchOk = vi.fn(async () => ({ ok: true, status: 200, blob: async () => blob })) as unknown as typeof fetch;
    const file = await fetchStockOverlayFile(item, "en", fetchOk);
    expect(fetchOk).toHaveBeenCalledWith(item.src);
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("Black Solid.png");
    expect(file.type).toBe("image/png");
    expect(file.size).toBe(4);

    const fetchMissing = vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob() })) as unknown as typeof fetch;
    await expect(fetchStockOverlayFile(item, "en", fetchMissing)).rejects.toThrow(/Stock overlay asset unavailable/);

    const fetchRejects = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    await expect(fetchStockOverlayFile(item, "en", fetchRejects)).rejects.toThrow("network down");
  });
});
