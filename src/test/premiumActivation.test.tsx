import React, { useState } from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import PaymentPaywall from "@/components/PaymentPaywall";
import { AdGateProvider, useAdGate } from "@/context/AdGateContext";
import {
  DAILY_FREE_LIMIT,
  isPremium,
  remainingFree,
  setPremium,
} from "@/lib/adManager";
import { getPaymentSubmissions } from "@/lib/paymentConfig";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function exhaustFreeActions() {
  localStorage.setItem("vireon:usage:day", todayKey());
  localStorage.setItem("vireon:usage:count", String(DAILY_FREE_LIMIT));
}

describe("Local Premium activation", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "ar");
    vi.clearAllMocks();
  });

  it("persists the Premium flag and notifies listeners", () => {
    const events: boolean[] = [];
    const listener = (e: Event) => events.push(Boolean((e as CustomEvent).detail?.premium));
    window.addEventListener("vireon:premium-changed", listener);

    expect(isPremium()).toBe(false);
    setPremium(true);
    expect(isPremium()).toBe(true);
    expect(remainingFree("export-hd")).toBe(Infinity);
    expect(events).toEqual([true]);

    setPremium(false);
    expect(isPremium()).toBe(false);
    expect(remainingFree("export-hd")).toBeLessThanOrEqual(DAILY_FREE_LIMIT);
    expect(events).toEqual([true, false]);

    window.removeEventListener("vireon:premium-changed", listener);
  });

  it("activates Premium immediately when a payment reference is submitted", () => {
    const onClose = vi.fn();
    render(<PaymentPaywall onClose={onClose} />);

    const input = screen.getByPlaceholderText("مثال: TX123456789");
    fireEvent.change(input, { target: { value: "TX-ACTIVATE-1" } });
    fireEvent.click(screen.getByRole("button", { name: /إرسال/ }));

    expect(isPremium()).toBe(true);
    const submissions = getPaymentSubmissions();
    expect(submissions).toHaveLength(1);
    expect(submissions[0].reference).toBe("TX-ACTIVATE-1");
    expect(screen.getByText(/تم تفعيل Premium على هذا الجهاز/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "حسناً" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("rejects an empty reference without unlocking Premium", () => {
    render(<PaymentPaywall onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /إرسال/ }));
    expect(isPremium()).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });

  it("resolves a gated request as allowed after activating Premium in the paywall", async () => {
    exhaustFreeActions();

    function Harness() {
      const { requestAccess } = useAdGate();
      const [result, setResult] = useState("idle");
      return (
        <div>
          <button
            onClick={async () => {
              const ok = await requestAccess("export-hd");
              setResult(ok ? "allowed" : "denied");
            }}
          >
            gated-action
          </button>
          <span data-testid="result">{result}</span>
        </div>
      );
    }

    render(
      <AdGateProvider>
        <Harness />
      </AdGateProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "gated-action" }));
    expect(screen.getByText("ترقية إلى Premium")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("مثال: TX123456789"), {
      target: { value: "TX-GATED-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /إرسال/ }));
    expect(isPremium()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "حسناً" }));

    await waitFor(() => {
      expect(screen.getByTestId("result")).toHaveTextContent("allowed");
    });
  });

  it("resolves a gated request as denied when the paywall is closed without activating", async () => {
    exhaustFreeActions();

    function Harness() {
      const { requestAccess } = useAdGate();
      const [result, setResult] = useState("idle");
      return (
        <div>
          <button
            onClick={async () => {
              const ok = await requestAccess("export-hd");
              setResult(ok ? "allowed" : "denied");
            }}
          >
            gated-action
          </button>
          <span data-testid="result">{result}</span>
        </div>
      );
    }

    const { container } = render(
      <AdGateProvider>
        <Harness />
      </AdGateProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "gated-action" }));
    expect(screen.getByText("ترقية إلى Premium")).toBeInTheDocument();

    const paywall = container.querySelector(".fixed.inset-0") as HTMLElement;
    const closeButton = paywall.querySelector("button") as HTMLButtonElement;
    fireEvent.click(closeButton);

    await waitFor(() => {
      expect(screen.getByTestId("result")).toHaveTextContent("denied");
    });
    expect(isPremium()).toBe(false);
  });
});
