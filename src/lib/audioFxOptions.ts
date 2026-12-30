import type { AudioFxType } from "@/context/MediaContext";

export interface AudioFxOption {
  id: AudioFxType;
  label: string;
  labelEn: string;
  icon: string;
  descAr: string;
  descEn: string;
  /** Grouping used by the unified audio effect library UI. */
  group: "voice" | "space" | "tone" | "creative";
}

/**
 * Single source of truth for the shared audio-effect library.
 * The same effects apply to the original video audio and to any selected
 * timeline audio track (music, voice recording, SFX or extracted audio).
 */
export const AUDIO_FX_OPTIONS: AudioFxOption[] = [
  { id: "none", label: "طبيعي", labelEn: "Normal", icon: "🎙️", descAr: "الصوت الأصلي بدون تغيير", descEn: "Original voice", group: "voice" },
  { id: "robot", label: "روبوت آلي", labelEn: "Robot", icon: "🤖", descAr: "صوت معدني مستقبلِي", descEn: "Futuristic robot", group: "creative" },
  { id: "chipmunk", label: "سنجاب حاد", labelEn: "Chipmunk", icon: "🐿️", descAr: "صوت كرتوني نبرة عالية", descEn: "High-pitched cartoon", group: "creative" },
  { id: "deep", label: "وحش عميق", labelEn: "Monster Deep", icon: "👹", descAr: "صوت ضخم وعميق جداً", descEn: "Heavy monster bass", group: "voice" },
  { id: "female", label: "أنثوي ناعم", labelEn: "Female Tone", icon: "👩", descAr: "نبرة ناعمة مرتفعة", descEn: "High-register soft tone", group: "voice" },
  { id: "male", label: "رجالي فخم", labelEn: "Male Tone", icon: "👨", descAr: "تضخيم النبرة والجهارة", descEn: "Warm male-register", group: "voice" },
  { id: "megaphone", label: "مكبر صوت", labelEn: "Megaphone", icon: "📢", descAr: "تأثير الميكروفون الميداني", descEn: "Loudspeaker horn", group: "creative" },
  { id: "alien", label: "فضائي غريب", labelEn: "Alien", icon: "👽", descAr: "ذبذبات فضائية غريبة", descEn: "Cosmic modulated", group: "creative" },
  { id: "underwater", label: "تحت الماء", labelEn: "Underwater", icon: "🌊", descAr: "صوت مكتوم مغمور", descEn: "Submerged audio", group: "creative" },
  { id: "echo", label: "صدى صوت", labelEn: "Echo Delay", icon: "🔊", descAr: "ترديد وتكرار بالصوت", descEn: "Rhythmic echo delay", group: "space" },
  { id: "studio", label: "استديو نقاء", labelEn: "Studio Clarity", icon: "🎛️", descAr: "معالجة هادئة ونقاء", descEn: "Acoustic room clarity", group: "space" },
  { id: "reverb", label: "قاعة صدى", labelEn: "Concert Hall", icon: "🏛️", descAr: "صوت قاعة واسعة", descEn: "Large hall echo", group: "space" },
  { id: "telephone", label: "هاتف قديم", labelEn: "Telephone", icon: "📞", descAr: "تصفية صوت المكالمات", descEn: "Vintage phone call", group: "creative" },
  { id: "lowpass", label: "صوت مكتوم", labelEn: "Low Pass", icon: "🎚️", descAr: "إزالة الترددات الحادة", descEn: "Soft muffled tone", group: "tone" },
  { id: "bass-boost", label: "تعزيز البيز", labelEn: "Bass Boost", icon: "🔉", descAr: "موسيقى أعمق وأقوى", descEn: "Deeper punchy lows", group: "tone" },
  { id: "treble", label: "وضوح حاد", labelEn: "Treble Clarity", icon: "🔔", descAr: "إبراز التفاصيل العالية", descEn: "Bright crisp highs", group: "tone" },
  { id: "distortion", label: "تشويش قوي", labelEn: "Distortion", icon: "⚡", descAr: "طابع روك ومكبرات", descEn: "Gritty rock drive", group: "creative" },
  { id: "chorus", label: "كورال واسع", labelEn: "Chorus", icon: "🎶", descAr: "تعدد أصوات جميل", descEn: "Lush widened voices", group: "space" },
  { id: "flanger", label: "فلانجر دوّار", labelEn: "Flanger", icon: "🌀", descAr: "تأثير دوّار متحرك", descEn: "Sweeping jet swirl", group: "creative" },
  { id: "lofi", label: "لو فاي دافئ", labelEn: "Lo-Fi", icon: "📻", descAr: "صوت راديو قديم دافئ", descEn: "Warm retro radio", group: "tone" },
  { id: "podcast", label: "بودكاست نقي", labelEn: "Podcast", icon: "🎙️", descAr: "تنظيف وتوازن الصوت", descEn: "Clean balanced speech", group: "voice" },
  { id: "stadium", label: "ملعب كبير", labelEn: "Stadium", icon: "🏟️", descAr: "صدى ملعب واسع", descEn: "Big arena ambience", group: "space" },
  { id: "warm", label: "دفء أنالوج", labelEn: "Warm Analog", icon: "🌅", descAr: "نعومة دافئة للأغاني", descEn: "Soft warm tape tone", group: "tone" },
  { id: "vocal-boost", label: "إبراز الغناء", labelEn: "Vocal Boost", icon: "🎤", descAr: "إبراز الصوت فوق الموسيقى", descEn: "Lift vocals forward", group: "voice" },
];

export const AUDIO_FX_GROUPS: { id: AudioFxOption["group"]; labelAr: string; labelEn: string }[] = [
  { id: "voice", labelAr: "الصوت", labelEn: "Voice" },
  { id: "tone", labelAr: "النغمة", labelEn: "Tone" },
  { id: "space", labelAr: "المساحة", labelEn: "Space" },
  { id: "creative", labelAr: "إبداعي", labelEn: "Creative" },
];

export function findAudioFxOption(id: string | undefined): AudioFxOption | undefined {
  return AUDIO_FX_OPTIONS.find((fx) => fx.id === id);
}
