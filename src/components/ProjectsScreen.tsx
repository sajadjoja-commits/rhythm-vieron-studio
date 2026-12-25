import React, { useEffect, useRef, useState, useMemo } from "react";
import {
  FolderOpen,
  Clock,
  Trash2,
  Plus,
  Play,
  Edit3,
  Archive,
  RotateCcw,
  Film,
  HardDrive,
  MoreVertical,
  Check,
  Search,
  Sparkles,
  Video,
  Layers,
  Copy,
  Download,
  Upload,
} from "lucide-react";
import { useMedia, ProjectMeta, TrashedProject } from "@/context/MediaContext";
import { toast } from "sonner";
import { t, getLang } from "@/lib/i18n";
import {
  buildProjectBackup,
  serializeVieronBackup,
  backupFilename,
  importProjectBackupText,
  VIERON_BACKUP_EXTENSION,
} from "@/services/projectBackup";

import templateUrban from "@/assets/template-urban.jpg";
import templateTravel from "@/assets/template-travel.jpg";
import templateRomantic from "@/assets/template-romantic.jpg";
import templateSport from "@/assets/template-sport.jpg";
import MediaPicker from "@/components/MediaPicker";

interface ProjectsScreenProps {
  onStartEditor: () => void;
}

const COVER_TEMPLATES = [templateUrban, templateTravel, templateRomantic, templateSport];

// Deterministic helper to get a rich artwork/collage cover for projects without custom coverImage
const getProjectCover = (project: ProjectMeta) => {
  if (project.coverImage || project.thumb) {
    return { type: "single" as const, src: project.coverImage || project.thumb };
  }
  // Generate deterministic index based on project ID/Name
  const hash = (project.id + project.name)
    .split("")
    .reduce((acc, char) => acc + char.charCodeAt(0), 0);

  const mainIndex = hash % COVER_TEMPLATES.length;
  const secondaryIndex = (hash + 1) % COVER_TEMPLATES.length;

  return {
    type: "collage" as const,
    src1: COVER_TEMPLATES[mainIndex],
    src2: COVER_TEMPLATES[secondaryIndex],
    accentHue: (hash * 37) % 360,
  };
};

const ProjectsScreen = ({ onStartEditor }: ProjectsScreenProps) => {
  const en = getLang() === "en";
  const {
    listProjects,
    loadProject,
    newProject,
    projectId,
    media,
    clips,
    listTrash,
    trashProject,
    restoreTrash,
    deleteTrashForever,
    duplicateProject,
    renameProject,
  } = useMedia();
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [trash, setTrashState] = useState<TrashedProject[]>([]);
  const [showTrash, setShowTrash] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  const refresh = async () => {
    setLoading(true);
    setProjects(await listProjects());
    setTrashState(await listTrash());
    setLoading(false);
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredProjects = useMemo(() => {
    if (!searchQuery.trim()) return projects;
    return projects.filter((p) =>
      p.name.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [projects, searchQuery]);

  const onOpen = async (id: string) => {
    if (id === projectId) {
      if (media.length > 0 && clips.length > 0) {
        onStartEditor();
      } else {
        toast.error(en ? "Project has no media. Please add photos or videos." : "المشروع لا يحتوي على وسائط. يرجى اختيار صور أو فيديوهات.");
      }
      return;
    }
    const ok = await loadProject(id);
    if (ok) {
      onStartEditor();
    }
  };

  const onNew = () => {
    newProject();
    toast.success(en ? "New Project Created" : "تم إنشاء مشروع جديد");
    onStartEditor();
  };

  const onMoveToTrash = async (p: ProjectMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpenId(null);
    const ok = await trashProject(p.id);
    if (ok) await refresh();
  };

  const onRestoreFromTrash = async (p: TrashedProject) => {
    const ok = await restoreTrash(p.id);
    if (ok) await refresh();
  };

  const onDeleteForever = async (p: TrashedProject) => {
    const ok = await deleteTrashForever(p.id);
    if (ok) await refresh();
  };

  const onStartRename = (p: ProjectMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpenId(null);
    setEditingId(p.id);
    setEditName(p.name);
  };

  const onFinishRename = async () => {
    const id = editingId;
    const nextName = editName;
    setEditingId(null);
    if (!id) return;
    const ok = await renameProject(id, nextName);
    if (ok) {
      toast.success(en ? "Renamed successfully" : "تم تغيير الاسم بنجاح");
      await refresh();
    }
  };

  const onShareProject = async (p: ProjectMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpenId(null);
    try {
      const backup = await buildProjectBackup(p.id);
      const json = serializeVieronBackup(backup);
      const filename = backupFilename(p.name, backup.exportedAt);
      const blob = new Blob([json], { type: "application/json" });
      const file = new File([blob], filename, { type: "application/json" });
      // Prefer sharing the real backup file when the platform supports file sharing.
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            title: p.name,
            text: en ? "Vireon project backup (import it on another device)" : "نسخة احتياطية لمشروع Vireon (استوردها على جهاز آخر)",
            files: [file],
          });
          return;
        } catch {
          /* user dismissed — fall through to file download */
        }
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(
        en
          ? `Backup exported: ${filename} (project + ${Object.keys(backup.files).length} media files)`
          : `تم تصدير النسخة الاحتياطية: ${filename} (المشروع + ${Object.keys(backup.files).length} ملف وسائط)`
      );
    } catch (err: any) {
      toast.error(
        en
          ? `Could not export backup: ${err?.message || "unknown error"}`
          : `تعذر تصدير النسخة الاحتياطية: ${err?.message || "خطأ غير معروف"}`
      );
    }
  };

  const importInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  const onImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (importInputRef.current) importInputRef.current.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const res = await importProjectBackupText(text);
      await refresh();
      toast.success(
        en
          ? `Imported "${res.name}" with ${res.restoredFiles} media files`
          : `تم استيراد "${res.name}" مع ${res.restoredFiles} ملف وسائط`
      );
    } catch (err: any) {
      toast.error(
        en
          ? `Invalid backup file: ${err?.message || "could not import"}`
          : `ملف نسخة احتياطية غير صالح: ${err?.message || "تعذر الاستيراد"}`
      );
    } finally {
      setImporting(false);
    }
  };

  const onDuplicateProject = async (p: ProjectMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpenId(null);
    const newId = await duplicateProject(p.id);
    if (newId) await refresh();
  };

  const formatDuration = (s: number) => {
    if (!s || isNaN(s)) return "00:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  return (
    <div className="min-h-screen pb-28 px-4 pt-6 select-none max-w-7xl mx-auto" dir={en ? "ltr" : "rtl"}>
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="font-heading text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2">
            <span>{showTrash ? t("projects.trash") : t("projects.title")}</span>
            {!showTrash && projects.length > 0 && (
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                {projects.length}
              </span>
            )}
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            {showTrash
              ? en
                ? "Deleted items will be permanently removed after 7 days"
                : "العناصر المحذوفة ستتم إزالتها نهائياً بعد 7 أيام"
              : en
              ? "Manage and edit all your media video projects"
              : "إدارة وتعديل جميع مشاريع الفيديو الخاصة بك"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowTrash(!showTrash)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border ${
              showTrash
                ? "bg-primary/15 text-primary border-primary/30 shadow-sm"
                : "bg-secondary/80 hover:bg-secondary text-muted-foreground border-border"
            }`}
          >
            {showTrash ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
            <span>{showTrash ? t("projects.projectsBtn") : t("projects.trashBtn")}</span>
            {!showTrash && trash.length > 0 && (
              <span className="w-4 h-4 rounded-full bg-destructive text-destructive-foreground text-[9px] font-bold flex items-center justify-center">
                {trash.length}
              </span>
            )}
          </button>

          {!showTrash && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept={`${VIERON_BACKUP_EXTENSION},application/json,.json`}
                className="hidden"
                onChange={onImportBackupFile}
              />
              <button
                onClick={() => importInputRef.current?.click()}
                disabled={importing}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all border bg-secondary/80 hover:bg-secondary text-muted-foreground border-border disabled:opacity-50"
                title={en ? "Import a .vieron backup" : "استيراد نسخة احتياطية .vieron"}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{importing ? (en ? "Importing..." : "جارٍ الاستيراد...") : en ? "Import Backup" : "استيراد نسخة"}</span>
              </button>
              <MediaPicker
                isNewProject
                accept="both"
                multiple
                onPicked={onStartEditor}
                className="flex items-center gap-2 px-4 py-2 rounded-xl gradient-primary glow-primary-sm text-primary-foreground text-xs font-extrabold shadow-md hover:scale-[1.02] active:scale-95 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{t("projects.new")}</span>
              </MediaPicker>
            </>
          )}
        </div>
      </div>

      {/* Search and Filter Bar */}
      {!showTrash && projects.length > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mb-5">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 rtl:left-auto rtl:right-3" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={en ? "Search projects..." : "البحث في المشاريع..."}
              className="w-full pl-9 pr-3 rtl:pl-3 rtl:pr-9 py-2 bg-card border border-border/80 rounded-xl text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/60 transition-colors"
            />
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground bg-secondary/40 px-3 py-1.5 rounded-xl border border-border/50">
            <HardDrive className="w-3.5 h-3.5 text-primary" />
            <span>{en ? "Saved projects" : "المشاريع المحفوظة"}</span>
          </div>
        </div>
      )}

      {/* Trash View */}
      {showTrash ? (
        trash.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="w-16 h-16 rounded-2xl bg-secondary/50 flex items-center justify-center mb-4 text-muted-foreground/40">
              <Archive className="w-8 h-8" />
            </div>
            <p className="text-lg font-heading font-bold text-foreground mb-1">
              <span>{t("projects.trashEmpty")}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              <span>{t("projects.trashNote", { n: "7" })}</span>
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground mb-3">
              <span>{t("projects.trashNote", { n: "7" })}</span>
            </p>
            {trash.map((p, i) => (
              <div
                key={`trash-${p.id}`}
                className="w-full flex items-center gap-3 p-3.5 rounded-2xl bg-card border border-border/80 hover:border-primary/40 transition-all animate-fade-in"
                style={{ animationDelay: `${i * 0.04}s` }}
              >
                <div className="w-12 h-12 rounded-xl bg-secondary flex items-center justify-center flex-shrink-0 opacity-60 overflow-hidden">
                  <Play className="w-4 h-4 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-foreground truncate">{p.name}</p>
                  <p className="text-[10px] text-muted-foreground">
                    <span>{t("projects.trashDeleted", { time: timeAgo(p.trashedAt, en) })}</span>
                  </p>
                </div>
                <button
                  onClick={() => onRestoreFromTrash(p)}
                  className="w-8 h-8 rounded-xl bg-primary/10 hover:bg-primary/20 flex items-center justify-center flex-shrink-0 transition-colors"
                  title={en ? "Restore" : "استعادة"}
                >
                  <RotateCcw className="w-4 h-4 text-primary" />
                </button>
                <button
                  onClick={() => onDeleteForever(p)}
                  className="w-8 h-8 rounded-xl bg-destructive/10 hover:bg-destructive/20 flex items-center justify-center flex-shrink-0 transition-colors"
                  title={en ? "Delete forever" : "حذف نهائي"}
                >
                  <Trash2 className="w-4 h-4 text-destructive" />
                </button>
              </div>
            ))}
          </div>
        )
      ) : loading ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-xs text-muted-foreground">{en ? "Loading projects..." : "جاري تحميل المشاريع..."}</span>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-20 h-20 rounded-3xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-4 text-primary">
            <FolderOpen className="w-10 h-10" />
          </div>
          <p className="text-lg font-heading font-bold text-foreground mb-1">
            {searchQuery ? (en ? "No matching projects" : "لم يتم العثور على نتائج") : t("projects.empty")}
          </p>
          <p className="text-xs text-muted-foreground mb-5 max-w-sm">
            {searchQuery
              ? en
                ? "Try searching for a different name"
                : "جرب البحث باسم آخر"
              : t("projects.emptyDesc")}
          </p>
          <MediaPicker
            isNewProject
            accept="both"
            multiple
            onPicked={onStartEditor}
            className="flex items-center gap-2 px-5 py-2.5 rounded-2xl gradient-primary text-primary-foreground text-xs font-bold shadow-lg hover:scale-105 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t("projects.startProject")}</span>
          </MediaPicker>
        </div>
      ) : (
        /* Projects Grid Layout */
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          {filteredProjects.map((p, i) => {
            const cover = getProjectCover(p);
            const isActive = p.id === projectId;

            return (
              <div
                key={`project-${p.id}`}
                onClick={() => onOpen(p.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(p.id);
                  }
                }}
                className={`group relative rounded-2xl bg-card border cursor-pointer transition-all duration-300 text-start animate-fade-in overflow-hidden hover:shadow-xl hover:-translate-y-0.5 ${
                  isActive
                    ? "border-primary/80 ring-1 ring-primary/30 shadow-lg shadow-primary/10"
                    : "border-border/80 hover:border-primary/50"
                }`}
                style={{ animationDelay: `${i * 0.04}s` }}
              >
                {/* Project Cover / Artwork Thumbnail */}
                <div className="w-full h-36 rounded-t-2xl bg-slate-950 relative overflow-hidden flex items-center justify-center">
                  {cover.type === "single" ? (
                    <img
                      src={cover.src}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  ) : (
                    /* Multi-Tile Artwork Collage for Projects without custom cover - Clean fallbacks without alt text issues */
                    <div className="w-full h-full relative grid grid-cols-2 gap-0.5 p-0.5 bg-slate-900">
                      <div className="relative overflow-hidden bg-slate-800">
                        {cover.src1 && (
                          <img
                            src={cover.src1}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-tr from-black/70 via-black/30 to-transparent" />
                      </div>
                      <div className="relative overflow-hidden bg-slate-850">
                        {cover.src2 && (
                          <img
                            src={cover.src2}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                            onError={(e) => {
                              e.currentTarget.style.display = "none";
                            }}
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-bl from-black/70 via-black/30 to-transparent" />
                      </div>
                      {/* Film Reel Accent Strip */}
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-primary via-purple-500 to-cyan-400" />
                    </div>
                  )}

                  {/* Dark gradient overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-black/30 pointer-events-none" />

                  {/* Play Button Hover Effect */}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-0 group-hover:opacity-100 transition-all duration-300 transform group-hover:scale-110 z-10">
                    <div className="w-12 h-12 rounded-full bg-primary/90 text-primary-foreground flex items-center justify-center shadow-xl backdrop-blur-md">
                      <Play className="w-5 h-5 fill-current ml-0.5 rtl:mr-0.5 rtl:ml-0" />
                    </div>
                  </div>

                  {/* Duration Badge */}
                  <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-lg bg-black/75 backdrop-blur-md border border-white/10 z-10 flex items-center gap-1">
                    <Video className="w-2.5 h-2.5 text-white/70" />
                    <span className="text-[10px] font-mono font-bold text-white/95">
                      {formatDuration(p.duration)}
                    </span>
                  </div>

                  {/* Active Status Badge */}
                  {isActive && (
                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary text-primary-foreground shadow-md z-10 animate-pulse">
                      <Check className="w-3 h-3 stroke-[3]" />
                      <span className="text-[9px] font-extrabold">{en ? "Active" : "قيد التعديل"}</span>
                    </div>
                  )}

                  {/* Resolution / Preset Tag */}
                  <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-md border border-white/10 z-10 text-[9px] font-semibold text-white/80">
                    {(p.preset as any)?.name || "HD 1080p"}
                  </div>
                </div>

                {/* Card Content Footer */}
                <div className="p-3.5 flex items-center justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    {editingId === p.id ? (
                      <div onClick={(e) => e.stopPropagation()}>
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onBlur={onFinishRename}
                          onKeyDown={(e) => e.key === "Enter" && onFinishRename()}
                          className="text-xs font-bold text-foreground bg-secondary border border-primary rounded-lg px-2 py-1 w-full focus:outline-none"
                          autoFocus
                        />
                      </div>
                    ) : (
                      <h3 className="text-xs font-extrabold text-foreground truncate group-hover:text-primary transition-colors">
                        {p.name}
                      </h3>
                    )}

                    <div className="flex items-center gap-3 mt-1.5 text-[10px] text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-muted-foreground/70" />
                        {timeAgo(p.updatedAt, en)}
                      </span>
                      <span className="flex items-center gap-1">
                        <Layers className="w-3 h-3 text-muted-foreground/70" />
                        {en ? "Multi-track" : "مسارات متعددة"}
                      </span>
                    </div>
                  </div>

                  {/* Quick Delete Trash Button & Action Options Menu */}
                  {editingId !== p.id && (
                    <div className="flex items-center gap-1">
                      {/* Direct Trash / Delete Button */}
                      <button
                        onClick={(e) => onMoveToTrash(p, e)}
                        className="w-7 h-7 rounded-lg bg-secondary/80 hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center transition-colors"
                        title={en ? "Move to Trash" : "نقل إلى سلة المهملات"}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      {/* 3 Dots Options Menu */}
                      <div className="relative">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpenId(menuOpenId === p.id ? null : p.id);
                          }}
                          className="w-7 h-7 rounded-lg bg-secondary/80 hover:bg-secondary flex items-center justify-center transition-colors"
                          title={en ? "Options" : "خيارات"}
                        >
                          <MoreVertical className="w-3.5 h-3.5 text-muted-foreground" />
                        </button>

                        {menuOpenId === p.id && (
                          <div
                            className="absolute bottom-9 right-0 rtl:right-auto rtl:left-0 z-50 bg-card border border-border/90 rounded-2xl shadow-2xl py-1.5 min-w-[150px] animate-scale-in"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              onClick={() => {
                                setMenuOpenId(null);
                                onOpen(p.id);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-colors"
                            >
                              <Play className="w-3.5 h-3.5 text-primary" />
                              <span>{en ? "Open Project" : "فتح المشروع"}</span>
                            </button>

                            <button
                              onClick={(e) => onStartRename(p, e)}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-foreground" />
                              <span>{en ? "Rename" : "إعادة تسمية"}</span>
                            </button>

                            <button
                              onClick={(e) => onDuplicateProject(p, e)}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-colors"
                            >
                              <Copy className="w-3.5 h-3.5 text-cyan-400" />
                              <span>{en ? "Duplicate" : "نسخ وتكرار"}</span>
                            </button>

                            <button
                              onClick={(e) => onShareProject(p, e)}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-colors"
                            >
                              <Download className="w-3.5 h-3.5 text-purple-400" />
                              <span>{en ? "Export Backup (.vieron)" : "تصدير نسخة (.vieron)"}</span>
                            </button>

                            <div className="h-px bg-border/60 my-1" />

                            <button
                              onClick={(e) => onMoveToTrash(p, e)}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-destructive" />
                              <span>{en ? "Delete" : "حذف لـ المهملات"}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {menuOpenId && (
        <div className="fixed inset-0 z-40 bg-black/10" onClick={() => setMenuOpenId(null)} />
      )}
    </div>
  );
};

function timeAgo(ts: number, en: boolean) {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return en ? "Just now" : "الآن";
  if (m < 60) return en ? `${m}m ago` : `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return en ? `${h}h ago` : `منذ ${h} ساعة`;
  const d = Math.floor(h / 24);
  return en ? `${d}d ago` : `منذ ${d} يوم`;
}

export default ProjectsScreen;
