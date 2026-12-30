import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import { MediaProvider } from "./context/MediaContext";
import { AdGateProvider } from "./context/AdGateContext";
import InstallPrompt from "./components/InstallPrompt";
import NativeChrome from "./components/NativeChrome";
import ErrorBoundary from "./components/ErrorBoundary";
import { initUpdateDelivery } from "@/services/ota/updateDelivery";
import { initNotifications } from "@/lib/notificationBootstrap";

const queryClient = new QueryClient();

/**
 * Starts the local update delivery loop once per app lifetime: version-change
 * notification, automatic launch/foreground checks and service-worker update
 * notices. Renders nothing.
 */
function UpdateDeliveryBridge() {
  useEffect(() => {
    const stopUpdates = initUpdateDelivery();
    const stopNotifications = initNotifications();
    return () => {
      stopUpdates();
      stopNotifications();
    };
  }, []);
  return null;
}

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <NativeChrome />
        <UpdateDeliveryBridge />
        <MediaProvider>
          <AdGateProvider>
            <BrowserRouter>
              <InstallPrompt />
              <Routes>
                <Route path="/" element={<Index />} />
                <Route path="/index" element={<Index />} />
                {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </BrowserRouter>
          </AdGateProvider>
        </MediaProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
