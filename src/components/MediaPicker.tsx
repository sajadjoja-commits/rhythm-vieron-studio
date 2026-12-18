import { useRef, useId, useEffect, ReactNode } from "react";
import { Capacitor } from "@/lib/native";
import { getNativeMediaPlugin } from "@/services/nativeMediaPlugin";
import { useMedia } from "@/context/MediaContext";
import { toast } from "sonner";
import { getLang } from "@/lib/i18n";
import { matchesAccept } from "@/lib/mediaValidation";

const VireonMedia = getNativeMediaPlugin();

const L = (ar: string, en: string) => (getLang() === "en" ? en : ar);

export interface MediaPickerProps {
  accept?: "video" | "image" | "both";
  multiple?: boolean;
  capture?: boolean;
  isNewProject?: boolean;
  autoOpen?: boolean;
  onBeforePick?: () => void;
  onPicked?: () => void;
  className?: string;
  children: ReactNode;
}

export const MediaPicker = ({
  accept = "both",
  multiple = true,
  capture = false,
  isNewProject = false,
  autoOpen = false,
  onBeforePick,
  onPicked,
  className,
  children,
}: MediaPickerProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const pickingRef = useRef(false);
  const { addFiles, createNewProjectWithFiles } = useMedia();
  const inputId = useId();

  useEffect(() => {
    if (!autoOpen) return;
    const timer = setTimeout(() => {
      buttonRef.current?.click();
    }, 60);
    return () => clearTimeout(timer);
  }, [autoOpen]);

  const acceptAttr =
    accept === "video" ? "video/*" : accept === "image" ? "image/*" : "image/*,video/*";

  const handleFiles = async (files: FileList | File[]) => {
    const valid = Array.from(files).filter((f) => matchesAccept(f, accept));
    if (valid.length === 0) {
      toast.error(L("الرجاء اختيار ملفات فيديو أو صور صالحة", "Please select valid video or image files"));
      return;
    }
    try {
      let items;
      if (isNewProject) {
        items = await createNewProjectWithFiles(valid);
      } else {
        items = await addFiles(valid);
      }
      if (items && items.length > 0) {
        onPicked?.();
      }
    } catch (err) {
      console.error("[MediaPicker] Error handling media files:", err);
      toast.error(L("تعذر إضافة الملفات المختارة، حاول مرة أخرى", "Could not add the selected files. Please try again."));
    }
  };

  const openHiddenInput = () => {
    if (!inputRef.current) return;
    inputRef.current.value = "";
    inputRef.current.click();
  };

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pickingRef.current) return;

    try {
      onBeforePick?.();
    } catch (err) {
      console.warn("onBeforePick error:", err);
    }

    if (!Capacitor.isNativePlatform()) {
      openHiddenInput();
      return;
    }

    pickingRef.current = true;
    try {
      let method = "pickImage";
      if (accept === "video") method = "pickVideo";
      else if (accept === "both") method = "pickMedia";

      let result: any = null;
      try {
        result = await VireonMedia[method]({ multiple });
      } catch (err) {
        console.warn("[MediaPicker] Native call failed:", err);
        toast.error(L("تعذر فتح منتقي الوسائط، جرب مرة أخرى", "Could not open the media picker. Please try again."));
        openHiddenInput();
        return;
      }

      if (!result) {
        toast.error(L("تعذر فتح منتقي الوسائط، جرب مرة أخرى", "Could not open the media picker. Please try again."));
        openHiddenInput();
        return;
      }

      if (result.success === false) {
        const msg = String(result.message || "");
        if (msg === "CANCELLED" || msg === "CANCELED" || msg.toUpperCase().includes("CANCEL")) {
          return;
        }
        toast.error(
          msg
            ? L(`تعذر اختيار الملفات: ${msg}`, `Could not pick files: ${msg}`)
            : L("تعذر اختيار الملفات، جرب مرة أخرى", "Could not pick files. Please try again.")
        );
        return;
      }

      const resultFiles: any[] = Array.isArray(result.files) ? result.files : [];
      if (resultFiles.length === 0) {
        toast.error(L("لم يتم اختيار أي ملفات", "No files were selected"));
        return;
      }

      const pickedFiles: File[] = [];
      for (const fileInfo of resultFiles) {
        try {
          if (import.meta.env.DEV) {
            console.debug("[MEDIA INPUT]: NATIVE_URI", {
              path: fileInfo.path,
              webPath: fileInfo.webPath,
              name: fileInfo.name,
              size: fileInfo.size,
            });
          }

          // Zero-RAM handle: avoid loading huge video binary into JS heap
          const emptyBlob = new Blob([], { type: fileInfo.mimeType || "" });
          const fileObj = new File([emptyBlob], fileInfo.name || "media", {
            type: fileInfo.mimeType || "",
          });
          Object.defineProperty(fileObj, "size", { value: fileInfo.size || 0, writable: false });
          Object.defineProperty(fileObj, "nativePath", { value: fileInfo.path, writable: false });
          Object.defineProperty(fileObj, "nativeUri", { value: fileInfo.webPath, writable: false });
          pickedFiles.push(fileObj);
        } catch (err) {
          console.warn("[MediaPicker] File handle creation error:", err);
        }
      }

      const validFiles = pickedFiles.filter((f) => matchesAccept(f, accept));
      if (validFiles.length === 0) {
        toast.error(
          L(
            "الملفات المختارة غير مدعومة. اختر صوراً أو فيديوهات فقط",
            "The selected files are not supported. Choose photos or videos only"
          )
        );
        return;
      }
      if (validFiles.length < pickedFiles.length) {
        toast.error(L("تم تجاهل الملفات غير المدعومة", "Unsupported files were ignored"));
      }

      await handleFiles(validFiles);
    } finally {
      pickingRef.current = false;
    }
  };

  const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await handleFiles(files);
    }
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  return (
    <>
      <button
        type="button"
        id={`media-picker-btn-${inputId}`}
        ref={buttonRef}
        data-accept={accept}
        className={className}
        onClick={handleClick}
      >
        {children}
      </button>
      <input
        ref={inputRef}
        id={`media-picker-input-${inputId}`}
        type="file"
        accept={acceptAttr}
        multiple={multiple}
        {...(capture ? { capture: "environment" as any } : {})}
        onChange={handleChange}
        style={{
          position: "fixed",
          top: "-9999px",
          left: "-9999px",
          width: "1px",
          height: "1px",
          opacity: 0,
          pointerEvents: "none",
          zIndex: -100,
        }}
        tabIndex={-1}
        aria-hidden="true"
      />
    </>
  );
};

// Expose globally for Android WebView / Capacitor runtime compatibility
if (typeof window !== "undefined") {
  (window as any).MediaPicker = MediaPicker;
}

export default MediaPicker;
