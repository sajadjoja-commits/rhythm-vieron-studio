// Logging must never turn a recoverable engine error into a startup crash.
export function diagnosticText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  try { return JSON.stringify(value) ?? String(value); }
  catch { return String(value); }
}