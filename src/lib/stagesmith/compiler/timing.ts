/** Leave room for a typing pause while keeping long edits visible. */
export function previewDelay(elapsed: number): number {
  return Math.max(0, Math.min(420, 2400 - elapsed));
}

export function pollDelay(failures: number): number {
  return 1500 * 2 ** Math.min(4, failures);
}
