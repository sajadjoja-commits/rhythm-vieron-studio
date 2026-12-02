import { afterEach, describe, expect, it } from "vitest";
import {
  clearLaunchParams,
  isValidProjectId,
  readLaunchRequest,
} from "@/lib/native/launchProject";

const originalUrl = window.location.href;

afterEach(() => {
  window.history.replaceState({}, "", originalUrl);
});

describe("native launch request", () => {
  it("parses a saved project launch", () => {
    expect(readLaunchRequest("?projectId=1700000000000-abc123&open=editor")).toEqual({
      projectId: "1700000000000-abc123",
      newProject: false,
      openEditor: true,
      aspect: undefined,
      resolution: undefined,
      fps: undefined,
      source: undefined,
      panel: undefined,
      export: false,
      exportQuality: undefined,
      exportFps: undefined,
      projectName: undefined,
    });
  });

  it("parses a new-project launch", () => {
    expect(readLaunchRequest("?newProject=1&open=editor")).toEqual({
      projectId: undefined,
      newProject: true,
      openEditor: true,
      aspect: undefined,
      resolution: undefined,
      fps: undefined,
      source: undefined,
      panel: undefined,
      export: false,
      exportQuality: undefined,
      exportFps: undefined,
      projectName: undefined,
    });
  });

  it("parses validated creation defaults", () => {
    expect(
      readLaunchRequest("?newProject=1&open=editor&aspect=16_9&resolution=1080&fps=60&source=media&projectName=My%20Film")
    ).toEqual({
      projectId: undefined,
      newProject: true,
      openEditor: true,
      aspect: "16_9",
      resolution: 1080,
      fps: 60,
      source: "media",
      panel: undefined,
      export: false,
      exportQuality: undefined,
      exportFps: undefined,
      projectName: "My Film",
    });
  });

  it("ignores unknown creation defaults", () => {
    expect(readLaunchRequest("?newProject=1&aspect=weird&resolution=9999&fps=12&source=cloud")).toEqual(
      expect.objectContaining({ aspect: undefined, resolution: undefined, fps: undefined, source: undefined })
    );
  });

  it("parses export deep links", () => {
    expect(
      readLaunchRequest("?newProject=1&open=editor&panel=filter&export=1&exportQuality=1440&exportFps=24")
    ).toEqual(
      expect.objectContaining({ panel: "filter", export: true, exportQuality: 1440, exportFps: 24 })
    );
  });

  it("ignores unsafe panel ids", () => {
    expect(readLaunchRequest("?newProject=1&open=editor&panel=hacked").panel).toBeUndefined();
  });

  it("ignores unsafe project ids", () => {
    expect(readLaunchRequest("?projectId=../../etc/passwd").projectId).toBeUndefined();
    expect(readLaunchRequest("?projectId=" + "a".repeat(129)).projectId).toBeUndefined();
    expect(readLaunchRequest("?projectId=has%20spaces").projectId).toBeUndefined();
  });

  it("validates ids with the same rules as the Kotlin launcher", () => {
    expect(isValidProjectId("1700000000000-abc_1.2:3")).toBe(true);
    expect(isValidProjectId(" 1700000000000-abc123 ")).toBe(true);
    expect(isValidProjectId("")).toBe(false);
    expect(isValidProjectId(null)).toBe(false);
    expect(isValidProjectId("a/b")).toBe(false);
  });

  it("removes only launcher parameters", () => {
    window.history.replaceState({}, "", "/?tab=templates&projectId=abc&newProject=1&open=editor&x=1");
    clearLaunchParams();

    const params = new URLSearchParams(window.location.search);
    expect(params.get("tab")).toBe("templates");
    expect(params.get("x")).toBe("1");
    expect(params.has("projectId")).toBe(false);
    expect(params.has("newProject")).toBe(false);
    expect(params.has("open")).toBe(false);
    expect(params.has("aspect")).toBe(false);
    expect(params.has("resolution")).toBe(false);
    expect(params.has("panel")).toBe(false);
    expect(params.has("export")).toBe(false);
  });
});

describe("native editor commands", () => {
  it("queues commands until the editor registers a handler", async () => {
    const { dispatchEditorCommand, registerEditorCommandHandler } = await import("@/lib/native/editorCommands");
    const calls: string[] = [];
    const unregister = registerEditorCommandHandler((command) => {
      calls.push(command);
      return true;
    });
    expect(dispatchEditorCommand("undo")).toBe(true);
    expect(calls).toEqual(["undo"]);
    unregister();
    expect(dispatchEditorCommand("redo")).toBe(false);
    expect(dispatchEditorCommand("panel:filter")).toBe(false);
  });
});
