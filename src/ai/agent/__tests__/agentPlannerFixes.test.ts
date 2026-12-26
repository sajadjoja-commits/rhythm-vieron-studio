import { describe, it, expect } from "vitest";
import { DefaultAgentPlanner } from "../AgentPlanner";
import { PREBUILT_WORKFLOWS } from "../PrebuiltWorkflows";
import { AICapabilityRegistry } from "../../runtime/AICapabilityRegistry";
import { AIPluginRegistry } from "../../plugins";

async function plan(request: any) {
  // Ensure default plugins/capabilities are registered before planning.
  const pluginRegistry = AIPluginRegistry.getInstance();
  const capabilityRegistry = AICapabilityRegistry.getInstance();
  return new DefaultAgentPlanner().generatePlan(request, capabilityRegistry, pluginRegistry);
}

describe("AgentPlanner audit fixes", () => {
  it("registers a real background-removal + upscale workflow", async () => {
    expect(PREBUILT_WORKFLOWS["bg-remove-upscale"]).toBeTruthy();
    expect(PREBUILT_WORKFLOWS["auto-captioning"]).toBeUndefined();

    const result = await plan({
      userPrompt: "remove background and upscale this photo",
      mediaType: "image",
    });
    expect(result.intentName).toBe("bg-remove-upscale");
    expect(result.steps.map((s) => s.actionName)).toEqual(["remove-background", "upscale"]);
    expect(result.steps[1].payloadTemplate).toEqual({ upscaleFactor: 2 });
  });

  it("picks an image action that matches the user's request instead of always upscaling", async () => {
    const enhance = await plan({ userPrompt: "enhance brightness", mediaType: "image" });
    const enhanceStep = enhance.steps.find((s) => s.taskType === "enhance-media");
    expect(enhanceStep?.pluginId).toBe("plugin-image-enhancement");
    expect(enhanceStep?.actionName).toBe("composite-enhance");

    const upscale = await plan({ userPrompt: "upscale to 4k", mediaType: "image" });
    const upscaleStep = upscale.steps.find((s) => s.taskType === "enhance-media");
    expect(upscaleStep?.actionName).toBe("upscale");
    expect(upscaleStep?.payloadTemplate).toEqual({ upscaleFactor: 4 });

    const face = await plan({ userPrompt: "fix face in portrait", mediaType: "image" });
    const faceStep = face.steps.find((s) => s.taskType === "enhance-media");
    expect(faceStep?.actionName).toBe("face-enhance");
  });

  it("routes dynamic video plans to real video actions and never video-upscale", async () => {
    const result = await plan({ userPrompt: "enhance colors and denoise", mediaType: "video" });
    expect(result.steps.length).toBeGreaterThanOrEqual(2);
    for (const step of result.steps) {
      expect(step.pluginId).toBe("plugin-video-enhancement");
      expect(step.actionName).not.toBe("video-upscale");
    }
    const denoise = result.steps.find((s) => s.taskType === "noise-reduction");
    expect(denoise?.actionName).toBe("video-denoise");
    const enhanceStep = result.steps.find((s) => s.taskType === "enhance-media");
    expect(enhanceStep?.actionName).toBe("composite-video-enhance");
    expect(enhanceStep?.payloadTemplate).toEqual({ autoColor: true });
  });

  it("routes dynamic audio plans to the audio plugin's real actions", async () => {
    const result = await plan({ userPrompt: "denoise and isolate vocals", mediaType: "audio" });
    expect(result.steps.length).toBeGreaterThanOrEqual(2);
    for (const step of result.steps) {
      expect(step.pluginId).toBe("plugin-audio-enhancement");
      expect(["denoise", "separate", "audio-enhance-composite"]).toContain(step.actionName);
      expect(step.actionName).not.toBe("upscale");
    }
    expect(result.steps.some((s) => s.actionName === "denoise")).toBe(true);
    expect(result.steps.some((s) => s.actionName === "separate")).toBe(true);
  });

  it("does not fabricate a captioning/translation plan for caption prompts", async () => {
    const result = await plan({ userPrompt: "auto caption this audio", mediaType: "audio" });
    expect(result.intentName).toBe("custom-workflow");
    expect(result.steps.some((s) => s.actionName === "transcribe")).toBe(false);
    expect(result.steps.some((s) => s.actionName === "translate-captions")).toBe(false);
    expect(result.steps.every((s) => s.pluginId === "plugin-audio-enhancement")).toBe(true);
  });
});
