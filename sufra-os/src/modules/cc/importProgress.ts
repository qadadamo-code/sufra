/**
 * نسبة إنجاز الاستيراد من إكسل (Saqr 2026-12-04): each importer calls `importTick` per row; the import dialog listens
 * while the import is being saved and shows the percent. Every few rows it lets the screen repaint.
 */
let listener: ((done: number, total: number) => void) | null = null;

export function onImportProgress(fn: ((done: number, total: number) => void) | null) {
  listener = fn;
}

export async function importTick(i: number, total: number) {
  if (!listener) return;
  listener(i, total);
  if (i % 10 === 0) await new Promise((r) => setTimeout(r, 0));
}
