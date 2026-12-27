export function staggerDelay(index: number, disabled: boolean) {
  if (disabled || !Number.isFinite(index)) return 0;
  return Math.min(5, Math.max(0, Math.floor(index))) * 36;
}

export function titleWords(text: string) {
  if (typeof Intl.Segmenter !== 'function') return text.split(/(\s+)/);
  return Array.from(new Intl.Segmenter('zh', { granularity: 'word' }).segment(text), part => part.segment);
}
