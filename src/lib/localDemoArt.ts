/**
 * Local, deterministic demo artwork for filter / transition / VFX / hero cards.
 * Everything is generated as an inline SVG data URI on device: no Unsplash, no CDN,
 * no network request, and it works identically in the browser and in tests.
 */

export type DemoSceneVariant = "portrait" | "nature" | "city";

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function portraitSvg(h: number): string {
  const hue = h % 360;
  const hue2 = (hue + 55 + (h % 90)) % 360;
  const skyTop = `hsl(${hue} 72% 34%)`;
  const skyMid = `hsl(${hue2} 68% 42%)`;
  const skyLow = `hsl(${(hue + 28) % 360} 88% 58%)`;
  const jacketA = `hsl(${(hue2 + 160) % 360} 78% 46%)`;
  const jacketB = `hsl(${(hue + 200) % 360} 74% 38%)`;
  const glow = `hsl(${(hue + 24) % 360} 96% 66%)`;
  const skinA = h % 2 === 0 ? "#f7c6a3" : "#e8b58f";
  const skinB = h % 2 === 0 ? "#d9916b" : "#b97a57";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${skyTop}"/>
      <stop offset="48%" stop-color="${skyMid}"/>
      <stop offset="100%" stop-color="${skyLow}"/>
    </linearGradient>
    <radialGradient id="sun" cx="0.72" cy="0.26" r="0.42">
      <stop offset="0%" stop-color="#fff7ed"/>
      <stop offset="55%" stop-color="${glow}" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="skin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${skinA}"/>
      <stop offset="100%" stop-color="${skinB}"/>
    </linearGradient>
    <linearGradient id="jacket" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${jacketA}"/>
      <stop offset="100%" stop-color="${jacketB}"/>
    </linearGradient>
  </defs>
  <rect width="240" height="240" fill="url(#sky)"/>
  <circle cx="172" cy="64" r="78" fill="url(#sun)"/>
  <path d="M0 176 L62 124 L128 168 L190 116 L240 156 L240 240 L0 240 Z" fill="#0f172a" opacity="0.4"/>
  <path d="M0 194 Q60 166 120 188 T240 180 L240 240 L0 240 Z" fill="hsl(${(hue + 140) % 360} 58% 32%)" opacity="0.6"/>
  <path d="M48 240 C52 178 90 164 120 164 C150 164 188 178 192 240 Z" fill="url(#jacket)"/>
  <rect x="106" y="132" width="28" height="38" rx="12" fill="url(#skin)"/>
  <ellipse cx="120" cy="104" rx="36" ry="44" fill="url(#skin)"/>
  <path d="M82 98 C82 62 158 62 158 98 C154 78 136 72 120 72 C104 72 86 78 82 98 Z" fill="hsl(${(hue + 220) % 360} 48% 16%)"/>
  <circle cx="42" cy="52" r="10" fill="hsl(${(hue + 180) % 360} 90% 62%)" opacity="0.8"/>
  <circle cx="198" cy="136" r="12" fill="hsl(${(hue + 330) % 360} 86% 62%)" opacity="0.75"/>
</svg>`;
}

function natureSvg(h: number): string {
  const hue = (h % 140) + 175;
  const hue2 = (hue + 40) % 360;
  const skyTop = `hsl(${hue} 68% 30%)`;
  const skyMid = `hsl(${(hue + 18) % 360} 66% 48%)`;
  const skyLow = `hsl(${(hue2 + 18) % 360} 86% 64%)`;
  const hillA = `hsl(${(hue + 70) % 360} 46% 26%)`;
  const hillB = `hsl(${(hue + 80) % 360} 52% 18%)`;
  const tree = `hsl(${(hue + 96) % 360} 54% 16%)`;
  const sunX = 56 + (h % 128);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${skyTop}"/>
      <stop offset="52%" stop-color="${skyMid}"/>
      <stop offset="100%" stop-color="${skyLow}"/>
    </linearGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="hsl(${hue2} 58% 44%)"/>
      <stop offset="100%" stop-color="hsl(${hue} 62% 20%)"/>
    </linearGradient>
  </defs>
  <rect width="240" height="240" fill="url(#sky)"/>
  <circle cx="${sunX}" cy="70" r="28" fill="hsl(${(hue2 + 40) % 360} 96% 78%)" opacity="0.95"/>
  <circle cx="${sunX}" cy="70" r="54" fill="hsl(${(hue2 + 40) % 360} 96% 68%)" opacity="0.28"/>
  <path d="M0 150 L48 88 L96 140 L146 78 L200 138 L240 104 L240 160 L0 160 Z" fill="${hillA}"/>
  <path d="M0 164 L60 122 L120 158 L182 118 L240 152 L240 176 L0 176 Z" fill="${hillB}"/>
  <rect y="172" width="240" height="68" fill="url(#lake)"/>
  <path d="M0 178 Q60 188 120 178 T240 178" stroke="#e0f2fe" stroke-opacity="0.4" stroke-width="3" fill="none"/>
  <path d="M${sunX - 12} 194 Q${sunX} 186 ${sunX + 12} 194" stroke="hsl(${hue2} 90% 78%)" stroke-opacity="0.5" stroke-width="4" fill="none"/>
  <path d="M32 240 L46 178 L60 240 Z" fill="${tree}"/>
  <path d="M58 240 L72 190 L86 240 Z" fill="${tree}"/>
  <path d="M176 240 L192 172 L208 240 Z" fill="${tree}"/>
  <circle cx="190" cy="52" r="4" fill="#fef9c3" opacity="0.9"/>
  <circle cx="212" cy="82" r="3" fill="#fef9c3" opacity="0.8"/>
</svg>`;
}

function citySvg(h: number): string {
  const hue = (h % 90) + 210;
  const hue2 = (hue + 70) % 360;
  const skyTop = `hsl(${hue} 64% 18%)`;
  const skyMid = `hsl(${(hue + 28) % 360} 72% 34%)`;
  const skyLow = `hsl(${hue2} 86% 58%)`;
  const buildings: string[] = [];
  let x = 0;
  let i = 0;
  while (x < 240) {
    const w = 18 + ((h >> (i % 16)) % 14);
    const bh = 54 + ((h >> ((i + 3) % 16)) % 108);
    const top = 240 - bh;
    const shade = 12 + ((i + h) % 14);
    buildings.push(
      `<rect x="${x}" y="${top}" width="${w}" height="${bh}" fill="hsl(${hue} 42% ${shade}%)"/>` +
        `<rect x="${x + 4}" y="${top + 8}" width="${Math.max(4, w - 8)}" height="3" fill="hsl(${hue2} 92% 70%)" opacity="${0.55 + (i % 3) * 0.15}"/>` +
        `<rect x="${x + 4}" y="${top + 20}" width="${Math.max(4, w - 8)}" height="3" fill="hsl(${(hue + 36) % 360} 92% 70%)" opacity="0.5"/>`
    );
    x += w + 2;
    i++;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${skyTop}"/>
      <stop offset="58%" stop-color="${skyMid}"/>
      <stop offset="100%" stop-color="${skyLow}"/>
    </linearGradient>
  </defs>
  <rect width="240" height="240" fill="url(#sky)"/>
  <circle cx="${70 + (h % 100)}" cy="70" r="34" fill="hsl(${hue2} 92% 70%)" opacity="0.35"/>
  ${buildings.join("")}
  <rect y="228" width="240" height="12" fill="hsl(${hue} 50% 9%)"/>
  <path d="M0 228 L240 228" stroke="hsl(${hue2} 92% 72%)" stroke-opacity="0.55" stroke-width="2"/>
</svg>`;
}

function buildScene(seed: string, variant: DemoSceneVariant): string {
  const h = hashSeed(seed);
  if (variant === "nature") return svgDataUri(natureSvg(h));
  if (variant === "city") return svgDataUri(citySvg(h));
  return svgDataUri(portraitSvg(h));
}

const cache = new Map<string, string>();

export function localDemoScene(seed: string, variant: DemoSceneVariant = "portrait"): string {
  const key = `${variant}:${seed}`;
  let url = cache.get(key);
  if (!url) {
    url = buildScene(seed, variant);
    cache.set(key, url);
  }
  return url;
}

/** Local promotional portrait used as the unified filter card reference. */
export const LOCAL_FILTER_PROMO_IMAGE = localDemoScene("filter-promo", "portrait");
/** Local landscape/portrait pair used by transition demo cards. */
export const LOCAL_TRANSITION_SAMPLE_A = localDemoScene("transition-sample-a", "nature");
export const LOCAL_TRANSITION_SAMPLE_B = localDemoScene("transition-sample-b", "portrait");
/** Local cinematic backdrop for VFX preview cards. */
export const LOCAL_VFX_SCENE_IMAGE = localDemoScene("vfx-scene", "portrait");
