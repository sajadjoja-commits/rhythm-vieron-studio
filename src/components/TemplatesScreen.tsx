import { useEffect, useRef, useState } from "react";
import {
  Search, Sparkles, Wand2, Loader2, Film, Upload, Trash2, Share2, Plus, Check, Clock, Play
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useMedia } from "@/context/MediaContext";
import { toast } from "sonner";
import { t, getLang } from "@/lib/i18n";
import {
  fetchPublishedTemplates,
  deletePublishedTemplate,
  incrementTemplateUses,
  importTemplateFromJson,
  exportTemplateToJson,
} from "@/services/templateService";
import { PublishedTemplate } from "@/types/template";
import PublishTemplateDialog from "@/components/editor/PublishTemplateDialog";

interface TemplatesScreenProps {
  onStartEditor: () => void;
  onSelectPublishedTemplate?: (template: PublishedTemplate) => void;
}

function triggerJsonDownload(template: PublishedTemplate) {
  const blob = new Blob([exportTemplateToJson(template)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const safeName = template.title.replace(/[^\w\u0600-\u06FF-]+/g, "-").slice(0, 40) || "template";
  link.href = url;
  link.download = `vireon-template-${safeName}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TemplatesScreen = ({ onStartEditor, onSelectPublishedTemplate }: TemplatesScreenProps) => {
  const en = getLang() === "en";
  const { clips } = useMedia();

  const [templates, setTemplates] = useState<PublishedTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [templateToDelete, setTemplateToDelete] = useState<PublishedTemplate | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showSaveDialog, setShowSaveDialog] = useState(false);

  const importInputRef = useRef<HTMLInputElement>(null);

  const refreshTemplates = async () => {
    setLoading(true);
    try {
      setTemplates(await fetchPublishedTemplates());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshTemplates();
    const onFocus = () => void refreshTemplates();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const handleImportTemplate = async (file: File) => {
    try {
      const text = await file.text();
      await importTemplateFromJson(text);
      await refreshTemplates();
      toast.success(en ? "Template imported" : "تم استيراد القالب");
    } catch {
      toast.error(en ? "Invalid template file" : "ملف القالب غير صالح");
    }
  };

  const handleDeleteTemplate = async (template: PublishedTemplate) => {
    setIsDeleting(true);
    try {
      const ok = await deletePublishedTemplate(template.id);
      if (ok) {
        setTemplates((prev) => prev.filter((item) => item.id !== template.id));
        toast.success(en ? "Template deleted successfully" : "تم حذف القالب بنجاح");
        setTemplateToDelete(null);
      } else {
        toast.error(en ? "Failed to delete template" : "حدث خطأ أثناء حذف القالب");
      }
    } catch {
      toast.error(en ? "Failed to delete template" : "حدث خطأ أثناء حذف القالب");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleUseTemplate = async (template: PublishedTemplate) => {
    void incrementTemplateUses(template.id);
    if (onSelectPublishedTemplate) {
      onSelectPublishedTemplate(template);
    } else {
      onStartEditor();
    }
  };

  const handleShareTemplate = async (template: PublishedTemplate) => {
    const safeName = template.title.replace(/[^\w\u0600-\u06FF-]+/g, "-").slice(0, 40) || "template";
    try {
      const blob = new Blob([exportTemplateToJson(template)], { type: "application/json" });
      const file = new File([blob], `vireon-template-${safeName}.json`, { type: "application/json" });
      const nav = navigator as any;
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({
          title: template.title,
          text: en ? `Template: ${template.title}` : `قالب: ${template.title}`,
          files: [file],
        });
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      // Fall through to a downloadable file.
    }
    triggerJsonDownload(template);
    toast.success(
      en
        ? "Template file saved — send it to anyone to import in Templates"
        : "تم حفظ ملف القالب — أرسله لأي شخص لاستيراده من القوالب"
    );
  };

  const filtered = templates.filter((tpl) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      tpl.title.toLowerCase().includes(q) ||
      (tpl.creator_name || "").toLowerCase().includes(q) ||
      (tpl.hashtags || []).some((tag) => tag.toLowerCase().includes(q))
    );
  });

  return (
    <div className="min-h-screen pb-24 px-4 pt-6 max-w-4xl mx-auto" dir={en ? "ltr" : "rtl"}>
      <div className="flex items-center justify-between mb-1">
        <h1 className="font-heading text-2xl font-bold text-foreground">{t("templates.title")}</h1>
        <span className="flex items-center gap-1 text-[11px] font-bold text-primary">
          <Sparkles className="w-3.5 h-3.5" />
          {templates.length}
        </span>
      </div>
      <p className="text-xs text-muted-foreground mb-4 leading-relaxed">{t("templates.subtitle")}</p>

      {/* Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImportTemplate(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => importInputRef.current?.click()}
          className="flex items-center justify-center gap-2 py-3 px-3 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:border-primary/50 transition-colors"
        >
          <Upload className="w-4 h-4 text-primary" />
          {en ? "Import Template File" : "استيراد ملف قالب"}
        </button>
        {clips.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowSaveDialog(true)}
            className="flex items-center justify-center gap-2 py-3 px-3 rounded-xl gradient-primary text-primary-foreground text-xs font-bold shadow-sm hover:brightness-110 transition-all"
          >
            <Plus className="w-4 h-4" />
            {en ? "Save Current Project as Template" : "حفظ المشروع الحالي كقالب"}
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartEditor}
            className="flex items-center justify-center gap-2 py-3 px-3 rounded-xl gradient-primary text-primary-foreground text-xs font-bold shadow-sm hover:brightness-110 transition-all"
          >
            <Plus className="w-4 h-4" />
            {en ? "Create a Template in the Editor" : "إنشاء قالب في المحرر"}
          </button>
        )}
      </div>

      {/* Search */}
      <div className="relative mb-5">
        <Search className={`absolute ${en ? "left-3" : "right-3"} top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground`} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("templates.search")}
          className={`w-full bg-card border border-border rounded-xl py-3 ${en ? "pl-10 pr-4" : "pr-10 pl-4"} text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors`}
        />
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <Loader2 className="w-7 h-7 text-primary animate-spin" />
          <p className="text-xs text-muted-foreground">{en ? "Loading templates..." : "جاري تحميل القوالب..."}</p>
        </div>
      ) : templates.length === 0 ? (
        <div className="text-center py-12 bg-card border border-border rounded-2xl p-6 space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <Wand2 className="w-7 h-7" />
          </div>
          <p className="font-heading font-bold text-sm text-foreground">
            {en ? "No Templates Yet" : "لا توجد قوالب بعد"}
          </p>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">
            {en
              ? "Build your edit in the editor, then choose Export → Save as Template to store it here. Export the template file to share it with others so they can import it and use it with their own media."
              : "صمّم مشروعك في المحرر ثم اختر تصدير ← حفظ كقالب ليظهر هنا. صدّر ملف القالب لمشاركته مع الآخرين ليستوردوه ويستخدموه مع وسائطهم."}
          </p>
          <button
            type="button"
            onClick={onStartEditor}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl gradient-primary text-primary-foreground text-xs font-bold"
          >
            <Film className="w-4 h-4" />
            {en ? "Open Editor" : "فتح المحرر"}
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="text-center text-sm text-muted-foreground py-10">{t("templates.noMatch")}</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {filtered.map((tpl) => (
            <div
              key={tpl.id}
              className="bg-card border border-border rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between hover:border-primary/40 transition-colors"
            >
              <div className="relative h-40 bg-black overflow-hidden">
                {tpl.cover_url ? (
                  <img src={tpl.cover_url} alt={tpl.title} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-muted-foreground bg-gradient-to-br from-primary/20 via-secondary to-accent/20">
                    <Film className="w-8 h-8 opacity-50 mb-1" />
                    <span className="text-[10px] font-bold text-foreground/70">{tpl.title}</span>
                  </div>
                )}
                <div className="absolute top-2 right-2 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md text-[10px] font-bold text-white border border-white/10 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {tpl.project_data?.totalDuration ? `${tpl.project_data.totalDuration.toFixed(0)}s` : "—"}
                </div>
                <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md text-[10px] font-bold text-white border border-white/10 flex items-center gap-1">
                  <Play className="w-3 h-3" />
                  {tpl.uses_count || 0}
                </div>
              </div>

              <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="font-heading font-bold text-sm text-foreground line-clamp-1">{tpl.title}</h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {en ? "By: " : "بواسطة: "}
                    <span className="text-foreground font-semibold">{tpl.creator_name || (en ? "Creator" : "صانع محتوى")}</span>
                  </p>
                  {tpl.hashtags?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {tpl.hashtags.map((tag, i) => (
                        <span key={i} className="text-[10px] text-primary font-medium">{tag}</span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 pt-2 border-t border-border mt-3">
                  <button
                    type="button"
                    onClick={() => void handleUseTemplate(tpl)}
                    className="flex-1 py-2 px-2 rounded-xl gradient-primary text-primary-foreground font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    <span>{en ? "Use Template" : "استخدام القالب"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleShareTemplate(tpl)}
                    className="p-2 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground border border-border transition-colors"
                    title={en ? "Share Template File" : "مشاركة ملف القالب"}
                  >
                    <Share2 className="w-4 h-4 text-muted-foreground hover:text-foreground" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setTemplateToDelete(tpl)}
                    className="p-2 rounded-xl bg-destructive/10 hover:bg-destructive/20 text-destructive border border-destructive/20 transition-colors"
                    title={en ? "Delete Template" : "حذف القالب"}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Save current project as template */}
      <PublishTemplateDialog
        open={showSaveDialog}
        onClose={() => {
          setShowSaveDialog(false);
          void refreshTemplates();
        }}
        onSaved={() => void refreshTemplates()}
      />

      {/* Delete confirmation */}
      <AnimatePresence>
        {templateToDelete && (
          <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" dir={en ? "ltr" : "rtl"}>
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
                    {en ? "Delete Template" : "حذف القالب"}
                  </h3>
                  <p className="text-xs text-muted-foreground truncate max-w-[200px]">{templateToDelete.title}</p>
                </div>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed">{t("templates.deleteConfirm")}</p>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setTemplateToDelete(null)}
                  className="flex-1 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground font-bold text-xs transition-colors"
                >
                  {en ? "Cancel" : "إلغاء"}
                </button>
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => void handleDeleteTemplate(templateToDelete)}
                  className="flex-1 py-2.5 rounded-xl bg-destructive hover:bg-destructive/90 text-destructive-foreground font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  {isDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  <span>{en ? "Delete" : "حذف"}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default TemplatesScreen;
