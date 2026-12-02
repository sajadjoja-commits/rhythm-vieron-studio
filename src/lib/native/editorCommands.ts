/**
 * Real editor command routing for the native Android chrome.
 *
 * The native editor bar (and deep links) push commands like `undo`, `split` or
 * `panel:filter` through `window.__vireonEditorCommand`. The EditorScreen owns
 * the real handlers; commands that arrive before the editor mounted are queued
 * so a cold-start deep link never drops its first action.
 */

export const EDITOR_COMMANDS = [
  "undo",
  "redo",
  "split",
  "delete",
  "export",
  "play",
  "pause",
  "import",
] as const;

export type EditorCommandId = (typeof EDITOR_COMMANDS)[number];

export function isEditorPanelCommand(command: string): boolean {
  return command.startsWith("panel:") && command.length > "panel:".length;
}

type EditorCommandHandler = (command: string) => boolean;

let handler: EditorCommandHandler | null = null;
const queue: string[] = [];

function flush(): void {
  if (!handler) return;
  while (queue.length > 0) {
    const command = queue.shift()!;
    try {
      handler(command);
    } catch (err) {
      console.warn("[EditorCommands] Handler failed for:", command, err);
    }
  }
}

export function registerEditorCommandHandler(next: EditorCommandHandler): () => void {
  handler = next;
  flush();
  return () => {
    if (handler === next) handler = null;
  };
}

export function dispatchEditorCommand(command: string): boolean {
  const active = handler;
  if (active) {
    try {
      return active(command);
    } catch (err) {
      console.warn("[EditorCommands] Handler failed for:", command, err);
      return false;
    }
  }
  queue.push(command);
  return false;
}

if (typeof window !== "undefined") {
  (window as any).__vireonEditorCommand = (command: string) => dispatchEditorCommand(command);
}
