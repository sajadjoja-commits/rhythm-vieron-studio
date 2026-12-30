import { useState, useEffect, useSyncExternalStore } from "react";
import { User, Globe, Moon, Sun, Monitor, Info, Bell, BellOff, HardDrive, Trash2, Shield, Smartphone, Download, RefreshCw, CheckCircle2 } from "lucide-react";
import { VireonLogo } from "@/components/VireonLogo";
import { t, setLang as applyLang } from "@/lib/i18n";
import { useInstallPrompt } from "@/hooks/useInstallPrompt";
import { getLocalProfile } from "@/lib/localProfile";

interface SettingsScreenProps {}

import { applyThemeToDOM } from "@/lib/theme";
import { Capacitor } from "@/lib/native";
import buildInfo from "@/build_info.json";
import { isHostedWebBuild } from "@/lib/appLinks";
import { AppUpdateService, formatBytes } from "@/services/ota/ApkUpdateService";
import {
  applyWebUpdate,
  checkForAppUpdate,
  describeUpdateStatus,
  downloadAppUpdate,
  getUpdateDeliveryState,
  installDownloadedUpdate,
  isAutoUpdateEnabled,
  setAutoUpdateEnabled,
  subscribeUpdateDelivery,
} from "@/services/ota/updateDelivery";
import {
  getNotificationPermissionState,
  requestNotificationPermission,
  sendTestNotification,
  type NotificationPermissionState,
} from "@/lib/notificationBootstrap";

const SettingsScreen = (_props: SettingsScreenProps) => {
  const { installed, install, isNative } = useInstallPrompt();
  const [theme, setTheme] = useState<"dark" | "light" | "auto">(() => (localStorage.getItem("vireon:theme") as any) || "dark");
  const [lang, setLangState] = useState<"ar" | "en">(() => (localStorage.getItem("vireon:lang") as any) || "ar");
  const [notifications, setNotifications] = useState(() => localStorage.getItem("vireon:notifications") !== "0");
  const [notifPermission, setNotifPermission] = useState<NotificationPermissionState>(() => getNotificationPermissionState());
  const [notifTestMessage, setNotifTestMessage] = useState<string | null>(null);
  const [autoUpdate, setAutoUpdateState] = useState(() => isAutoUpdateEnabled());
  const [storageUsed, setStorageUsed] = useState("...");
  const [showDebug, setShowDebug] = useState(false);
  const updateState = useSyncExternalStore(
    subscribeUpdateDelivery,
    getUpdateDeliveryState,
    getUpdateDeliveryState
  );
  const updatePhase = updateState.phase;
  const updateManifest = updateState.manifest;
  const downloadRatio = updateState.downloadRatio;
  const checkingUpdate = updatePhase === "checking" || updatePhase === "downloading";
  const updateStatus = describeUpdateStatus(updateState, lang);
  const updateError = updatePhase === "error" ? updateStatus : null;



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
    await checkForAppUpdate({ auto: false });
  };

  const handleDownloadUpdate = async () => {
    try {
      await downloadAppUpdate();
    } catch {
      /* the controller records the error state and shows a readable message */
    }
  };

  const handleInstallUpdate = async () => {
    try {
      await installDownloadedUpdate();
    } catch {
      /* the controller records the error state and shows a readable message */
    }
  };

  const handleUpdateAction = () => {
    if (updatePhase === "available") return handleDownloadUpdate();
    if (updatePhase === "ready" || updatePhase === "installing") return handleInstallUpdate();
    if (updatePhase === "downloading" || updatePhase === "checking") return;
    return handleCheckUpdate();
  };

  const handleToggleAutoUpdate = () => {
    const next = !autoUpdate;
    setAutoUpdateState(next);
    setAutoUpdateEnabled(next);
    if (next) void checkForAppUpdate({ auto: true });
  };

  const handleTheme = (th: "dark" | "light" | "auto") => { setTheme(th); localStorage.setItem("vireon:theme", th); applyThemeToDOM(th); };
  const handleLang = (l: "ar" | "en") => { setLangState(l); applyLang(l); };
  useEffect(() => {
    const onPermission = () => setNotifPermission(getNotificationPermissionState());
    window.addEventListener("vireon_notification_permission_changed", onPermission);
    return () => window.removeEventListener("vireon_notification_permission_changed", onPermission);
  }, []);

  const handleNotifications = () => {
    const next = !notifications;
    setNotifications(next);
    setNotifTestMessage(null);
    localStorage.setItem("vireon:notifications", next ? "1" : "0");
    if (next) {
      void requestNotificationPermission("settings").then(() => {
        setNotifPermission(getNotificationPermissionState());
      });
    }
  };

  const handleTestNotification = async () => {
    if (!notifications) {
      setNotifTestMessage(lang === "en" ? "Enable notifications first." : "فعّل الإشعارات أولاً.");
      return;
    }
    setNotifTestMessage(lang === "en" ? "Sending…" : "جاري الإرسال…");
    const result = await sendTestNotification();
    setNotifTestMessage(
      result.shown
        ? (lang === "en" ? "Test notification sent." : "تم إرسال الإشعار التجريبي.")
        : (lang === "en"
            ? "Saved in the app center. Allow system notifications to see it outside the app."
            : "حُفظ في مركز الإشعارات. اسمح بإشعارات النظام ليظهر خارج التطبيق.")
    );
    setNotifPermission(getNotificationPermissionState());
  };

  const permissionLabel = (() => {
    if (!notifications) return lang === "en" ? "Notifications are off" : "الإشعارات متوقفة";
    switch (notifPermission) {
      case "granted":
        return lang === "en" ? "System permission granted" : "إذن إشعارات النظام ممنوح";
      case "denied":
        return lang === "en" ? "System permission denied — open system settings" : "إذن النظام مرفوض — افتح إعدادات النظام";
      case "prompt":
      case "prompted":
        return lang === "en" ? "System permission not granted yet" : "إذن النظام غير ممنوح بعد";
      default:
        return lang === "en" ? "In-app notifications only" : "إشعارات داخل التطبيق فقط";
    }
  })();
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
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
          <span className={`text-[10px] ${notifPermission === "denied" ? "text-amber-500" : "text-muted-foreground"}`}>{permissionLabel}</span>
          <button
            type="button"
            onClick={handleTestNotification}
            data-testid="test-notification-button"
            className="shrink-0 rounded-lg bg-secondary px-2.5 py-1 text-[10px] font-bold text-foreground hover:bg-secondary/80"
          >
            {lang === "en" ? "Test notification" : "إشعار تجريبي"}
          </button>
        </div>
        {notifTestMessage && (
          <p className="mt-1.5 text-[10px] text-muted-foreground" data-testid="test-notification-status">{notifTestMessage}</p>
        )}
        {notifications && (notifPermission === "prompt" || notifPermission === "prompted") && (
          <button
            type="button"
            onClick={() => {
              void requestNotificationPermission("settings").then(() => setNotifPermission(getNotificationPermissionState()));
            }}
            className="mt-2 w-full rounded-lg bg-primary/15 py-1.5 text-[10px] font-bold text-primary border border-primary/30"
          >
            {lang === "en" ? "Allow system notifications" : "السماح بإشعارات النظام"}
          </button>
        )}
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
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <RefreshCw className={`w-4 h-4 shrink-0 text-primary ${checkingUpdate ? "animate-spin" : ""}`} />
            <div className="text-start min-w-0">
              <p className="text-sm font-bold text-foreground">
                {lang === "en" ? "App Update" : "تحديث التطبيق"}
              </p>
              <p className={`text-[10px] break-words ${updateError ? "text-destructive" : "text-muted-foreground"}`}>
                {updateStatus ||
                  (AppUpdateService.isNative()
                    ? (lang === "en"
                        ? "Signed build, verified before installation"
                        : "نسخة موقّعة تُتحقّق من سلامتها قبل التثبيت")
                    : (lang === "en"
                        ? "Web updates are delivered by the service worker"
                        : "تحديثات الويب تُسلَّم عبر Service Worker"))}
              </p>
            </div>
          </div>
          <button
            data-testid="update-action-button"
            onClick={updatePhase === "web-ready" ? applyWebUpdate : handleUpdateAction}
            disabled={checkingUpdate}
            className="flex shrink-0 items-center gap-1 px-2.5 py-1.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground text-xs font-bold transition-all disabled:opacity-50"
          >
            {checkingUpdate ? (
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
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
          <div className="min-w-0 text-start">
            <p className="text-xs font-bold text-foreground">
              {lang === "en" ? "Automatic updates" : "تحديث تلقائي"}
            </p>
            <p className="text-[10px] leading-relaxed text-muted-foreground">
              {lang === "en"
                ? "Checks on launch and in the background, downloads the verified build, and notifies you when it is ready to install."
                : "يفحص عند التشغيل وبالخلفية، ينزّل النسخة ويتحقق منها، ويشعرك عند جاهزيتها للتثبيت."}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoUpdate}
            aria-label={lang === "en" ? "Automatic updates" : "تحديث تلقائي"}
            data-testid="auto-update-toggle"
            onClick={handleToggleAutoUpdate}
            className={`shrink-0 w-10 h-6 rounded-full transition-all flex items-center px-0.5 ${autoUpdate ? "bg-primary" : "bg-secondary"}`}
          >
            <div className={`w-5 h-5 rounded-full bg-card shadow transition-transform ${autoUpdate ? "translate-x-4" : "translate-x-0"}`} />
          </button>
        </div>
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
                  ? "Hosted web build — the Android app includes the same studio in one package."
                  : "نسخة الويب المستضافة — تطبيق أندرويد يتضمن نفس الاستوديو في حزمة واحدة."}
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
