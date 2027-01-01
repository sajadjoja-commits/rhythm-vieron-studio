import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Power,
  PowerOff,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
import { getLang } from "@/lib/i18n";
import {
  assessLocalLlmDevice,
  hasLocalLlmConsent,
  localLlmManager,
  setLocalLlmConsent,
  type LocalLlmModelManager,
} from "@/services/ai/localLlmModel";
import { DEFAULT_LOCAL_LLM_MODEL } from "@/services/ai/localLlm/spec";
import {
  LOCAL_LLM_EVENT,
  type LocalLlmDeviceAssessment,
  type LocalLlmProgress,
  type LocalLlmStatus,
} from "@/services/ai/localLlm/types";

interface Props {
  /** Injectable for tests; defaults to the app-wide singleton manager. */
  manager?: LocalLlmModelManager;
  onStatusChange?: (status: LocalLlmStatus | null) => void;
}

const T = (ar: string, en: string) => (getLang() === "ar" ? ar : en);
const MB = 1024 * 1024;

function formatMB(bytes: number): string {
  return `${Math.round(bytes / MB)} MB`;
}

const STAGE_LABEL: Record<string, { ar: string; en: string }> = {
  not_installed: { ar: "غير مثبت", en: "Not installed" },
  downloading: { ar: "جاري التنزيل", en: "Downloading" },
  verifying_files: { ar: "التحقق من الملفات", en: "Verifying files" },
  installing: { ar: "التثبيت", en: "Installing" },
  verifying_inference: { ar: "التحقق من التشغيل الفعلي", en: "Verifying real inference" },
  installed_unverified: { ar: "مثبت — بانتظار التحقق", en: "Installed — unverified" },
  ready: { ar: "جاهز ومتحقق", en: "Ready & verified" },
  loading: { ar: "تحميل النموذج", en: "Loading model" },
  generating: { ar: "توليد", en: "Generating" },
  corrupt: { ar: "ملفات تالفة", en: "Corrupt files" },
  error: { ar: "خطأ", en: "Error" },
};

type Busy = "installing" | "loading" | "verifying" | "deleting" | "unloading" | null;

export default function LocalLlmModelPanel({ manager, onStatusChange }: Props) {
  const activeManager = manager ?? localLlmManager;
  const spec = DEFAULT_LOCAL_LLM_MODEL;
  const [status, setStatus] = useState<LocalLlmStatus | null>(null);
  const [assessment, setAssessment] = useState<LocalLlmDeviceAssessment | null>(null);
  const [progress, setProgress] = useState<LocalLlmProgress | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await activeManager.getStatus(spec.id);
      if (!mountedRef.current) return;
      setStatus(next);
      onStatusChange?.(next);
    } catch (err) {
      if (!mountedRef.current) return;
      setError((err as Error)?.message ?? String(err));
    }
    try {
      const nextAssessment = await assessLocalLlmDevice(spec);
      if (mountedRef.current) setAssessment(nextAssessment);
    } catch {
      /* assessment failure leaves the panel with unknown device state */
    }
  }, [activeManager, spec, onStatusChange]);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    const onChange = () => {
      void refresh();
    };
    window.addEventListener(LOCAL_LLM_EVENT, onChange);
    return () => {
      mountedRef.current = false;
      window.removeEventListener(LOCAL_LLM_EVENT, onChange);
      abortRef.current?.abort();
    };
  }, [refresh]);

  const consent = hasLocalLlmConsent() || Boolean(status?.consent);

  const effectiveStage = useMemo(() => {
    if (busy === "installing" && progress) return progress.stage;
    if (busy === "loading") return "loading";
    if (busy === "verifying") return "verifying_files";
    return status?.stage ?? "not_installed";
  }, [busy, progress, status]);

  const stageLabel = STAGE_LABEL[effectiveStage] ?? STAGE_LABEL.not_installed;
  const initializing = status === null;

  const handleAgree = () => {
    setLocalLlmConsent(true);
    setError(null);
    setInfo(
      T(
        "سُجّلت موافقتك. لم يبدأ أي تنزيل بعد — اضغط «تنزيل وتثبيت» للبدء.",
        "Consent recorded. No download has started yet — press “Download & install” to begin."
      )
    );
    void refresh();
  };

  const handleDecline = () => {
    setLocalLlmConsent(false);
    setConsentChecked(false);
    setError(null);
    setInfo(null);
    void refresh();
  };

  const runInstall = async () => {
    if (!consent) return;
    if (assessment && !assessment.eligible) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy("installing");
    setError(null);
    setInfo(null);
    setProgress(null);
    try {
      const meta = await activeManager.install(spec.id, {
        signal: controller.signal,
        onProgress: (p) => {
          if (mountedRef.current) setProgress(p);
        },
      });
      if (mountedRef.current) {
        setInfo(
          T(
            `تم التثبيت والتحقق: «${meta.verificationSample ?? ""}»`,
            `Installed and verified: “${meta.verificationSample ?? ""}”`
          )
        );
      }
    } catch (err) {
      if (controller.signal.aborted && !mountedRef.current) return;
      const message = (err as Error)?.message ?? String(err);
      if (!mountedRef.current) return;
      setError(message);
    } finally {
      abortRef.current = null;
      if (mountedRef.current) {
        setBusy(null);
        setProgress(null);
        await refresh();
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    activeManager.cancel();
  };

  const handleLoad = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy("loading");
    setError(null);
    try {
      const result = await activeManager.load(spec.id, { signal: controller.signal });
      if (mountedRef.current) {
        setInfo(T(`تم تحميل النموذج في الذاكرة (${Math.round(result.loadMs)} ms).`, `Model loaded into memory (${Math.round(result.loadMs)} ms).`));
      }
    } catch (err) {
      if (mountedRef.current) setError((err as Error)?.message ?? String(err));
    } finally {
      abortRef.current = null;
      if (mountedRef.current) {
        setBusy(null);
        await refresh();
      }
    }
  };

  const handleUnload = async () => {
    setBusy("unloading");
    setError(null);
    try {
      await activeManager.unload(spec.id);
      if (mountedRef.current) setInfo(T("أُفرغت الذاكرة من النموذج.", "Model unloaded from memory."));
    } catch (err) {
      if (mountedRef.current) setError((err as Error)?.message ?? String(err));
    } finally {
      if (mountedRef.current) {
        setBusy(null);
        await refresh();
      }
    }
  };

  const handleVerifyFiles = async () => {
    setBusy("verifying");
    setError(null);
    try {
      const meta = await activeManager.verifyInstalledFiles(spec.id);
      if (mountedRef.current) {
        setInfo(
          meta.status === "ready"
            ? T("الملفات سليمة والتحقق التشغيلي محفوظ.", "Files are intact and inference verification is preserved.")
            : T("الملفات سليمة لكن يلزم تحقق تشغيل فعلي.", "Files are intact but real inference verification is still required.")
        );
      }
    } catch (err) {
      if (mountedRef.current) setError((err as Error)?.message ?? String(err));
    } finally {
      if (mountedRef.current) {
        setBusy(null);
        await refresh();
      }
    }
  };

  const handleDelete = async () => {
    setBusy("deleting");
    setError(null);
    try {
      await activeManager.deleteModel(spec.id);
      if (mountedRef.current) {
        setInfo(T("حُذف النموذج وملفاته من الجهاز.", "Model and its files were removed from the device."));
        setConfirmDelete(false);
      }
    } catch (err) {
      if (mountedRef.current) setError((err as Error)?.message ?? String(err));
    } finally {
      if (mountedRef.current) {
        setBusy(null);
        await refresh();
      }
    }
  };

  const busyInference = busy === "loading" || busy === "unloading" || busy === "deleting";
  const installing = busy === "installing";
  const eligible = assessment?.eligible ?? true;
  const blockingReasons = assessment?.reasons.filter(
    (r) => r === "no_wasm" || r === "no_worker" || r === "low_memory" || r === "low_storage"
  ) ?? [];
  const canInstall =
    consent && eligible && !installing && !busyInference && effectiveStage !== "ready";

  const statusTone =
    status?.stage === "ready" || effectiveStage === "ready"
      ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
      : effectiveStage === "corrupt" || status?.stage === "corrupt" || status?.lastError || error
        ? "text-amber-400 border-amber-500/30 bg-amber-500/10"
        : "text-muted-foreground border-border/50 bg-secondary/30";

  return (
    <div
      data-testid="local-llm-panel"
      className="rounded-2xl border border-border/50 bg-secondary/20 p-2.5 space-y-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-bold text-foreground flex items-center gap-1.5">
            <Cpu className="w-3 h-3 text-primary" />
            {T("نموذج المحادثة المحلي", "Local chat model")}
          </p>
          <p className="text-[9px] text-muted-foreground leading-snug mt-0.5">
            {getLang() === "ar" ? spec.nameAr : spec.name}
          </p>
        </div>
        <span
          data-testid="local-llm-stage"
          data-stage={effectiveStage}
          className={`shrink-0 text-[8.5px] font-bold px-1.5 py-0.5 rounded-md border ${statusTone}`}
        >
          {initializing ? T("جاري الفحص…", "Checking…") : T(stageLabel.ar, stageLabel.en)}
        </span>
      </div>

      <p className="text-[9px] text-muted-foreground leading-relaxed">
        {T(
          "يعمل بالكامل داخل الجهاز بعد التثبيت (Web Worker + WASM) ولا يرسل نصك أو وسائطك لأي خدمة. التنزيل من المصدر الرسمي على Hugging Face فقط وبعد موافقتك.",
          "Runs completely on device after install (Web Worker + WASM) and never sends your text or media anywhere. Files download only from the official Hugging Face source after your consent."
        )}
      </p>

      <div className="flex flex-wrap gap-1.5 text-[8.5px] text-muted-foreground">
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-background/40 border border-border/40">
          <HardDrive className="w-2.5 h-2.5" />
          {formatMB(spec.sizeBytes)} · {spec.license}
        </span>
        <span className="px-1.5 py-0.5 rounded-md bg-background/40 border border-border/40">
          {T("الحد الأدنى للذاكرة", "Min RAM")}: {spec.minRamMB} MB
        </span>
        <span className="px-1.5 py-0.5 rounded-md bg-background/40 border border-border/40">
          {T("مساحة مطلوبة", "Required storage")}: {spec.minFreeStorageMB} MB
        </span>
      </div>

      {assessment && (
        <div
          data-testid="local-llm-device"
          className="rounded-xl border border-border/40 bg-background/30 p-2 space-y-1"
        >
          <p className="text-[9px] text-muted-foreground">
            {T("فحص الجهاز: ", "Device check: ")}
            {assessment.memoryKnown
              ? `${T("الذاكرة", "Memory")} ${assessment.memoryMB} MB`
              : T("الذاكرة غير معروفة", "memory unknown")}
            {" · "}
            {assessment.storageKnown
              ? `${T("مساحة حرة", "Free storage")} ${assessment.freeStorageMB} MB`
              : T("المساحة غير معروفة", "storage unknown")}
          </p>
          {!assessment.eligible && (
            <p data-testid="local-llm-ineligible" className="text-[9px] text-amber-400 leading-snug flex gap-1.5">
              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
              {blockingReasons.includes("low_memory")
                ? T(
                    `ذاكرة الجهاز أقل من ${spec.minRamMB} MB المطلوبة لهذا النموذج.`,
                    `Device memory is below the ${spec.minRamMB} MB required for this model.`
                  )
                : blockingReasons.includes("low_storage")
                  ? T(
                      `المساحة الحرة أقل من ${spec.minFreeStorageMB} MB المطلوبة للتثبيت.`,
                      `Free storage is below the ${spec.minFreeStorageMB} MB required to install.`
                    )
                  : T(
                      "هذا الجهاز لا يدعم تشغيل النموذج محليًا (WebAssembly/Worker غير متاح).",
                      "This device cannot run the model locally (WebAssembly/Worker unavailable)."
                    )}
            </p>
          )}
        </div>
      )}

      {/* Explicit consent gate */}
      {!consent && (
        <div
          data-testid="local-llm-consent"
          className="rounded-xl border border-primary/30 bg-primary/5 p-2 space-y-1.5"
        >
          <label className="flex items-start gap-1.5 text-[9px] text-foreground leading-snug cursor-pointer">
            <input
              type="checkbox"
              data-testid="local-llm-consent-checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              {T(
                `أوافق على تنزيل ملفات النموذج (${formatMB(spec.sizeBytes)}) من ${spec.sourceUrl} إلى هذا الجهاز. بعد التثبيت يعمل بدون إنترنت.`,
                `I consent to downloading the model files (${formatMB(spec.sizeBytes)}) from ${spec.sourceUrl} to this device. After install it works offline.`
              )}
            </span>
          </label>
          <div className="flex gap-1.5">
            <button
              type="button"
              data-testid="local-llm-consent-agree"
              disabled={!consentChecked}
              onClick={handleAgree}
              className="text-[9.5px] font-bold px-2.5 py-1 rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
            >
              {T("أوافق", "I agree")}
            </button>
            <button
              type="button"
              data-testid="local-llm-consent-decline"
              onClick={handleDecline}
              className="text-[9.5px] px-2.5 py-1 rounded-lg border border-border/60 text-muted-foreground hover:text-foreground"
            >
              {T("رفض", "Decline")}
            </button>
          </div>
          <p className="text-[8.5px] text-muted-foreground">
            {T(
              "لا يوجد أي تنزيل أو اتصال قبل الموافقة الصريحة.",
              "Nothing is downloaded or contacted before explicit consent."
            )}
          </p>
        </div>
      )}

      {/* Install / progress controls */}
      {consent && effectiveStage !== "ready" && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="local-llm-download"
              disabled={!canInstall}
              onClick={() => { void runInstall(); }}
              className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2.5 py-1 rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
            >
              {installing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              {effectiveStage === "installed_unverified" || effectiveStage === "corrupt"
                ? T("تحقق وأكمل التثبيت", "Verify & finish install")
                : T("تنزيل وتثبيت", "Download & install")}
            </button>
            {installing && (
              <button
                type="button"
                data-testid="local-llm-cancel"
                onClick={handleCancel}
                className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2.5 py-1 rounded-lg bg-destructive/90 text-destructive-foreground"
              >
                <Square className="w-3 h-3" />
                {T("إلغاء", "Cancel")}
              </button>
            )}
            {!installing && (status?.installed || status?.stage === "installed_unverified" || status?.stage === "corrupt") && (
              <>
                <button
                  type="button"
                  data-testid="local-llm-verify"
                  disabled={busyInference}
                  onClick={() => { void handleVerifyFiles(); }}
                  className="inline-flex items-center gap-1 text-[9.5px] px-2.5 py-1 rounded-lg border border-border/60 text-foreground disabled:opacity-40"
                >
                  <ShieldCheck className="w-3 h-3" />
                  {T("فحص الملفات", "Check files")}
                </button>
                <button
                  type="button"
                  data-testid="local-llm-delete"
                  disabled={busyInference}
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 text-[9.5px] px-2.5 py-1 rounded-lg border border-destructive/40 text-destructive disabled:opacity-40"
                >
                  <Trash2 className="w-3 h-3" />
                  {T("حذف", "Delete")}
                </button>
              </>
            )}
          </div>
          {installing && progress && (
            <div data-testid="local-llm-progress" className="space-y-1">
              <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }}
                />
              </div>
              <p className="text-[8.5px] text-muted-foreground">
                {progress.stage === "downloading"
                  ? T(
                      `تنزيل ${progress.filePath ?? ""} (${progress.fileIndex !== undefined && progress.fileCount ? `${progress.fileIndex + 1}/${progress.fileCount}` : ""}) · ${progress.percent}% · ${formatMB(progress.receivedBytes)} / ${formatMB(progress.totalBytes)}${progress.speedMBps ? ` · ${progress.speedMBps.toFixed(2)} MB/s` : ""}${progress.etaSeconds !== undefined ? ` · ${T("المتبقي", "ETA")} ${progress.etaSeconds}s` : ""}`,
                      `Downloading ${progress.filePath ?? ""} (${progress.fileIndex !== undefined && progress.fileCount ? `${progress.fileIndex + 1}/${progress.fileCount}` : ""}) · ${progress.percent}% · ${formatMB(progress.receivedBytes)} / ${formatMB(progress.totalBytes)}${progress.speedMBps ? ` · ${progress.speedMBps.toFixed(2)} MB/s` : ""}${progress.etaSeconds !== undefined ? ` · ETA ${progress.etaSeconds}s` : ""}`
                    )
                  : progress.stage === "verifying_files"
                    ? T(
                        `التحقق من SHA-256 والحجم (${progress.fileIndex !== undefined ? progress.fileIndex + 1 : 0}/${progress.fileCount ?? spec.files.length})`,
                        `Verifying SHA-256 and size (${progress.fileIndex !== undefined ? progress.fileIndex + 1 : 0}/${progress.fileCount ?? spec.files.length})`
                      )
                    : progress.stage === "installing"
                      ? T("تثبيت الملفات المتحقق منها…", "Committing verified files…")
                      : progress.stage === "verifying_inference"
                        ? T(
                            progress.message
                              ? `التحقق من التشغيل: ${progress.message}`
                              : "تحميل النموذج وتشغيل اختبار توليد حقيقي…",
                            progress.message
                              ? `Inference check: ${progress.message}`
                              : "Loading the model and running a real generation check…"
                          )
                        : T(stageLabel.ar, stageLabel.en)}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Ready controls */}
      {status?.ready && (
        <div className="space-y-1.5">
          {status.meta?.verificationSample && (
            <p data-testid="local-llm-verification" className="text-[8.5px] text-emerald-300/90">
              {T("اختبار التوليد الفعلي: ", "Real generation check: ")}
              «{status.meta.verificationSample}»
              {status.meta.loadMs !== undefined && status.meta.inferenceMs !== undefined
                ? ` · ${T("تحميل", "load")} ${Math.round(status.meta.loadMs)} ms · ${T("توليد", "inference")} ${Math.round(status.meta.inferenceMs)} ms`
                : ""}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {status.loaded ? (
              <button
                type="button"
                data-testid="local-llm-unload"
                disabled={busy !== null}
                onClick={() => { void handleUnload(); }}
                className="inline-flex items-center gap-1 text-[9.5px] px-2.5 py-1 rounded-lg border border-border/60 text-foreground disabled:opacity-40"
              >
                {busy === "unloading" ? <Loader2 className="w-3 h-3 animate-spin" /> : <PowerOff className="w-3 h-3" />}
                {T("إفراغ الذاكرة", "Unload")}
              </button>
            ) : (
              <button
                type="button"
                data-testid="local-llm-load"
                disabled={busy !== null}
                onClick={() => { void handleLoad(); }}
                className="inline-flex items-center gap-1 text-[9.5px] font-bold px-2.5 py-1 rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
              >
                {busy === "loading" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Power className="w-3 h-3" />}
                {T("تحميل في الذاكرة", "Load into memory")}
              </button>
            )}
            <button
              type="button"
              data-testid="local-llm-verify"
              disabled={busy !== null}
              onClick={() => { void handleVerifyFiles(); }}
              className="inline-flex items-center gap-1 text-[9.5px] px-2.5 py-1 rounded-lg border border-border/60 text-foreground disabled:opacity-40"
            >
              {busy === "verifying" ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              {T("فحص الملفات", "Check files")}
            </button>
            <button
              type="button"
              data-testid="local-llm-delete"
              disabled={busy !== null}
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1 text-[9.5px] px-2.5 py-1 rounded-lg border border-destructive/40 text-destructive disabled:opacity-40"
            >
              <Trash2 className="w-3 h-3" />
              {T("حذف", "Delete")}
            </button>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div
          data-testid="local-llm-confirm-delete"
          className="rounded-xl border border-destructive/40 bg-destructive/10 p-2 space-y-1.5"
        >
          <p className="text-[9px] text-destructive leading-snug">
            {T(
              "سيُحذف النموذج وكل ملفاته (~495 MB) من هذا الجهاز. تحتاج تنزيله من جديد لاستخدامه لاحقًا.",
              "The model and all its files (~495 MB) will be removed from this device. You will need to download it again to use it later."
            )}
          </p>
          <div className="flex gap-1.5">
            <button
              type="button"
              data-testid="local-llm-confirm-delete-yes"
              disabled={busy !== null}
              onClick={() => { void handleDelete(); }}
              className="text-[9.5px] font-bold px-2.5 py-1 rounded-lg bg-destructive text-destructive-foreground disabled:opacity-40"
            >
              {T("تأكيد الحذف", "Confirm delete")}
            </button>
            <button
              type="button"
              data-testid="local-llm-confirm-delete-no"
              onClick={() => setConfirmDelete(false)}
              className="text-[9.5px] px-2.5 py-1 rounded-lg border border-border/60 text-muted-foreground"
            >
              {T("إلغاء", "Cancel")}
            </button>
          </div>
        </div>
      )}

      {status?.stage === "installed_unverified" && !installing && (
        <p className="text-[9px] text-amber-400/90 leading-snug">
          {T(
            "الملفات مثبتة لكن لم ينجح تحقق التشغيل الفعلي بعد — لا يُعتبر النموذج جاهزًا حتى ينجح. أعد المحاولة دون إعادة التنزيل.",
            "Files are installed but the real inference check has not passed yet — the model is not marked ready until it does. Retry without re-downloading."
          )}
        </p>
      )}
      {status?.stage === "corrupt" && !installing && (
        <p data-testid="local-llm-corrupt" className="text-[9px] text-amber-400/90 leading-snug flex gap-1.5">
          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
          {T("الملفات المثبتة تالفة أو ناقصة", "Installed files are corrupt or incomplete")}
          {status.lastError ? `: ${status.lastError}` : "."}
        </p>
      )}
      {status?.lastError && status.stage !== "corrupt" && !installing && (
        <p data-testid="local-llm-last-error" className="text-[9px] text-amber-400/90 leading-snug">
          {T("آخر خطأ: ", "Last error: ")}
          {status.lastError}
        </p>
      )}
      {info && (
        <p data-testid="local-llm-info" className="text-[9px] text-emerald-300/90 leading-snug flex gap-1.5">
          <Check className="w-3 h-3 shrink-0 mt-0.5" />
          {info}
        </p>
      )}
      {error && (
        <p data-testid="local-llm-error" className="text-[9px] text-destructive leading-snug flex gap-1.5">
          <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
          {error}
        </p>
      )}
    </div>
  );
}
