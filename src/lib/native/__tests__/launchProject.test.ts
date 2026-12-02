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
    });
  });

  it("parses a new-project launch", () => {
    expect(readLaunchRequest("?newProject=1&open=editor")).toEqual({
      projectId: undefined,
      newProject: true,
      openEditor: true,
    });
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
  });
});
