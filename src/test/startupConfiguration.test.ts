import { describe, expect, it } from "vitest";
import { diagnosticText } from "@/lib/diagnosticText";

describe("Published startup", () => {
  it("logging circular engine diagnostics cannot throw", () => {
    const value: Record<string, unknown> = {};
    value.self = value;
    expect(() => diagnosticText(value)).not.toThrow();
    expect(diagnosticText(new Error("Engine failure"))).toBe("Engine failure");
  });
});
