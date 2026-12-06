// Public browser credentials for this app's managed Cloud project, not secrets.
// Published builds may omit Vite variables; use a matching pair, never a mixed pair.
const MANAGED_CLOUD = {
  url: "https://xxtlishsnbgyaxouzoaa.supabase.co",
  publishableKey: "sb_publishable_y_UIjSIh2Y_zYUcQ3KR7qQ_h7Y4wzQA",
};

export function resolveCloudConfiguration(url?: string, publishableKey?: string) {
  if (url?.trim() && publishableKey?.trim()) {
    return { url: url.trim(), publishableKey: publishableKey.trim() };
  }
  return { ...MANAGED_CLOUD };
}