import { useState } from "react";
import { Sparkles } from "lucide-react";
import { getLang } from "@/lib/i18n";
import DraggableLibrarySheet from "./DraggableLibrarySheet";
import MotionLibrary from "./MotionLibrary";

export default function MotionPanel({ currentTime, onClose }: { currentTime: number; onClose: () => void }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const en = getLang() === "en";
  return <DraggableLibrarySheet open onClose={onClose} dir={en ? "ltr" : "rtl"}
    title={en ? "Motion Graphics" : "موشن جرافيك"} icon={<Sparkles className="h-4 w-4" />}>
    <MotionLibrary currentTime={currentTime} selectedId={selectedId} onSelect={setSelectedId} />
  </DraggableLibrarySheet>;
}