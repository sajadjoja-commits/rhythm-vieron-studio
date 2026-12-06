import { describe, expect, it } from "vitest";
import { resolveCloudConfiguration } from "@/lib/cloudConfiguration";
import { diagnosticText } from "@/lib/diagnosticText";

describe("Published startup", () => {
  it("starts with the app's managed Cloud when publishing omits environment variables", () => {
    const config = resolveCloudConfiguration();
    expect(config.url).toBe("https://xxtlishsnbgyaxouzoaa.supabase.co");
    expect(config.publishableKey).toBe("sb_publishable_y_UIjSIh2Y_zYUcQ3KR7qQ_h7Y4wzQA");
  });
  it("never combines half an environment configuration with another project's credentials", () => {
    expect(resolveCloudConfiguration("https://other.example", undefined)).toEqual(resolveCloudConfiguration());
    expect(resolveCloudConfiguration(undefined, "other-public-key")).toEqual(resolveCloudConfiguration());
  });
  it("uses a complete environment configuration when supplied", () => {
    expect(resolveCloudConfiguration("https://configured.example", "public-key")).toEqual({ url: "https://configured.example", publishableKey: "public-key" });
  });
  it("logging circular engine diagnostics cannot throw", () => {
    const value: Record<string, unknown> = {}; value.self = value;
    expect(() => diagnosticText(value)).not.toThrow();
    expect(diagnosticText(new Error("Engine failure"))).toBe("Engine failure");
  });
});