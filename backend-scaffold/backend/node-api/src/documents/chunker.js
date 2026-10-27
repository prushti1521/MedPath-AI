const TARGET_CHARS = 600;

/**
 * Splits page-aware text into passages that never cross a page boundary, so a
 * citation's page number is always exact. Adjacent chunks on a page share one
 * line of overlap to keep context at the seams.
 */
export function chunkPages(pages, { targetChars = TARGET_CHARS } = {}) {
  const chunks = [];
  for (const page of pages) {
    const lines = String(page.text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let current = [];
    let length = 0;
    let overlapOnly = false;
    const flush = () => {
      if (!current.length) return;
      chunks.push({ chunk_index: chunks.length, page_number: page.page_number, content: current.join("\n"), extraction_method: page.method || null });
    };
    for (const line of lines) {
      if (length + line.length > targetChars && current.length) {
        flush();
        const overlap = current[current.length - 1];
        const keep = overlap.length <= targetChars / 3;
        current = keep ? [overlap] : [];
        length = keep ? overlap.length : 0;
        overlapOnly = keep;
      }
      current.push(line);
      length += line.length + 1;
      overlapOnly = false;
    }
    if (!overlapOnly) flush();
  }
  return chunks;
}
