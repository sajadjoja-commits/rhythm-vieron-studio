import { createContext, useCallback, useContext, ReactNode } from "react";
import { AdFeature } from "@/lib/adManager";

interface AdGateValue {
  /** All studio tools are free. Kept for API compatibility with tool call sites. */
  requestAccess: (feature: AdFeature, freeLimit?: number) => Promise<boolean>;
  openPaywall: () => void;
}

const AdGateContext = createContext<AdGateValue | null>(null);

export const AdGateProvider = ({ children }: { children: ReactNode }) => {
  const requestAccess = useCallback(async (_feature: AdFeature, _freeLimit?: number) => true, []);
  const openPaywall = useCallback(() => {}, []);

  return (
    <AdGateContext.Provider value={{ requestAccess, openPaywall }}>
      {children}
    </AdGateContext.Provider>
  );
};

export const useAdGate = (): AdGateValue => {
  const ctx = useContext(AdGateContext);
  if (!ctx) throw new Error("useAdGate must be used within AdGateProvider");
  return ctx;
};
