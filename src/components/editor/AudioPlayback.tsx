import { useEffect, useRef } from "react";
import { AudioTrackItem } from "@/context/MediaContext";
import { attachFxChain } from "@/lib/audioFx";
import { getAudioContext } from "@/lib/audioAnalysis";
import {
  computePlacedTrackGain,
  MICRO_FADE_SEC,
  type TimeInterval,
} from "@/lib/audio/mixPlan";
import {
  getPreviewAutoGain,
  usePreviewAudioInfos,
} from "@/lib/audio/previewAudioAnalysis";

interface Props {
  tracks: AudioTrackItem[];
  currentTime: number;
  isPlaying: boolean;
  /** Timeline speech ranges (video voices + voice tracks) used for music ducking. */
  speechIntervals?: TimeInterval[];
}

const SPEECH_TRACK_KINDS = new Set(["voice", "video-audio"]);

/**
 * Hidden <audio> elements that play each timeline audio track in sync with
 * the video preview, with per-track FX, shared auto-level, speech-only
 * ducking and fade/micro-fade envelopes matching the export mix.
 */
const AudioPlayback = ({ tracks, currentTime, isPlaying, speechIntervals = [] }: Props) => {
  const audioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const chainRef = useRef<Map<string, ReturnType<typeof attachFxChain>>>(new Map());
  const infos = usePreviewAudioInfos(tracks.map((t) => t.url));

  // Only rebuild FX chains when the track's routing-relevant state changes.
  // Volume/fade updates mutate the tracks array on every slider tick, but they
  // must not tear down and recreate the WebAudio graph (oscillators, delays).
  const fxSignature = tracks
    .map((t) => `${t.id}:${t.fx ?? "none"}:${t.muted ? 1 : 0}`)
    .join("|");

  // Hook up FX chain whenever fx changes; gain is driven by the shared mix plan.
  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const liveIds = new Set(tracks.map((t) => t.id));
    for (const [id, chain] of Array.from(chainRef.current.entries())) {
      if (!liveIds.has(id)) {
        try {
          chain.cleanup();
        } catch {}
        chainRef.current.delete(id);
      }
    }
    tracks.forEach((t) => {
      const el = audioRefs.current.get(t.id);
      if (!el) return;
      const prev = chainRef.current.get(t.id);
      if (prev) {
        try { prev.cleanup(); } catch {}
      }
      try {
        const chain = attachFxChain(ctx, el, t.fx, 1, t.muted);
        chainRef.current.set(t.id, chain);
      } catch {
        chainRef.current.delete(t.id);
      }
    });
  }, [fxSignature]);

  useEffect(() => {
    return () => {
      chainRef.current.forEach((chain) => {
        try {
          chain.cleanup();
        } catch {}
      });
      chainRef.current.clear();
    };
  }, []);

  const wasPlayingRef = useRef(false);

  // Sync play/pause + currentTime + shared preview gain envelope.
  useEffect(() => {
    const justStarted = isPlaying && !wasPlayingRef.current;
    wasPlayingRef.current = isPlaying;

    tracks.forEach((t) => {
      const el = audioRefs.current.get(t.id);
      if (!el) return;
      const localStart = currentTime - t.start;
      const sourceTime = (t.offset ?? 0) + localStart;
      const active = localStart >= 0 && localStart < t.duration;

      const info = infos[t.url];
      const autoGain = getPreviewAutoGain(info, -20, -7.5);
      const gain = computePlacedTrackGain({
        trackStart: t.start,
        trackEnd: t.start + t.duration,
        volume: t.volume ?? 1,
        muted: t.muted,
        autoGain,
        fadeInSec: t.fadeIn ?? 0,
        fadeOutSec: t.fadeOut ?? 0,
        microFadeSec: MICRO_FADE_SEC,
        isSpeechSource: SPEECH_TRACK_KINDS.has(t.kind),
        speechIntervals,
        time: currentTime,
      });

      const chain = chainRef.current.get(t.id);
      if (chain) {
        // WebAudio gain supports boosts above unity (+12 dB cap) without clipping.
        try {
          el.volume = 1;
          chain.gain.gain.value = Math.max(0, gain);
        } catch {
          el.volume = Math.max(0, Math.min(1, gain));
        }
      } else {
        el.volume = Math.max(0, Math.min(1, gain));
      }

      if (!active) {
        if (!el.paused) el.pause();
        return;
      }

      if (isPlaying) {
        if (el.paused || justStarted) {
          try { el.currentTime = sourceTime; } catch {}
          el.playbackRate = 1.0;
          el.play().catch(() => {});
        } else {
          // Continuous playback: do NOT seek on minor jitter (< 0.45s) to avoid audio stutter
          const drift = Math.abs(el.currentTime - sourceTime);
          if (drift > 0.45) {
            try { el.currentTime = sourceTime; } catch {}
            el.playbackRate = 1.0;
          } else if (drift > 0.08) {
            // Soft-nudge playback rate by 3% to gently lock back onto timeline clock
            el.playbackRate = el.currentTime < sourceTime ? 1.03 : 0.97;
          } else {
            el.playbackRate = 1.0;
          }
        }
      } else {
        if (!el.paused) el.pause();
        el.playbackRate = 1.0;
        if (Math.abs(el.currentTime - sourceTime) > 0.05) {
          try { el.currentTime = sourceTime; } catch {}
        }
      }
    });
    if (!isPlaying) {
      tracks.forEach((t) => {
        const el = audioRefs.current.get(t.id);
        if (el && !el.paused) el.pause();
      });
    }
  }, [currentTime, isPlaying, tracks, infos, speechIntervals]);

  return (
    <div className="hidden">
      {tracks.map((t) => (
        <audio
          key={t.id}
          ref={(el) => {
            if (el) audioRefs.current.set(t.id, el);
            else audioRefs.current.delete(t.id);
          }}
          src={t.url}
          preload="auto"
          crossOrigin="anonymous"
        />
      ))}
    </div>
  );
};

export default AudioPlayback;
