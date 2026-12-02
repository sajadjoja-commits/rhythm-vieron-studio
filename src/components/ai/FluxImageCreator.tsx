import React, { useState, useEffect, useRef } from "react";
import {
  Sparkles,
  Wand2,
  Download,
  Share2,
  RefreshCw,
  Sliders,
  Image as ImageIcon,
  Crop,
  Layers,
  CheckCircle2,
  AlertCircle,
  Scissors,
  Video,
  Eye,
  Zap,
  Flame,
  X,
  Plus,
  ArrowRight,
  Globe,
  Copy,
} from "lucide-react";
import { toast } from "sonner";
import { generateLocalImages } from "@/ai/image/LocalImageGenerator";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FluxImageResult, FluxOutputFormat } from "@/ai/types/ai";
import { PromptBuilder, PromptBuildResult } from "@/ai/builder/PromptBuilder";
import { hasArabicCharacters } from "@/ai/utils/promptOptimizer";
import { useMedia } from "@/context/MediaContext";
import { getLang, isRTL } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";

export interface FluxImageCreatorProps {
  onClose?: () => void;
  onOpenPhotoEditor?: (imageUrl: string) => void;
  onOpenVideoEditor?: (imageUrl: string) => void;
}

const ASPECT_RATIOS = [
  { id: "1:1", label: "1:1 Square", labelAr: "1:1 مربع", ratio: "1:1", icon: "⏹️" },
  { id: "16:9", label: "16:9 Landscape", labelAr: "16:9 أفقي", ratio: "16:9", icon: "🖥️" },
  { id: "9:16", label: "9:16 Story/Reels", labelAr: "9:16 ستوري/ريلز", ratio: "9:16", icon: "📱" },
  { id: "4:3", label: "4:3 Classic", labelAr: "4:3 كلاسيكي", ratio: "4:3", icon: "🖼️" },
  { id: "3:4", label: "3:4 Portrait", labelAr: "3:4 بورتريه", ratio: "3:4", icon: "📸" },
  { id: "21:9", label: "21:9 Ultrawide", labelAr: "21:9 عريض سينمائي", ratio: "21:9", icon: "🎬" },
];

const STYLE_PRESETS = [
  { id: "none", nameEn: "No Style Preset", nameAr: "بدون نمط محدد", promptSuffix: "" },
  { id: "cinematic", nameEn: "Cinematic Movie", nameAr: "سينمائي محترف", promptSuffix: ", 8k resolution, cinematic lighting, photorealistic, 35mm lens, masterpiece, movie still" },
  { id: "photorealistic", nameEn: "Ultra Realistic Photo", nameAr: "صورة واقعية فائقة", promptSuffix: ", hyperrealistic portrait photography, crisp focus, soft natural light, studio depth of field" },
  { id: "anime", nameEn: "Anime & Manga", nameAr: "أنمي ومانغا", promptSuffix: ", studio ghibli anime style, vibrant pastel colors, detailed digital illustration, sharp linework" },
  { id: "cyberpunk", nameEn: "Cyberpunk Neon", nameAr: "سايبربانك نيون", promptSuffix: ", cyberpunk night city, glowing neon lights, futuristic reflections, dark aesthetic, rainy streets" },
  { id: "3d-render", nameEn: "3D Pixar / Unreal", nameAr: "ثلاثي الأبعاد 3D", promptSuffix: ", 3D render, blender 3d masterpiece, soft clay lighting, octane render, smooth textures" },
  { id: "fantasy", nameEn: "Fantasy & Magic", nameAr: "خيال وسحر", promptSuffix: ", epic fantasy digital painting, glowing magical aura, intricate armor details, atmospheric fog" },
  { id: "calligraphy", nameEn: "Arabic Calligraphy Art", nameAr: "خط عربي وسحر شرقي", promptSuffix: ", luxury Arabic typography art, golden filigree details, deep dark background, illuminated manuscript" },
  { id: "vintage", nameEn: "Retro Vintage 80s", nameAr: "فينتاج ريترو", promptSuffix: ", retro 80s aesthetic, film grain, muted warm vintage colors, analog camera effect" },
];

const PROMPT_SUGGESTIONS = [
  { textEn: "A majestic golden falcon soaring above futuristic skyscraper towers at sunset", textAr: "صقر ذهبي مهيب يحلق فوق أبراج المستقبل عند الغروب" },
  { textEn: "Cinematic macro shot of a glowing crystal cybernetic butterfly on a neon rain flower", textAr: "لقطة سينمائية لفرشة نيون كريستالية على زهرة مبللة بالمطر" },
  { textEn: "Ultra-detailed portrait of an Arabic warrior queen with intricate gold armor", textAr: "بورتريه واقعي لملكة عربية محاربة بدرع ذهبي مزخرف" },
  { textEn: "A cozy aesthetic cafe interior with warm morning light streaming through large windows", textAr: "مقهى دافئ وهادئ تشرق فيه أشعة الشمس عبر النوافذ الكبيرة" },
];

export const FluxImageCreator: React.FC<FluxImageCreatorProps> = ({
  onClose,
  onOpenPhotoEditor,
  onOpenVideoEditor,
}) => {
  const en = getLang() === "en";
  const rtl = isRTL();
  const { addFiles } = useMedia();

  // Form Controls State
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [batchCount, setBatchCount] = useState<number>(1);
  const [selectedStyle, setSelectedStyle] = useState("cinematic");
  const [outputFormat, setOutputFormat] = useState<FluxOutputFormat>("png");
  const [seed, setSeed] = useState<string>("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Prompt Optimization & Error States
  const [promptInfo, setPromptInfo] = useState<PromptBuildResult | null>(null);
  const [isOptimizingPrompt, setIsOptimizingPrompt] = useState(false);
  const [imageLoadError, setImageLoadError] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  // Execution State
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [progressStage, setProgressStage] = useState("");
  const [generatedResults, setGeneratedResults] = useState<FluxImageResult[]>([]);
  const [activeResultIndex, setActiveResultIndex] = useState<number>(0);

  const [downloadConsent, setDownloadConsent] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const urlsRef = useRef<string[]>([]);
  useEffect(() => () => {
    abortRef.current?.abort();
    urlsRef.current.forEach(url => URL.revokeObjectURL(url));
  }, []);

  // Manual trigger to preview translation & quality enhancements
  const handlePreviewOptimize = async () => {
    if (!prompt.trim()) return;
    setIsOptimizingPrompt(true);
    try {
      const styleObj = STYLE_PRESETS.find((s) => s.id === selectedStyle);
      const built = PromptBuilder.build(prompt, styleObj ? styleObj.promptSuffix : "");
      setPromptInfo(built);
      playSfx("pop");
    } catch (e) {
      console.warn("Preview optimization error:", e);
    } finally {
      setIsOptimizingPrompt(false);
    }
  };

  // Dedicated local worker: no prompt, image or generation request leaves the device.
  const handleGenerate = async () => {
    if (!prompt.trim() || abortRef.current || !downloadConsent) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setIsGenerating(true); setImageLoadError(false); setGenerationError(null); setProgressPercent(0);
    setProgressStage(en ? "Checking device..." : "جاري فحص الجهاز...");
    const styleObj = STYLE_PRESETS.find(s => s.id === selectedStyle);
    const built = PromptBuilder.build(prompt, styleObj?.promptSuffix ?? "");
    setPromptInfo(built);
    try {
      const seedNumber = seed.trim() ? Number(seed) : Math.floor(Math.random() * 1000000);
      if (!Number.isSafeInteger(seedNumber) || seedNumber < 0 || seedNumber > 4294967291) {
        throw new Error(en ? "Seed must be a whole number between 0 and 4294967291" : "البذرة لازم تكون عدداً صحيحاً بين 0 و4294967291");
      }
      const images = await generateLocalImages({ prompt: built.finalPrompt, styleSuffix: "", aspectRatio, outputFormat, seed: seedNumber, count: batchCount }, controller.signal, message => {
        setProgressPercent(previous => Math.max(previous, message.percent));
        const stages = {
          loading: en ? "Downloading / loading local model..." : "تنزيل / تحميل النموذج المحلي...",
          translation: en ? "Translating on device..." : "ترجمة الوصف على الجهاز...",
          generation: en ? "Generating on device..." : "توليد الصور على الجهاز...",
          verification: en ? "Verifying image..." : "فحص الصورة الناتجة...",
        };
        setProgressStage(stages[message.stage]);
      });
      if (controller.signal.aborted) return;
      const results: FluxImageResult[] = images.map(image => {
        const url = URL.createObjectURL(image.blob);
        return { imageUrl: url, outputImageBase64OrUrl: url, mimeType: image.blob.type, width: image.width, height: image.height, seed: image.seed, processingType: "text-to-image", appliedEngine: "local-sd-turbo", executionTimeMs: Math.round(image.timeMs), qualityMetrics: { isLocalExecution: true }, status: "Ready" };
      });
      const previousUrls = urlsRef.current;
      urlsRef.current = results.map(result => result.imageUrl);
      setGeneratedResults(results); setActiveResultIndex(0); setProgressPercent(100);
      previousUrls.forEach(url => URL.revokeObjectURL(url));
      toast.success(en ? `Created ${results.length} local image(s)` : `تم إنشاء ${results.length} صورة محلياً`);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof Error ? error.message : "";
      const message = code === "LOCAL_GPU_UNSUPPORTED" ? (en ? "Local images require a WebGPU-capable browser and GPU. No cloud request was sent." : "إنشاء الصور المحلي يحتاج متصفح وجهاز يدعم WebGPU؛ ما انرسل أي طلب سحابي.")
        : code === "LOCAL_MEMORY_INSUFFICIENT" ? (en ? "This device has insufficient memory for the local image model." : "ذاكرة الجهاز ما تكفي لتشغيل نموذج الصور المحلي بأمان.")
        : code === "LOCAL_STORAGE_INSUFFICIENT" ? (en ? "Free at least 2.6 GB for the local model." : "وفّر مساحة 2.6 جيجابايت على الأقل للنموذج المحلي.")
        : (en ? "Local generation failed. Check model download, available memory and WebGPU support; your prompt is preserved." : "تعذر التوليد المحلي؛ تأكد من اكتمال تنزيل النموذج والذاكرة ودعم WebGPU، وصفك بقي محفوظ.");
      setGenerationError(message); toast.error(message);
    } finally {
      abortRef.current = null; setIsGenerating(false);
    }
  };

  // Helper to store generated image to App Media Library
  const saveToMediaLibrary = async (imageUrl: string, name: string = "FLUX_AI_Image.png") => {
    try {
      let blob: Blob;
      try {
        const resp = await fetch(imageUrl, { mode: "cors" });
        blob = await resp.blob();
      } catch {
        // Safe canvas fallback if direct fetch hits CORS
        blob = await new Promise<Blob>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            const ctx = canvas.getContext("2d");
            if (!ctx) return reject(new Error("Canvas context unavailable"));
            ctx.drawImage(img, 0, 0);
            canvas.toBlob((b) => {
              if (b) resolve(b);
              else reject(new Error("Canvas blob conversion failed"));
            }, `image/${outputFormat}`);
          };
          img.onerror = () => reject(new Error("Failed to load image for storage"));
          img.src = imageUrl;
        });
      }
      const file = new File([blob], `${name}_${Date.now()}.${blob.type.split("/")[1] || "png"}`, { type: blob.type || "image/png" });
      const added = await addFiles([file]);
      return added[0]?.url ?? null;
    } catch (e) {
      console.error("Failed to add generated image to media context:", e);
      return null;
    }
  };

  // Action Handlers
  const handleUseInPhotoEditor = async (imageUrl: string) => {
    playSfx("pop");
    const savedUrl = await saveToMediaLibrary(imageUrl, "AI_Photo_Edit");
    if (!savedUrl) return;
    if (onOpenPhotoEditor) {
      onOpenPhotoEditor(savedUrl);
    } else {
      toast.info(en ? "Image added to Photo Editor gallery!" : "تمت إضافة الصورة لمعرض محرر الصور!");
    }
  };

  const handleUseInVideoEditor = async (imageUrl: string) => {
    playSfx("pop");
    const success = await saveToMediaLibrary(imageUrl, "FLUX_Video_Clip");
    if (success) {
      toast.success(en ? "Image added to Video Clip library!" : "تمت إضافة الصورة لمقاطع الفيديو!");
    }
    if (success && onOpenVideoEditor) {
      onOpenVideoEditor(success);
    }
  };

  const handleDownload = (imageUrl: string) => {
    playSfx("click");
    const a = document.createElement("a");
    a.href = imageUrl;
    a.download = `Vireon_AI_${Date.now()}.${activeResult?.mimeType.split("/")[1] || "png"}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success(en ? "Image downloaded to your device!" : "تم تنزيل الصورة على جهازك!");
  };

  const handleShare = async (imageUrl: string) => {
    try {
      const blob = await (await fetch(imageUrl)).blob();
      const file = new File([blob], `Vireon_AI.${blob.type.split("/")[1] || "png"}`, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ title: "Vireon AI", files: [file] });
      else handleDownload(imageUrl);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) toast.error(en ? "Unable to share image" : "تعذر مشاركة الصورة");
    }
  };

  const activeResult = generatedResults[activeResultIndex];

  return (
    <div className="w-full max-w-4xl mx-auto rounded-3xl bg-card border border-border/80 p-5 shadow-2xl animate-fade-in" dir={rtl ? "rtl" : "ltr"}>
      {/* Panel Header */}
      <div className="flex items-center justify-between pb-4 mb-4 border-b border-border/60">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-purple-600 via-pink-500 to-amber-400 flex items-center justify-center shadow-lg shadow-purple-500/20">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-heading text-base font-bold text-foreground">
                {en ? "Local AI Image Generator" : "منشئ الصور المحلي"}
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30 text-purple-400 text-[10px] font-extrabold uppercase">
                SD-Turbo · LOCAL
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {en ? "SD-Turbo · 512px native output" : "SD-Turbo · الدقة الأصلية 512 بكسل"}
            </p>
          </div>
        </div>

        {onClose && (
          <button
            onClick={() => {
              playSfx("click");
              onClose();
            }}
            className="p-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Main Grid: Left Controls, Right Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Form Inputs */}
        <div className="lg:col-span-7 space-y-4">
          {/* Prompt Input Box */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-purple-400" />
                <span>{en ? "Prompt Description" : "وصف الصورة (Prompt)"}</span>
              </label>
              <div className="flex items-center gap-2">
                {prompt.trim() && (
                  <button
                    type="button"
                    onClick={handlePreviewOptimize}
                    disabled={isOptimizingPrompt || isGenerating}
                    className="text-[10px] text-purple-400 hover:text-purple-300 font-semibold flex items-center gap-1 transition-colors"
                    title={en ? "Preview English translation & 4K modifiers" : "معاينة الترجمة الإنجليزية ومحسنات الدقة"}
                  >
                    {isOptimizingPrompt ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3 text-amber-300" />
                    )}
                    <span>{en ? "Refine prompt" : "تحسين الوصف"}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPrompt("");
                    setPromptInfo(null);
                  }}
                  className="text-[10px] text-muted-foreground hover:text-foreground underline"
                >
                  {en ? "Clear" : "مسح النص"}
                </button>
              </div>
            </div>

            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                en
                  ? "Describe what you want to generate in detail (e.g. A hyperrealistic futuristic cybernetic tiger with glowing azure stripes in a dark neon rain forest)..."
                  : "صف ما تريد إنشاءه بالتفصيل باللغة العربية أو الإنجليزية (مثال: قطة تجلس على كرسي بجانب نافذة)..."
              }
              rows={3}
              className="w-full rounded-2xl bg-secondary/50 border border-border p-3 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-purple-500 transition-colors resize-none"
            />

            {/* Live Arabic detection badge */}
            {hasArabicCharacters(prompt) && (
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/25 text-[11px] text-purple-300 animate-fade-in">
                <Globe className="w-4 h-4 shrink-0 text-purple-400" />
                <span>
                  {en
                    ? "Arabic translation runs locally after downloading the translation model."
                    : "ترجمة الوصف العربي تجري محلياً بعد تنزيل نموذج الترجمة."}
                </span>
              </div>
            )}

            {/* Prompt Transparency & Details Card */}
            {promptInfo && (
              <div className="p-3.5 rounded-2xl bg-secondary/40 border border-border space-y-2.5 text-xs animate-fade-in">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-foreground flex items-center gap-1.5 text-[11px]">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    {en ? "Active Model Prompt & Modifiers" : "البرومبت النهائي المُرسل وتفاصيل التحسين"}
                  </span>
                  {promptInfo.wasTranslated ? (
                    <span className="px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-[10px] font-semibold text-blue-400 flex items-center gap-1">
                      <Globe className="w-2.5 h-2.5" />
                      {en ? "Auto-Translated (AR → EN)" : "ترجمة آلية (عربي ← إنجليزي)"}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30 text-[10px] font-semibold text-purple-400">
                      {en ? "Refined" : "وصف محسّن"}
                    </span>
                  )}
                </div>

                {promptInfo.wasTranslated && promptInfo.translatedPrompt && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium text-muted-foreground">
                      {en ? "English Translation:" : "الترجمة الإنجليزية المعتمدة للنموذج:"}
                    </div>
                    <div className="p-2 rounded-xl bg-background/60 border border-border text-[11px] text-foreground font-mono">
                      {promptInfo.translatedPrompt}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-medium text-muted-foreground">
                    <span>{en ? "Final Enhanced Prompt Sent to Local AI:" : "النص المعزز الكامل المُرسل إلى النموذج المحلي:"}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPrompt(promptInfo.finalPrompt);
                          toast.info(en ? "Applied as current prompt input" : "تم استخدام النص في خانة الوصف");
                        }}
                        className="text-[10px] text-purple-400 hover:text-purple-300 font-semibold"
                      >
                        {en ? "Use as Input" : "استخدام كمدخل"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(promptInfo.finalPrompt);
                          toast.success(en ? "Prompt copied to clipboard!" : "تم نسخ البرومبت بنجاح!");
                        }}
                        className="text-purple-400 hover:text-purple-300 flex items-center gap-1 font-semibold"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{en ? "Copy" : "نسخ"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-purple-500/5 border border-purple-500/20 text-[11px] text-purple-200 font-mono leading-relaxed break-words">
                    {promptInfo.finalPrompt}
                  </div>
                </div>

                {promptInfo.qualityModifiersUsed && promptInfo.qualityModifiersUsed.length > 0 && (
                  <div className="flex flex-wrap gap-1 items-center pt-0.5">
                    <span className="text-[10px] text-muted-foreground">{en ? "Quality Boosters:" : "محسنات الدقة المضافة:"}</span>
                    {promptInfo.qualityModifiersUsed.map((mod, idx) => (
                      <span
                        key={idx}
                        className="px-1.5 py-0.5 rounded-md bg-purple-500/15 border border-purple-500/25 text-[9px] text-purple-300 font-mono"
                      >
                        +{mod}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Quick Prompt Ideas */}
          <div>
            <span className="text-[10px] font-bold text-muted-foreground block mb-1">
              {en ? "💡 Click for Prompt Inspiration:" : "💡 افكار وصف جاهزة للاقتراح:"}
            </span>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {PROMPT_SUGGESTIONS.map((sug, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    playSfx("click");
                    setPrompt(en ? sug.textEn : sug.textAr);
                  }}
                  className="px-2.5 py-1 rounded-xl bg-secondary/70 border border-border/80 text-[10px] text-muted-foreground hover:text-foreground hover:border-purple-500/50 transition-all whitespace-nowrap"
                >
                  ✨ {en ? sug.textEn.slice(0, 32) : sug.textAr.slice(0, 32)}...
                </button>
              ))}
            </div>
          </div>

          {/* Style Presets */}
          <div>
            <label className="text-xs font-bold text-foreground block mb-1.5">
              🎨 {en ? "Visual Style Preset" : "النمط والطابع البصري"}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {STYLE_PRESETS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    playSfx("click");
                    setSelectedStyle(st.id);
                  }}
                  className={`p-2 rounded-xl text-left border text-[11px] font-semibold transition-all truncate ${
                    selectedStyle === st.id
                      ? "bg-purple-500/15 border-purple-500 text-purple-400 font-bold"
                      : "bg-secondary/40 border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {en ? st.nameEn : st.nameAr}
                </button>
              ))}
            </div>
          </div>

          {/* Aspect Ratio Selector */}
          <div>
            <label className="text-xs font-bold text-foreground block mb-1.5">
              📐 {en ? "Aspect Ratio (center crop)" : "نسبة الأبعاد (قص من الوسط)"}
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {ASPECT_RATIOS.map((ar) => (
                <button
                  key={ar.id}
                  type="button"
                  onClick={() => {
                    playSfx("click");
                    setAspectRatio(ar.ratio);
                  }}
                  className={`flex flex-col items-center justify-center p-2 rounded-xl border text-[10px] font-bold transition-all ${
                    aspectRatio === ar.ratio
                      ? "bg-purple-500/20 border-purple-500 text-purple-300 shadow-sm"
                      : "bg-secondary/40 border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className="text-sm mb-0.5">{ar.icon}</span>
                  <span>{ar.ratio}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Batch Count Selection */}
          <div className="flex items-center justify-between p-3 rounded-2xl bg-secondary/30 border border-border">
            <div>
              <span className="text-xs font-bold text-foreground block">{en ? "Image Generation Count" : "عدد الصور المتولدة"}</span>
              <span className="text-[10px] text-muted-foreground">{en ? "Generate variations sequentially" : "توليد تنويعات بالتتابع"}</span>
            </div>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => {
                    playSfx("click");
                    setBatchCount(cnt);
                  }}
                  className={`w-8 h-8 rounded-xl font-bold text-xs border flex items-center justify-center transition-all ${
                    batchCount === cnt
                      ? "bg-purple-600 text-white border-purple-400 shadow-md"
                      : "bg-card border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          {/* Toggle Advanced Controls */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex items-center gap-1.5 text-xs font-bold text-purple-400 hover:text-purple-300 transition-colors"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>
                {showAdvanced
                  ? en ? "Hide Advanced Settings" : "إخفاء الإعدادات المتقدمة"
                  : en ? "Show Advanced Settings (Seed, Format)" : "عرض الإعدادات المتقدمة (البذرة، الصيغة)"}
              </span>
            </button>

            {showAdvanced && (
              <div className="mt-2.5 p-3.5 rounded-2xl bg-secondary/30 border border-border space-y-3 animate-fade-in">
                {/* Output Format & Seed */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-foreground block mb-1">
                      {en ? "Output Format" : "صيغة الصورة"}
                    </label>
                    <select
                      value={outputFormat}
                      onChange={(e) => setOutputFormat(e.target.value as FluxOutputFormat)}
                      className="w-full rounded-xl bg-card border border-border px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-purple-500"
                    >
                      <option value="jpeg">JPEG</option>
                      <option value="png">PNG</option>
                      <option value="webp">WEBP</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-foreground block mb-1">
                      {en ? "Seed (Optional)" : "بذرة التوليد Seed"}
                    </label>
                    <input
                      type="number"
                      value={seed}
                      onChange={(e) => setSeed(e.target.value)}
                      placeholder={en ? "Random" : "عشوائي"}
                      className="w-full rounded-xl bg-card border border-border px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-purple-500"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <label className="flex items-start gap-2 text-xs text-muted-foreground">
            <Checkbox checked={downloadConsent} onCheckedChange={value => setDownloadConsent(value === true)} disabled={isGenerating} />
            <span>{en ? "Allow the initial model download (~2.4 GB; Arabic translation may need another download). Requires WebGPU and sufficient memory. Later generation runs locally from cache." : "أوافق على تنزيل النموذج أول مرة (حوالي 2.4 جيجابايت؛ الترجمة العربية قد تحتاج تنزيلاً إضافياً). يتطلب WebGPU وذاكرة كافية، وبعد التنزيل يعمل محلياً من الملفات المحفوظة."}</span>
          </label>
          <Button onClick={handleGenerate} disabled={isGenerating || !prompt.trim() || !downloadConsent} className="w-full gap-2">
            {isGenerating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {isGenerating ? (en ? "Generating locally..." : "جاري التوليد محلياً...") : (en ? `Generate local images (${batchCount})` : `إنشاء صور محلياً (${batchCount})`)}
          </Button>
          {isGenerating && <Button variant="outline" onClick={() => abortRef.current?.abort()} className="w-full gap-2"><X className="w-4 h-4" />{en ? "Cancel" : "إلغاء"}</Button>}
        </div>

        {/* Right Column: Output Preview & Actions */}
        <div className="lg:col-span-5 flex flex-col justify-between">
          <div className="flex flex-col h-full">
            <h3 className="text-xs font-bold text-foreground mb-2 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
              <span>{en ? "Generated Output & Canvas" : "نتيجة التوليد والأنشطة"}</span>
            </h3>

            {/* Progress Display */}
            {isGenerating && (
              <div className="flex-1 min-h-[260px] rounded-2xl bg-secondary/40 border border-border p-6 flex flex-col items-center justify-center text-center animate-pulse">
                <div className="w-16 h-16 rounded-full bg-purple-500/10 border border-purple-500/30 flex items-center justify-center mb-4">
                  <RefreshCw className="w-8 h-8 text-purple-400 animate-spin" />
                </div>
                <h4 className="font-bold text-sm text-foreground mb-1">
                  {progressStage || (en ? "Generating locally..." : "جاري التوليد محلياً...")}
                </h4>
                <p className="text-[11px] text-muted-foreground mb-4">
                  {en ? "SD-Turbo · on device" : "SD-Turbo · على جهازك"}
                </p>

                {/* Progress Bar */}
                <div className="w-full max-w-xs h-2 rounded-full bg-background overflow-hidden border border-border">
                  <div
                    className="h-full bg-gradient-to-r from-purple-500 to-amber-400 transition-all duration-300"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <span className="text-[10px] font-mono font-bold text-purple-400 mt-2">{progressPercent}%</span>
              </div>
            )}

            {/* Error / Failure State with Instant Retry Option */}
            {!isGenerating && (generationError || imageLoadError) && (
              <div className="flex-1 min-h-[260px] rounded-2xl border border-red-500/30 bg-red-500/5 p-6 flex flex-col items-center justify-center text-center animate-fade-in">
                <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center mb-3">
                  <AlertCircle className="w-7 h-7 text-red-400" />
                </div>
                <h4 className="font-bold text-sm text-foreground mb-1">
                  {en ? "Generation or Image Loading Issue" : "تعذر تحميل أو إتمام توليد الصورة"}
                </h4>
                <p className="text-xs text-muted-foreground max-w-sm mb-4 leading-relaxed">
                  {generationError || (en
                    ? "The local image could not be decoded."
                    : "تعذر قراءة الصورة المحلية الناتجة.")}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setImageLoadError(false);
                      setGenerationError(null);
                      handleGenerate();
                    }}
                    className="py-2.5 px-5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-purple-500/25 active:scale-95 transition-all"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{en ? "Retry Generation" : "إعادة المحاولة الآن"}</span>
                  </button>
                  {promptInfo && (
                    <button
                      type="button"
                      onClick={() => {
                        setImageLoadError(false);
                        setGenerationError(null);
                      }}
                      className="py-2.5 px-3 rounded-xl bg-secondary border border-border text-muted-foreground hover:text-foreground text-xs font-semibold transition-colors"
                    >
                      {en ? "Dismiss" : "إلغاء"}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Result Image View */}
            {!isGenerating && !generationError && !imageLoadError && activeResult && (
              <div className="flex-1 flex flex-col justify-between space-y-3 animate-fade-in">
                <div className="relative rounded-2xl overflow-hidden border border-border bg-black/60 min-h-[260px] max-h-[380px] flex items-center justify-center group shadow-inner">
                  <img
                    src={activeResult.outputImageBase64OrUrl}
                    alt="Locally generated image"
                    referrerPolicy="no-referrer"
                    onLoad={() => {
                      setImageLoadError(false);
                      setGenerationError(null);
                    }}
                    onError={() => {
                      setImageLoadError(true);
                    }}
                    className="max-h-[380px] w-full object-contain"
                  />
                  <div className="absolute top-3 right-3 px-2 py-1 rounded-lg bg-black/60 backdrop-blur-md text-[10px] font-mono text-white border border-white/20">
                    {activeResult.width}x{activeResult.height} • {activeResult.executionTimeMs}ms
                  </div>
                </div>

                {/* Multiple Results Thumbnail Picker */}
                {generatedResults.length > 1 && (
                  <div className="flex gap-2 justify-center">
                    {generatedResults.map((res, idx) => (
                      <button
                        key={idx}
                        onClick={() => setActiveResultIndex(idx)}
                        className={`w-12 h-12 rounded-xl overflow-hidden border-2 transition-all ${
                          activeResultIndex === idx ? "border-purple-500 scale-105" : "border-transparent opacity-60"
                        }`}
                      >
                        <img
                          src={res.outputImageBase64OrUrl}
                          alt=""
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* Action Buttons Panel */}
                <div className="space-y-2 pt-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleUseInPhotoEditor(activeResult.outputImageBase64OrUrl)}
                      className="py-2.5 px-3 rounded-xl bg-blue-600/20 border border-blue-500/40 hover:bg-blue-600/30 text-blue-300 font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>{en ? "Use in Photo Editor" : "محرر الصور"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleUseInVideoEditor(activeResult.outputImageBase64OrUrl)}
                      className="py-2.5 px-3 rounded-xl bg-purple-600/20 border border-purple-500/40 hover:bg-purple-600/30 text-purple-300 font-bold text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>{en ? "Use in Video Editor" : "محرر الفيديو"}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownload(activeResult.outputImageBase64OrUrl)}
                      className="py-2 px-2.5 rounded-xl bg-secondary border border-border hover:bg-secondary/80 text-foreground font-semibold text-[11px] flex items-center justify-center gap-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{en ? "Save" : "حفظ"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleShare(activeResult.outputImageBase64OrUrl)}
                      className="py-2 px-2.5 rounded-xl bg-secondary border border-border hover:bg-secondary/80 text-foreground font-semibold text-[11px] flex items-center justify-center gap-1 transition-colors"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>{en ? "Share" : "مشاركة"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleGenerate}
                      className="py-2 px-2.5 rounded-xl bg-purple-500/10 border border-purple-500/30 hover:bg-purple-500/20 text-purple-300 font-semibold text-[11px] flex items-center justify-center gap-1 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{en ? "Retry" : "إعادة"}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Empty State placeholder */}
            {!isGenerating && !activeResult && !generationError && (
              <div className="flex-1 min-h-[260px] rounded-2xl border-2 border-dashed border-border bg-secondary/20 p-6 flex flex-col items-center justify-center text-center">
                <div className="w-14 h-14 rounded-2xl bg-purple-500/10 flex items-center justify-center mb-3">
                  <Sparkles className="w-7 h-7 text-purple-400" />
                </div>
                <h4 className="font-bold text-xs text-foreground mb-1">
                  {en ? "SD-Turbo" : "SD-Turbo"}
                </h4>
                <p className="text-[10px] text-muted-foreground max-w-xs">
                  {en
                    ? "512 × 512"
                    : "512 × 512"}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
