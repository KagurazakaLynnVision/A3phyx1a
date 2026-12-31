export const OVERLAY_EXPRESSIONS: {
  readonly smile: string;
  readonly shy: string;
  readonly surprise: string;
  readonly halfLidded: string;
  readonly angry: string;
  readonly sad: string;
  readonly wink: string;
};

export class ExpressionOverlay {
  constructor(settings?: unknown, customExpressions?: unknown);
  readonly name: string;
  readonly active: boolean;
  readonly activeCustom: { overlays?: string[] } | null;
  set(name: string): void;
  apply(params: Record<string, number>, dt: number): Record<string, number>;
}
