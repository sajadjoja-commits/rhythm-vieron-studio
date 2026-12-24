import React, { useState } from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AdGateProvider, useAdGate } from "@/context/AdGateContext";
import SettingsScreen from "@/components/SettingsScreen";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));

describe("Free studio access gate", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "ar");
    vi.clearAllMocks();
  });

  it("always allows every feature without a paywall or daily limit", async () => {
    localStorage.setItem("vireon:premium", "false");
    localStorage.setItem("vireon:usage:day", "2026-1-1");
    localStorage.setItem("vireon:usage:count", "999");

    function Harness() {
      const { requestAccess, openPaywall } = useAdGate();
      const [results, setResults] = useState<boolean[]>([]);
      return (
        <div>
          <button
            onClick={async () => {
              const values: boolean[] = [];
              values.push(await requestAccess("export-hd"));
              values.push(await requestAccess("smart-cut", 5));
              values.push(await requestAccess("caption", 1));
              openPaywall();
              setResults(values);
            }}
          >
            gated-action
          </button>
          <span data-testid="result">{results.map(String).join(",")}</span>
        </div>
      );
    }

    render(
      <AdGateProvider>
        <Harness />
      </AdGateProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "gated-action" }));

    await waitFor(() => {
      expect(screen.getByTestId("result")).toHaveTextContent("true,true,true");
    });
    expect(document.querySelector(".fixed.inset-0")).toBeNull();
  });

  it("shows no payment, Premium activation or web-link section in Settings", async () => {
    const { container } = render(<SettingsScreen />);
    const text = container.textContent || "";
    expect(text).not.toMatch(/Premium/i);
    expect(text).not.toMatch(/ترقية/);
    expect(text).not.toMatch(/rhythm-vieron-studio\.lovable\.app/i);
    expect(text).not.toMatch(/Web App/i);
    expect(container.querySelector("input[placeholder*='TX']")).toBeNull();
  });
});
