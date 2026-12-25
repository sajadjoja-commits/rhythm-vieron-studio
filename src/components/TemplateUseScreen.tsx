import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Video, Image as ImageIcon, Upload, Trash2, Loader2, Film, Wand2, Scissors, Palette, Type, Music, Sparkles, RefreshCw, Check
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { PublishedTemplate } from "@/types/template";
import { useMedia } from "@/context/MediaContext";
import {
  fetchTemplateById,
  deletePublishedTemplate,
  incrementTemplateViews,
  incrementTemplateUses,
} from "@/services/templateService";
import { applyTemplateToMedia, type TemplateMediaInput } from "@/lib/templateApply";
import { toast } from "sonner";
import { isRTL } from "@/lib/i18n";

interface Props {
  templateId?: string;
  templateObj?: PublishedTemplate | null;
  onBack: () => void;
  onOpenEditor?: () => void;
  onExportSuccess?: () => void;
}

function probeVideoDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") return resolve(5);
    const video = document.createElement("video");
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      video.removeAttribute("src");
      video.load();
      resolve(Number.isFinite(value) && value > 0 ? value : 5);
    };
    const timer = setTimeout(() => finish(5), 5000);
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      finish(video.duration);
    };
    video.onerror = () => {
      clearTimeout(timer);
      finish(5);
    };
    video.src = url;
  });
}

export default function TemplateUseScreen({ templateId, templateObj, onBack, onOpenEditor }: Props) {
  const {
    setClips, setCaptions, setOverlays, setAudioTracks,
    setFilters, setVfx, addFiles, newProject, setProjectName, setCoverImage,
  } = useMedia();

  const [loading, setLoading] = useState(!templateObj);
  const [template, setTemplate] = useState<PublishedTemplate | null>(templateObj || null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const recordedUseRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!template && templateId) {
      setLoading(true);
      fetchTemplateById(templateId).then((res) => {
        if (res) {
          setTemplate(res);
        } else {
          toast.error(isRTL() ? "لم يتم العثور على القالب" : "Template not found");
        }
        setLoading(false);
      });
    }
  }, [templateId, template]);

  useEffect(() => {
    if (template) void incrementTemplateViews(template.id);
  }, [template?.id]);

  const recordUseOnce = () => {
    if (recordedUseRef.current || !template?.id) return;
    recordedUseRef.current = true;
    void incrementTemplateUses(template.id);
  };

  const handleDeleteTemplate = async () => {
    if (!template) return;
    setIsDeleting(true);
    try {
      const ok = await deletePublishedTemplate(template.id);
      if (ok) {
        toast.success(isRTL() ? "تم حذف القالب بنجاح" : "Template deleted successfully");
        setShowDeleteModal(false);
        onBack();
      } else {
        toast.error(isRTL() ? "حدث خطأ أثناء حذف القالب" : "Failed to delete template");
      }
    } catch {
      toast.error(isRTL() ? "حدث خطأ أثناء حذف القالب" : "Failed to delete template");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !template) return;
    const fileList = Array.from(files);
    if (fileInputRef.current) fileInputRef.current.value = "";

    setApplying(true);
    try {
      newProject();
      const items = await addFiles(fileList);
      if (items.length === 0) {
        setApplying(false);
        return;
      }

      const mediaInputs: TemplateMediaInput[] = await Promise.all(
        items.map(async (m) => ({
          id: m.id,
          type: m.type,
          duration: m.type === "image" ? 5 : await probeVideoDuration(m.url),
        }))
      );

      const project = applyTemplateToMedia(template, mediaInputs);
      // A tiny source offset keeps MediaContext's late metadata patch from
      // overwriting template-timed clips whose slot length is exactly 5s.
      setClips(project.clips.map((c) => ({ ...c, in: c.in + 0.001 })));
      setCaptions(project.captions);
      setOverlays(project.overlays);
      setAudioTracks(project.audioTracks);
      setFilters(project.filters);
      setVfx(project.vfx);
      setProjectName(template.title);
      if (template.cover_url && /^data:image\//i.test(template.cover_url)) {
        setCoverImage(template.cover_url);
      }
      recordUseOnce();
      setApplied(true);
      toast.success(
        isRTL()
          ? "تم تطبيق القالب على وسائطك"
          : "Template applied to your media"
      );
      if (onOpenEditor) {
        onOpenEditor();
      }
    } catch (err) {
      console.error("[TemplateUseScreen] apply failed:", err);
      toast.error(isRTL() ? "تعذر تطبيق القالب على الوسائط" : "Could not apply the template to this media");
    } finally {
      setApplying(false);
    }
  };

  if (loading) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-background gap-3">
        <Loader2 className="w-8 h-8 text-primary animate-spin" />
        <p className="text-xs text-muted-foreground">{isRTL() ? "جاري تحميل القالب..." : "Loading Template..."}</p>
      </div>
    );
  }

  if (!template) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center bg-background p-4 gap-4">
        <p className="text-sm font-bold text-foreground">{isRTL() ? "القالب غير موجود" : "Template Not Found"}</p>
        <button onClick={onBack} className="px-4 py-2 bg-primary text-primary-foreground font-bold text-xs rounded-xl">
          {isRTL() ? "العودة" : "Go Back"}
        </button>
      </div>
    );
  }

  const projectData = template.project_data;
  const stats = [
    { icon: Scissors, label: isRTL() ? `${projectData.clips?.length || 0} مقاطع` : `${projectData.clips?.length || 0} cuts` },
    { icon: Palette, label: isRTL() ? `${projectData.filters?.length || 0} فلاتر` : `${projectData.filters?.length || 0} filters` },
    { icon: Sparkles, label: isRTL() ? `${projectData.vfx?.length || 0} مؤثرات` : `${projectData.vfx?.length || 0} effects` },
    { icon: Type, label: isRTL() ? `${projectData.captions?.length || 0} نصوص` : `${projectData.captions?.length || 0} texts` },
    { icon: Music, label: isRTL() ? `${projectData.audioTracks?.length || 0} مقاطع صوت` : `${projectData.audioTracks?.length || 0} audio` },
  ];

  return (
    <div className="min-h-[100dvh] bg-background flex flex-col" dir={isRTL() ? "rtl" : "ltr"}>
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*"
        multiple
        onChange={handleFiles}
        className="hidden"
      />

      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-border bg-secondary/30">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={onBack} className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-secondary transition-colors shrink-0">
            <ArrowRight className={`w-5 h-5 text-foreground ${isRTL() ? "" : "rotate-180"}`} />
          </button>
          <div className="min-w-0">
            <h2 className="font-heading font-bold text-sm text-foreground truncate">{template.title}</h2>
            <p className="text-[10px] text-muted-foreground truncate">
              {isRTL() ? "قالب بواسطة: " : "By: "}{template.creator_name || (isRTL() ? "صانع محتوى" : "Creator")}
            </p>
          </div>
        </div>
        <button
          onClick={() => setShowDeleteModal(true)}
          className="p-2 rounded-xl bg-destructive/10 hover:bg-destructive/20 text-destructive border border-destructive/20 transition-colors shrink-0"
          title={isRTL() ? "حذف القالب" : "Delete Template"}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 max-w-lg w-full mx-auto space-y-5">
        <div className="relative rounded-2xl overflow-hidden border border-border bg-black aspect-[9/13] max-h-[38vh] mx-auto w-full max-w-[240px] shadow-xl">
          {template.cover_url ? (
            <img src={template.cover_url} alt={template.title} loading="lazy" decoding="async" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground gap-2 bg-gradient-to-br from-primary/20 via-secondary to-accent/20">
              <Film className="w-10 h-10 opacity-50" />
              <span className="text-[11px] font-bold">{template.title}</span>
            </div>
          )}
          {projectData.totalDuration > 0 && (
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-bold backdrop-blur-md">
              {Math.round(projectData.totalDuration)}s
            </span>
          )}
        </div>

        <div className="text-center space-y-1.5">
          <h1 className="font-heading font-bold text-xl text-foreground">{template.title}</h1>
          {template.hashtags?.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {template.hashtags.map((tag, i) => (
                <span key={i} className="text-[10px] text-primary font-medium">{tag}</span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          {stats.map((stat, i) => (
            <span key={i} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-card border border-border text-[10px] font-bold text-muted-foreground">
              <stat.icon className="w-3 h-3 text-primary" />
              {stat.label}
            </span>
          ))}
        </div>

        <div className="rounded-2xl bg-card border border-border p-4 space-y-2">
          <h3 className="font-heading font-bold text-sm text-foreground flex items-center gap-1.5">
            <Wand2 className="w-4 h-4 text-primary" />
            {isRTL() ? "استخدم القالب مع وسائطك" : "Use this template with your media"}
          </h3>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {isRTL()
              ? "اختر مقاطع الفيديو والصور من ملفاتك. سيُطبّق القالب قصّاته وفلاتره ومؤثراته ونصوصه والموسيقى المضمّنة عليه. غلافك ووسائطك تبقى خاصة بك."
              : "Pick videos and photos from your files. The template's cuts, filters, effects, texts and bundled music are applied to them. Author media overlays and recorded audio are not included."}
          </p>
          <div className="flex items-center gap-2 pt-1 text-[10px] text-muted-foreground">
            {isRTL() ? "الوسائط المطلوبة:" : "Media needed:"}
            <span className="inline-flex items-center gap-1 text-foreground font-semibold"><Video className="w-3 h-3 text-primary" />{isRTL() ? "فيديو" : "Video"}</span>
            <span className="inline-flex items-center gap-1 text-foreground font-semibold"><ImageIcon className="w-3 h-3 text-accent" />{isRTL() ? "صور" : "Photos"}</span>
          </div>
        </div>

        <button
          type="button"
          disabled={applying}
          onClick={() => fileInputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl gradient-primary text-primary-foreground font-heading font-bold text-sm shadow-lg hover:brightness-110 active:scale-[0.99] transition-all disabled:opacity-60"
        >
          {applying ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {isRTL() ? "جاري تجهيز القالب..." : "Preparing your project..."}
            </>
          ) : applied ? (
            <>
              <RefreshCw className="w-4 h-4" />
              {isRTL() ? "اختيار وسائط أخرى" : "Choose different media"}
            </>
          ) : (
            <>
              <Upload className="w-4 h-4" />
              {isRTL() ? "اختر وسائطك لاستخدام القالب" : "Choose media to use template"}
            </>
          )}
        </button>

        {applied && (
          <div className="flex items-center justify-center gap-1.5 text-[11px] text-emerald-400 font-bold">
            <Check className="w-3.5 h-3.5" />
            {isRTL() ? "تم فتح التعديل في المحرر" : "Ready in the editor"}
          </div>
        )}

        {onOpenEditor && (
          <button
            type="button"
            onClick={onOpenEditor}
            className="w-full py-2.5 rounded-xl bg-secondary text-foreground font-bold text-xs hover:bg-secondary/80 transition-colors"
          >
            {isRTL() ? "فتح المحرر بدون قالب" : "Open editor without a template"}
          </button>
        )}
      </div>

      {/* Delete confirmation */}
      <AnimatePresence>
        {showDeleteModal && (
          <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" dir={isRTL() ? "rtl" : "ltr"}>
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="w-full max-w-sm bg-card border border-border rounded-2xl p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-center gap-3 text-destructive">
                <div className="w-10 h-10 rounded-full bg-destructive/10 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-heading font-bold text-sm text-foreground">
                    {isRTL() ? "حذف القالب" : "Delete Template"}
                  </h3>
                  <p className="text-xs text-muted-foreground truncate max-w-[200px]">{template.title}</p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {isRTL()
                  ? "هل أنت متأكد من رغبتك في حذف هذا القالب؟ لا يمكن التراجع عن هذا الإجراء."
                  : "Are you sure you want to delete this template? This action cannot be undone."}
              </p>
              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setShowDeleteModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground font-bold text-xs transition-colors"
                >
                  {isRTL() ? "إلغاء" : "Cancel"}
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={handleDeleteTemplate}
                  className="flex-1 py-2.5 rounded-xl bg-destructive hover:bg-destructive/90 text-destructive-foreground font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  {isDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  <span>{isRTL() ? "حذف" : "Delete"}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
