import { describe, it, expect, beforeEach } from "vitest";
import {
  _resetProjectCleanupsForTests,
  lastProjectReleaseCount,
  projectCleanupCount,
  registerProjectCleanup,
  releaseProjectResources,
} from "../resourceRegistry";

describe("project resource registry", () => {
  beforeEach(() => {
    _resetProjectCleanupsForTests();
  });

  it("runs every registered cleanup once per release", () => {
    let a = 0;
    let b = 0;
    registerProjectCleanup(() => { a++; });
    registerProjectCleanup(() => { b++; });

    expect(projectCleanupCount()).toBe(2);
    expect(releaseProjectResources()).toBe(2);
    expect(a).toBe(1);
    expect(b).toBe(1);
    expect(lastProjectReleaseCount()).toBe(2);
  });

  it("supports unregistering and swallows a failing cleanup", () => {
    let ran = 0;
    const unregister = registerProjectCleanup(() => { ran++; });
    registerProjectCleanup(() => { throw new Error("boom"); });
    registerProjectCleanup(() => { ran++; });

    unregister();
    expect(projectCleanupCount()).toBe(2);
    // One cleanup throws but the other still runs.
    expect(releaseProjectResources()).toBe(1);
    expect(ran).toBe(1);
  });
});
