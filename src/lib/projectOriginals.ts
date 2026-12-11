/**
 * Ask the user to re-select original media files that are missing from the
 * local database (for example after clearing app storage). The returned map
 * is keyed by the stored `fileKey` so callers can restore each entry.
 */
export async function selectProjectOriginals(
  missing: Array<{ name: string; size?: number; fileKey: string }>
): Promise<Map<string, File> | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "video/*,image/*,audio/*";
    input.hidden = true;
    document.body.appendChild(input);
    const finish = (result: Map<string, File> | null) => {
      input.remove();
      resolve(result);
    };
    input.oncancel = () => finish(null);
    input.onchange = () => {
      const files = Array.from(input.files || []);
      const matches = new Map<string, File>();
      for (const source of missing) {
        const file = files.find(
          (item) => item.name === source.name && (!source.size || item.size === source.size)
        );
        if (!file) {
          finish(null);
          return;
        }
        matches.set(source.fileKey, file);
      }
      finish(matches);
    };
    input.click();
  });
}
