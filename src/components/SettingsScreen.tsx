import { useState, useEffect } from "react";
import { User, Globe, Moon, Sun, Monitor, LogOut, Info, Bell, BellOff, HardDrive, Trash2, Shield, Smartphone, Download, RefreshCw, CheckCircle2, ExternalLink, Copy, Share2, Crown } from "lucide-react";
import { VireonLogo } from "@/components/VireonLogo";
import { t, setLang as applyLang } from "@/lib/i18n";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { getLocalProfile } from "@/lib/localProfile";
import { useAdGate } from "@/context/AdGateContext";
import { isPremium } from "@/lib/adManager";

interface SettingsScreenProps {}

import { applyThemeToDOM } from "@/lib/theme";
import { Capacitor } from "@/lib/native";
import buildInfo from "@/build_info.json";
import { WEB_APP_URL, copyText, isHostedWebBuild } from "@/lib/appLinks";
import {
  AppUpdateService,
  describeUpdateError,
  formatBytes,
  type AppUpdateManifest,
} from "@/services/ota/ApkUpdateService";

const SettingsScreen = (_props: SettingsScreenProps) => {
  const { installed, install, isNative } = useInstallPrompt();
  const { openPaywall } = useAdGate();
  const [premiumActive, setPremiumActive] = useState(() => isPremium());
  const [theme, setTheme] = useState<"dark" | "light" | "auto">(() => (localStorage.getItem("vireon:theme") as any) || "dark");
  const [lang, setLangState] = useState<"ar" | "en">(() => (localStorage.getItem("vireon:lang") as any) || "ar");
  const [notifications, setNotifications] = useState(() => localStorage.getItem("vireon:notifications") !== "0");
  const [storageUsed, setStorageUsed] = useState("...");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [updatePhase, setUpdatePhase] = useState<"idle" | "checking" | "uptodate" | "available" | "downloading" | "ready" | "installing" | "error" | "web-ready">("idle");
  const [updateManifest, setUpdateManifest] = useState<AppUpdateManifest | null>(null);
  const [downloadRatio, setDownloadRatio] = useState(0);
  const [downloadedPath, setDownloadedPath] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const handleCopyWebLink = async () => {
    const ok = await copyText(WEB_APP_URL);
    setLinkCopied(ok);
    if (ok) window.setTimeout(() => setLinkCopied(false), 2000);
  };

  const handleShareWebLink = async () => {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "VIERON AI Studio",
          text: lang === "en" ? "Try VIERON AI Studio in the browser" : "جرّب VIERON AI Studio من المتصفح",
          url: WEB_APP_URL,
        });
        return;
      } catch {
        /* The user dismissed the share sheet; fall back to copying. */
      }
    }
    await handleCopyWebLink();
  };

  useEffect(() => {
    const syncPremium = () => setPremiumActive(isPremium());
    window.addEventListener("vireon:premium-changed", syncPremium);
    window.addEventListener("storage", syncPremium);
    return () => {
      window.removeEventListener("vireon:premium-changed", syncPremium);
      window.removeEventListener("storage", syncPremium);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    if (navigator.storage?.estimate) {
      navigator.storage.estimate().then((est) => {
        if (!mounted) return;
        const usedMB = ((est.usage || 0) / 1024 / 1024).toFixed(1);
        const totalMB = ((est.quota || 0) / 1024 / 1024).toFixed(0);
        setStorageUsed(`${usedMB} MB / ${totalMB} MB`);
      });
    }
    return () => { mounted = false; };
  }, []);

  const handleCheckUpdate = async () => {
    const ar = lang !== "en";
    setUpdateError(null);
    setUpdateStatus(null);
    setUpdatePhase("checking");
    setCheckingUpdate(true);
    try {
      if (AppUpdateService.isNative()) {
        const manifest = await AppUpdateService.check();
        if (!manifest.available) {
          setUpdateManifest(null);
          setUpdatePhase("uptodate");
          setUpdateStatus(
            manifest.supportedSdk
              ? (ar ? `أنت على أحدث إصدار (${manifest.currentVersionName})` : `You are on the latest build (${manifest.currentVersionName})`)
              : (ar ? "أحدث إصدار يتطلب نسخة أندرويد أحدث" : "The latest build needs a newer Android version")
          );
          return;
        }
        setUpdateManifest(manifest);
        setUpdatePhase("available");
        setUpdateStatus(
          ar
            ? `الإصدار ${manifest.versionName} متاح (${formatBytes(manifest.sizeBytes)})`
            : `Version ${manifest.versionName} is available (${formatBytes(manifest.sizeBytes)})`
        );
        return;
      }

      // Web / PWA: report what the Service Worker actually knows.
      if (!("serviceWorker" in navigator)) {
        setUpdatePhase("uptodate");
        setUpdateStatus(ar ? "لا يوجد تحديث ويب مفعّل في هذا المتصفح" : "No web update layer in this browser");
        return;
      }
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        setUpdatePhase("uptodate");
        setUpdateStatus(ar ? "لا يوجد Service Worker مسجّل" : "No service worker registered");
        return;
      }
      await reg.update();
      if (reg.waiting || reg.installing) {
        setUpdatePhase("web-ready");
        setUpdateStatus(ar ? "نسخة جديدة جاهزة — أعد تحميل الصفحة لتطبيقها" : "A new build is ready — reload to apply it");
      } else {
        setUpdatePhase("uptodate");
        setUpdateStatus(ar ? "أنت على أحدث نسخة ويب" : "You are on the latest web build");
      }
    } catch (err: any) {
      setUpdatePhase("error");
      const message = describeUpdateError(err?.code, lang);
      setUpdateError(message);
      setUpdateStatus(message);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!updateManifest) return;
    const ar = lang !== "en";
    setUpdatePhase("downloading");
    setDownloadRatio(0);
    setUpdateError(null);
    setUpdateStatus(ar ? "جاري تنزيل التحديث والتحقق من البصمة…" : "Downloading and verifying the update…");
    try {
      const result = await AppUpdateService.download(updateManifest, (p) => {
        if (typeof p.ratio === "number") setDownloadRatio(p.ratio);
      });
      setDownloadedPath(result.path);
      setUpdatePhase("ready");
      setUpdateStatus(ar ? "تم التنزيل والتحقق. اضغط تثبيت." : "Downloaded and verified. Tap install.");
    } catch (err: any) {
      setUpdatePhase("error");
      const message = describeUpdateError(err?.code, lang);
      setUpdateError(message);
      setUpdateStatus(message);
    }
  };

  const handleInstallUpdate = async () => {
    if (!downloadedPath) return;
    const ar = lang !== "en";
    setUpdateError(null);
    try {
      const result = await AppUpdateService.install(downloadedPath);
      if (result.needsPermission) {
        await AppUpdateService.openInstallSettings();
        setUpdatePhase("ready");
        setUpdateStatus(
          ar
            ? "اسمح بـ«تثبيت تطبيقات غير معروفة» لهذا التطبيق ثم اضغط تثبيت مرة أخرى"
            : 'Allow "install unknown apps" for VIERON, then tap install again'
        );
        return;
      }
      setUpdatePhase("installing");
      setUpdateStatus(ar ? "أكمل التثبيت من نافذة النظام" : "Finish the install in the system dialog");
    } catch (err: any) {
      setUpdatePhase("error");
      const message = describeUpdateError(err?.code, lang);
      setUpdateError(message);
      setUpdateStatus(message);
    }
  };

  const handleUpdateAction = () => {
    if (updatePhase === "available") return handleDownloadUpdate();
    if (updatePhase === "ready" || updatePhase === "installing") return handleInstallUpdate();
    if (updatePhase === "downloading" || updatePhase === "checking") return;
    return handleCheckUpdate();
  };

  const handleTheme = (th: "dark" | "light" | "auto") => { setTheme(th); localStorage.setItem("vireon:theme", th); applyThemeToDOM(th); };
  const handleLang = (l: "ar" | "en") => { setLangState(l); applyLang(l); };
  const handleNotifications = () => { const next = !notifications; setNotifications(next); localStorage.setItem("vireon:notifications", next ? "1" : "0"); if (next && "Notification" in window) Notification.requestPermission(); };
  const handleClearCache = async () => { try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); localStorage.removeItem("vireon:projects"); localStorage.removeItem("vireon:trash"); setStorageUsed("0 MB"); } catch {} };

  const profile = getLocalProfile();
  const userName = profile.name || t("settings.guest");
  const userAvatar = profile.avatar;

  return (
    <div className="min-h-screen pb-24 px-4 pt-6">
      <h1 className="font-heading text-2xl font-bold text-foreground mb-6">{t("settings.title")}</h1>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <div className="flex items-center gap-3 mb-3">
          {userAvatar ? <img src={userAvatar} alt="" className="w-14 h-14 rounded-full object-cover border-2 border-primary" />
            : <div className="w-14 h-14 rounded-full bg-secondary flex items-center justify-center border-2 border-border"><User className="w-7 h-7 text-muted-foreground" /></div>}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-foreground truncate">{userName}</p>
            <p className="text-[11px] text-muted-foreground truncate">{t("settings.guestNote")}</p>
          </div>
          <Shield className="w-5 h-5 text-primary" />
        </div>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crown className={`w-4 h-4 shrink-0 ${premiumActive ? "text-amber-400" : "text-muted-foreground"}`} />
            <div className="text-start min-w-0">
              <p className="text-sm font-bold text-foreground">
                {lang === "en" ? "Vireon Premium" : "Vireon Premium"}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {premiumActive
                  ? (lang === "en"
                      ? "Active on this device — unlimited tools, no daily limit"
                      : "مفعّل على هذا الجهاز — أدوات غير محدودة بدون حد يومي")
                  : (lang === "en"
                      ? "Free plan: 5 actions per day"
                      : "الخطة المجانية: 5 إجراءات يومياً")}
              </p>
            </div>
          </div>
          {premiumActive ? (
            <span className="shrink-0 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[9px] font-extrabold uppercase border border-emerald-500/30">
              {lang === "en" ? "Active" : "مفعّل"}
            </span>
          ) : (
            <button
              onClick={openPaywall}
              className="shrink-0 px-3 py-1.5 rounded-xl gradient-primary text-primary-foreground text-xs font-bold"
            >
              {lang === "en" ? "Activate" : "تفعيل"}
            </button>
          )}
        </div>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <p className="text-sm font-bold text-foreground mb-1">{t("settings.theme")}</p>
        <p className="text-[10px] text-muted-foreground mb-3">{t("settings.themeNote")}</p>
        <div className="flex gap-2">
          {[{ id: "dark" as const, icon: Moon, label: t("settings.dark") }, { id: "light" as const, icon: Sun, label: t("settings.light") }, { id: "auto" as const, icon: Monitor, label: t("settings.auto") }].map((th) => (
            <button key={th.id} onClick={() => handleTheme(th.id)}
              className={`flex-1 flex flex-col items-center gap-1.5 py-3 rounded-xl transition-all ${theme === th.id ? "bg-primary/15 text-primary border border-primary/30" : "bg-secondary text-muted-foreground border border-transparent"}`}>
              <th.icon className="w-5 h-5" /><span className="text-[10px] font-bold">{th.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <div className="flex items-center gap-2 mb-3"><Globe className="w-4 h-4 text-primary" /><p className="text-sm font-bold text-foreground">{t("settings.language")}</p></div>
        <div className="flex gap-2">
          {[{ id: "ar" as const, label: "العربية" }, { id: "en" as const, label: "English" }].map((l) => (
            <button key={l.id} onClick={() => handleLang(l.id)}
              className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all ${lang === l.id ? "bg-primary/15 text-primary border border-primary/30" : "bg-secondary text-muted-foreground border border-transparent"}`}>{l.label}</button>
          ))}
        </div>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <button onClick={handleNotifications} className="w-full flex items-center justify-between">
          <div className="flex items-center gap-2">{notifications ? <Bell className="w-4 h-4 text-primary" /> : <BellOff className="w-4 h-4 text-muted-foreground" />}<p className="text-sm font-bold text-foreground">{t("settings.notifications")}</p></div>
          <div className={`w-10 h-6 rounded-full transition-all flex items-center px-0.5 ${notifications ? "bg-primary" : "bg-secondary"}`}><div className={`w-5 h-5 rounded-full bg-card shadow transition-transform ${notifications ? "translate-x-4" : "translate-x-0"}`} /></div>
        </button>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <div className="flex items-center justify-between mb-3"><div className="flex items-center gap-2"><HardDrive className="w-4 h-4 text-primary" /><p className="text-sm font-bold text-foreground">{t("settings.storage")}</p></div><span className="text-[10px] text-muted-foreground">{storageUsed}</span></div>
        <button onClick={handleClearCache} className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-destructive/10 text-destructive text-xs font-bold"><Trash2 className="w-3.5 h-3.5" />{t("settings.clearCache")}</button>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <button
          onClick={async () => {
            if (isNative) return;
            const ok = await install();
            if (!ok) {
              window.dispatchEvent(new Event("vireon_open_install_prompt"));
            }
          }}
          className="w-full flex items-center justify-between group"
        >
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-4 h-4 text-primary shrink-0" />
            <div className="text-start">
              <p className="text-sm font-bold text-foreground">
                {isNative
                  ? (lang === "en" ? "Native Android App" : "تطبيق أندرويد الرسمي")
                  : (lang === "en" ? "Install App (PWA)" : "تثبيت التطبيق على الجوال")}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {isNative
                  ? (lang === "en" ? "Running natively with full device access" : "تعمل الآن بالنسخة الأصلية مع وصول كامل للميزات")
                  : installed
                  ? (lang === "en" ? "App installed & ready" : "التطبيق مثبت ومتاح على الشاشة الرئيسية")
                  : (lang === "en" ? "Add to home screen for fast access" : "إضافة للشاشة الرئيسية للتثبيت المباشر")}
              </p>
            </div>
          </div>
          {!isNative && (
            <span className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl gradient-primary text-primary-foreground text-xs font-bold shadow-sm group-active:scale-95 transition-transform shrink-0">
              <Download className="w-3.5 h-3.5" />
              {installed ? (lang === "en" ? "Open" : "عرض") : (lang === "en" ? "Install" : "تثبيت")}
            </span>
          )}
        </button>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Globe className="w-4 h-4 shrink-0 text-primary" />
            <div className="text-start min-w-0">
              <p className="text-sm font-bold text-foreground">{lang === "en" ? "Web App" : "نسخة الويب"}</p>
              <p className="text-[10px] text-muted-foreground">
                {lang === "en" ? "The same studio in any browser" : "نفس الاستوديو من أي متصفح"}
              </p>
            </div>
          </div>
          <span className="shrink-0 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[9px] font-extrabold uppercase border border-primary/20">
            {lang === "en" ? "Online" : "مباشر"}
          </span>
        </div>
        <a
          href={WEB_APP_URL}
          target="_blank"
          rel="noreferrer"
          className="block text-[11px] font-mono text-primary underline underline-offset-2 break-all mb-3"
        >
          {WEB_APP_URL}
        </a>
        <div className="flex gap-2">
          <a
            href={WEB_APP_URL}
            target="_blank"
            rel="noreferrer"
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl gradient-primary text-primary-foreground text-xs font-bold"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {lang === "en" ? "Open" : "فتح"}
          </a>
          <button
            onClick={handleCopyWebLink}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-secondary text-foreground text-xs font-bold"
          >
            {linkCopied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {linkCopied ? (lang === "en" ? "Copied" : "تم النسخ") : (lang === "en" ? "Copy link" : "نسخ الرابط")}
          </button>
          <button
            onClick={handleShareWebLink}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-secondary text-foreground text-xs font-bold"
          >
            <Share2 className="w-3.5 h-3.5" />
            {lang === "en" ? "Share" : "مشاركة"}
          </button>
        </div>
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <RefreshCw className={`w-4 h-4 shrink-0 text-primary ${checkingUpdate || updatePhase === "downloading" ? "animate-spin" : ""}`} />
            <div className="text-start min-w-0">
              <p className="text-sm font-bold text-foreground">
                {lang === "en" ? "App Update" : "تحديث التطبيق"}
              </p>
              <p className={`text-[10px] break-words ${updateError ? "text-destructive" : "text-muted-foreground"}`}>
                {updateStatus ||
                  (AppUpdateService.isNative()
                    ? (lang === "en"
                        ? "Signed build, verified on-device before the system installer runs"
                        : "نسخة موقّعة تُتحقّق بصمتها على الجهاز قبل مثبّت النظام")
                    : (lang === "en"
                        ? "Web updates are delivered by the service worker"
                        : "تحديثات الويب تُسلَّم عبر Service Worker"))}
              </p>
            </div>
          </div>
          <button
            onClick={updatePhase === "web-ready" ? () => window.location.reload() : handleUpdateAction}
            disabled={checkingUpdate || updatePhase === "downloading"}
            className="flex shrink-0 items-center gap-1 px-2.5 py-1.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground text-xs font-bold transition-all disabled:opacity-50"
          >
            {checkingUpdate || updatePhase === "downloading" ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-primary" />
            ) : updatePhase === "uptodate" ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-primary" />
            )}
            <span>
              {updatePhase === "checking"
                ? (lang === "en" ? "Checking…" : "جاري…")
                : updatePhase === "downloading"
                ? `${Math.round(downloadRatio * 100)}%`
                : updatePhase === "available"
                ? (lang === "en"
                    ? `Download${updateManifest?.sizeBytes ? ` (${formatBytes(updateManifest.sizeBytes)})` : ""}`
                    : `تنزيل${updateManifest?.sizeBytes ? ` (${formatBytes(updateManifest.sizeBytes)})` : ""}`)
                : updatePhase === "ready" || updatePhase === "installing"
                ? (lang === "en" ? "Install" : "تثبيت")
                : updatePhase === "web-ready"
                ? (lang === "en" ? "Reload" : "إعادة تحميل")
                : (lang === "en" ? "Check" : "فحص")}
            </span>
          </button>
        </div>
        {updatePhase === "downloading" && (
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-200"
              style={{ width: `${Math.max(2, Math.min(100, Math.round(downloadRatio * 100)))}%` }}
            />
          </div>
        )}
        {updatePhase === "available" && updateManifest && (updateManifest.notesAr || updateManifest.notesEn) && (
          <p className="mt-3 border-t border-border pt-3 text-[10px] leading-relaxed text-muted-foreground">
            {lang === "en" ? updateManifest.notesEn || updateManifest.notesAr : updateManifest.notesAr || updateManifest.notesEn}
          </p>
        )}
      </div>
      <div className="bg-card border border-border rounded-2xl p-4 mb-4">
        <button
          onClick={() => setShowDebug(!showDebug)}
          className="w-full flex items-center gap-3"
        >
          <VireonLogo className="w-8 h-8" />
          <div className="flex-1 text-start">
            <p className="text-sm font-bold text-foreground">Vireon AI Studio</p>
            <p className="text-[10px] text-muted-foreground">{buildInfo.native} (Build {buildInfo.build})</p>
          </div>
          <Info className={`w-4 h-4 transition-colors ${showDebug ? 'text-primary' : 'text-muted-foreground'}`} />
        </button>

        {showDebug && (
          <div className="mt-4 pt-4 border-t border-border space-y-2 animate-in fade-in slide-in-from-top-2 duration-200">
            {isHostedWebBuild() && (
              <div className="p-2 bg-primary/10 border border-primary/30 rounded-lg text-primary text-[10px] font-bold">
                {lang === "en"
                  ? "Hosted web build — the Android APK runs the same studio fully offline from bundled assets."
                  : "نسخة الويب المستضافة — تطبيق أندرويد يشغّل نفس الاستوديو دون إنترنت من ملفات مرفقة."}
              </div>
            )}
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Packaging</span>
              <span className="font-mono text-emerald-400 font-bold">{(buildInfo as any).packaging || "APK_BUNDLED"}</span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Web Build</span>
              <span className="font-mono text-foreground font-bold">{buildInfo.web}</span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Fingerprint</span>
              <span className="font-mono text-foreground font-bold">{((buildInfo as any).fingerprint || "").slice(0, 12)}</span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Runtime</span>
              <span className="font-mono text-primary font-bold">
                {Capacitor.isNativePlatform() ? "ANDROID_BUNDLED" : "WEB_SPA"}
              </span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Origin</span>
              <span className="font-mono text-foreground">{typeof window !== "undefined" ? window.location.origin : "localhost"}</span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">OTA</span>
              <span className="font-mono text-muted-foreground">
                {Capacitor.isNativePlatform()
                  ? `BUNDLE:${(buildInfo as any).ota ? "ON" : "OFF"} · APK:ON`
                  : "WEB_SW"}
              </span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Git SHA</span>
              <span className="font-mono text-foreground">{buildInfo.git}</span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-muted-foreground">Build Time</span>
              <span className="text-foreground">{new Date((buildInfo as any).timestamp || Date.now()).toLocaleString()}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
export default SettingsScreen;
