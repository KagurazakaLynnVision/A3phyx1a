import { parseRig, type Eye, type Point, type Rig, type Strand } from './runtime/src/index';

export const EYE_CURVE_SAMPLES = 24;

export interface EyeAnchor {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  tiltDeg: number;
}

export interface MouthAnchor {
  cx: number;
  cy: number;
  halfLen: number;
  angleDeg: number;
  bow: number;
}

export interface HeadAnchor {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  neckY: number;
  silhouetteScale: number;
  weightFeather: number;
  /** Optional custom head/hair silhouette polygon in source-image px. */
  silhouetteOutline?: Point[];
}

export interface HairLayerDraft {
  enabled: boolean;
  crownTopY: number;
  bottomY: number;
  widthScale: number;
  swayMax: number;
  maskContrast: number;
}

export interface SkinningLayerDraft {
  eyeRoiScaleX: number;
  eyeRoiScaleY: number;
  inpaintIterations: number;
  lashDarkDelta: number;
  creaseOffsetPx: number;
}

export interface MeshAnchorDraft {
  name: string;
  imageWidth: number;
  imageHeight: number;
  head: HeadAnchor;
  /** Image-left eye (character's right eye, eye0 -> eyeROpen). */
  eyeRight: EyeAnchor;
  /** Image-right eye (character's left eye, eye1 -> eyeLOpen). */
  eyeLeft: EyeAnchor;
  mouth: MouthAnchor;
  hair: HairLayerDraft;
  skinning: SkinningLayerDraft;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
const round2 = (value: number) => Math.round(value * 100) / 100;

export function createDefaultAnchorDraft(width: number, height: number, name = 'Single-Image Mesh Avatar'): MeshAnchorDraft {
  const w = Math.max(64, Math.round(width));
  const h = Math.max(64, Math.round(height));
  const cx = w * 0.5;
  const headCy = h * 0.43;
  const headRx = w * 0.25;
  const headRy = h * 0.26;
  const eyeY = headCy + headRy * 0.03;
  const eyeOffsetX = headRx * 0.44;
  const eyeRx = Math.max(10, headRx * 0.24);
  const eyeRy = Math.max(6, headRy * 0.14);
  return {
    name,
    imageWidth: w,
    imageHeight: h,
    head: {
      cx: round2(cx),
      cy: round2(headCy),
      rx: round2(headRx),
      ry: round2(headRy),
      neckY: round2(headCy + headRy * 1.08),
      silhouetteScale: 1.24,
      weightFeather: Math.max(8, Math.round(Math.min(w, h) * 0.035)),
    },
    eyeRight: {
      cx: round2(cx - eyeOffsetX),
      cy: round2(eyeY),
      rx: round2(eyeRx),
      ry: round2(eyeRy),
      tiltDeg: -3,
    },
    eyeLeft: {
      cx: round2(cx + eyeOffsetX),
      cy: round2(eyeY),
      rx: round2(eyeRx),
      ry: round2(eyeRy),
      tiltDeg: 3,
    },
    mouth: {
      cx: round2(cx),
      cy: round2(headCy + headRy * 0.55),
      halfLen: round2(Math.max(12, headRx * 0.28)),
      angleDeg: 0,
      bow: round2(Math.max(1.5, headRy * 0.025)),
    },
    hair: {
      enabled: true,
      crownTopY: round2(Math.max(4, headCy - headRy * 1.28)),
      bottomY: round2(Math.min(h - 8, headCy + headRy * 1.35)),
      widthScale: 1.28,
      swayMax: round2(Math.max(6, Math.min(w, h) * 0.022)),
      maskContrast: 0.26,
    },
    skinning: {
      eyeRoiScaleX: 1.48,
      eyeRoiScaleY: 1.85,
      inpaintIterations: 110,
      lashDarkDelta: 24,
      creaseOffsetPx: Math.max(4, Math.round(eyeRy * 0.45)),
    },
  };
}

export function buildEyePolygon(eye: EyeAnchor, scaleX: number, scaleY: number, width: number, height: number, segments = 20): Point[] {
  const rad = (eye.tiltDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = Math.max(4, eye.rx * scaleX);
  const ry = Math.max(3, eye.ry * scaleY);
  const points: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const lx = Math.cos(theta) * rx;
    // Slight almond taper so eye corners pinch cleanly like natural lids.
    const taper = 0.72 + 0.28 * Math.sin(theta) ** 2;
    const ly = Math.sin(theta) * ry * taper;
    const x = clamp(eye.cx + lx * cos - ly * sin, 1, width - 2);
    const y = clamp(eye.cy + lx * sin + ly * cos, 1, height - 2);
    points.push([round2(x), round2(y)]);
  }
  return points;
}

function columnSpan(poly: Point[], x: number): [number, number] {
  const ys: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % n];
    if ((ax - x) * (bx - x) <= 0 && ax !== bx) {
      ys.push(ay + ((by - ay) * (x - ax)) / (bx - ax));
    }
  }
  if (ys.length < 2) {
    let bestY = poly[0][1];
    let bestDist = Infinity;
    for (const [px, py] of poly) {
      const d = Math.abs(px - x);
      if (d < bestDist) {
        bestDist = d;
        bestY = py;
      }
    }
    return [bestY, bestY];
  }
  return [Math.min(...ys), Math.max(...ys)];
}

export function sampleEyeCurvesFromOpening(opening: Point[]): Pick<Eye, 'x0' | 'x1' | 'top' | 'bot'> {
  const xs = opening.map(p => p[0]);
  const x0 = round2(Math.min(...xs));
  const x1 = round2(Math.max(...xs));
  if (x1 <= x0 + 1) {
    throw new Error('Eye opening width must exceed 1 px');
  }
  const top: number[] = [];
  const bot: number[] = [];
  for (let i = 0; i < EYE_CURVE_SAMPLES; i++) {
    const u = clamp(i / (EYE_CURVE_SAMPLES - 1), 0.002, 0.998);
    const x = x0 + (x1 - x0) * u;
    const [t, b] = columnSpan(opening, x);
    const rt = round2(t);
    const rb = round2(Math.max(rt, b));
    top.push(rt);
    bot.push(rb);
  }
  for (const idx of [0, EYE_CURVE_SAMPLES - 1]) {
    const mid = round2((top[idx] + bot[idx]) / 2);
    top[idx] = mid;
    bot[idx] = mid;
  }
  return { x0, x1, top, bot };
}

export function buildHeadSilhouetteOutline(head: HeadAnchor, width: number, height: number): Point[] {
  if (head.silhouetteOutline && head.silhouetteOutline.length >= 3) {
    return head.silhouetteOutline.map(([x, y]) => [
      round2(clamp(x, 0, width - 1)),
      round2(clamp(y, 0, height - 1)),
    ]);
  }
  const scale = clamp(head.silhouetteScale, 1.02, 1.85);
  const rx = head.rx * scale;
  const ry = head.ry * scale;
  const segments = 16;
  const poly: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const bottomTaper = Math.sin(theta) > 0 ? 0.88 : 1.05;
    const x = clamp(head.cx + Math.cos(theta) * rx * bottomTaper, 0, width - 1);
    const y = clamp(head.cy + Math.sin(theta) * ry, 0, height - 1);
    poly.push([round2(x), round2(y)]);
  }
  return poly;
}

export function normalizeAnchorDraft(draft: MeshAnchorDraft): MeshAnchorDraft {
  const w = Math.max(64, Math.round(draft.imageWidth));
  const h = Math.max(64, Math.round(draft.imageHeight));
  const headRx = clamp(draft.head.rx, 24, w * 0.48);
  const headRy = clamp(draft.head.ry, 24, h * 0.48);
  const headCx = clamp(draft.head.cx, headRx * 0.4, w - headRx * 0.4);
  const headCy = clamp(draft.head.cy, headRy * 0.4, h - headRy * 0.4);
  const neckY = clamp(draft.head.neckY, headCy + headRy * 0.55, h - 8);

  const normEye = (eye: EyeAnchor): EyeAnchor => ({
    cx: round2(clamp(eye.cx, 12, w - 12)),
    cy: round2(clamp(eye.cy, 12, h - 12)),
    rx: round2(clamp(eye.rx, 6, w * 0.22)),
    ry: round2(clamp(eye.ry, 4, h * 0.16)),
    tiltDeg: round2(clamp(eye.tiltDeg, -25, 25)),
  });

  // Ensure eyeRight stays image-left and eyeLeft stays image-right when swapped accidentally.
  const eR = normEye(draft.eyeRight);
  const eL = normEye(draft.eyeLeft);
  const [eyeRight, eyeLeft] = eR.cx <= eL.cx ? [eR, eL] : [eL, eR];

  const hairTop = clamp(draft.hair.crownTopY, 0, headCy);
  const hairBottom = clamp(draft.hair.bottomY, Math.max(hairTop + 24, headCy + headRy * 0.4), h - 2);

  return {
    name: draft.name.trim() || 'Single-Image Mesh Avatar',
    imageWidth: w,
    imageHeight: h,
    head: {
      cx: round2(headCx),
      cy: round2(headCy),
      rx: round2(headRx),
      ry: round2(headRy),
      neckY: round2(neckY),
      silhouetteScale: round2(clamp(draft.head.silhouetteScale, 1.05, 1.8)),
      weightFeather: round2(clamp(draft.head.weightFeather, 4, Math.min(w, h) * 0.2)),
      ...(draft.head.silhouetteOutline && draft.head.silhouetteOutline.length >= 3
        ? { silhouetteOutline: draft.head.silhouetteOutline.map(([x, y]) => [round2(clamp(x, 0, w - 1)), round2(clamp(y, 0, h - 1))]) }
        : {}),
    },
    eyeRight,
    eyeLeft,
    mouth: {
      cx: round2(clamp(draft.mouth.cx, 12, w - 12)),
      cy: round2(clamp(draft.mouth.cy, 12, h - 12)),
      halfLen: round2(clamp(draft.mouth.halfLen, 6, w * 0.2)),
      angleDeg: round2(clamp(draft.mouth.angleDeg, -20, 20)),
      bow: round2(clamp(draft.mouth.bow, -12, 16)),
    },
    hair: {
      enabled: !!draft.hair.enabled,
      crownTopY: round2(hairTop),
      bottomY: round2(hairBottom),
      widthScale: round2(clamp(draft.hair.widthScale, 1.0, 1.8)),
      swayMax: round2(clamp(draft.hair.swayMax, 2, Math.min(w, h) * 0.08)),
      maskContrast: round2(clamp(draft.hair.maskContrast, 0.05, 0.85)),
    },
    skinning: {
      eyeRoiScaleX: round2(clamp(draft.skinning.eyeRoiScaleX, 1.15, 2.1)),
      eyeRoiScaleY: round2(clamp(draft.skinning.eyeRoiScaleY, 1.25, 2.5)),
      inpaintIterations: Math.round(clamp(draft.skinning.inpaintIterations, 30, 220)),
      lashDarkDelta: Math.round(clamp(draft.skinning.lashDarkDelta, 8, 90)),
      creaseOffsetPx: Math.round(clamp(draft.skinning.creaseOffsetPx, 2, 24)),
    },
  };
}

export function buildRigFromAnchors(input: MeshAnchorDraft): Rig {
  const draft = normalizeAnchorDraft(input);
  const { imageWidth: w, imageHeight: h, head, eyeRight, eyeLeft, mouth, hair, skinning } = draft;
  const eyeCenterX = (eyeRight.cx + eyeLeft.cx) / 2;
  const eyeCenterY = (eyeRight.cy + eyeLeft.cy) / 2;
  const eyeSpan = Math.max(18, Math.abs(eyeLeft.cx - eyeRight.cx));
  const avgEyeRx = (eyeRight.rx + eyeLeft.rx) / 2;
  const avgEyeRy = (eyeRight.ry + eyeLeft.ry) / 2;

  const makeEye = (anchor: EyeAnchor): Eye => {
    const opening = buildEyePolygon(anchor, 1, 1, w, h, 20);
    const roi = buildEyePolygon(anchor, skinning.eyeRoiScaleX, skinning.eyeRoiScaleY, w, h, 20);
    const curves = sampleEyeCurvesFromOpening(opening);
    return { opening, roi, ...curves };
  };

  const eyes: Eye[] = [makeEye(eyeRight), makeEye(eyeLeft)];

  const weightStart = round2(clamp(head.neckY - head.ry * 0.22, head.cy + head.ry * 0.25, h - 18));
  const weightEnd = round2(clamp(head.neckY + head.ry * 0.32, weightStart + 10, h - 4));
  const turnStart = round2(clamp(head.neckY - head.ry * 0.14, head.cy + head.ry * 0.3, h - 16));
  const turnEnd = round2(clamp(head.neckY + head.ry * 0.42, turnStart + 10, h - 2));

  const breathStart = round2(clamp(head.neckY + head.ry * 0.1, head.cy, h - 18));
  const breathEnd = round2(clamp(h * 0.96, breathStart + 12, h));
  const rollStart = round2(clamp(head.neckY + head.ry * 0.18, head.cy, h - 16));
  const rollEnd = round2(clamp(h * 0.98, rollStart + 12, h));

  const browCy = round2(eyeCenterY - avgEyeRy * 1.65);
  const browBandStart = round2(clamp(eyeCenterY - avgEyeRy * 0.65, 2, h - 12));
  const browBandEnd = round2(clamp(eyeCenterY + avgEyeRy * 0.25, browBandStart + 6, h - 4));

  const jawBandStart = round2(clamp(mouth.cy - avgEyeRy * 0.3, 4, h - 14));
  const jawBandEnd = round2(clamp(mouth.cy + head.ry * 0.35, jawBandStart + 8, h - 2));

  const noseX = round2((eyeCenterX + mouth.cx) / 2);
  const noseY = round2(eyeCenterY + (mouth.cy - eyeCenterY) * 0.56);

  const finePadX = Math.max(24, Math.round(head.rx * 0.45));
  const finePadY = Math.max(24, Math.round(head.ry * 0.45));
  const fineX0 = Math.max(0, Math.floor(Math.min(eyeRight.cx - eyeRight.rx, mouth.cx - mouth.halfLen) - finePadX));
  const fineX1 = Math.min(w, Math.ceil(Math.max(eyeLeft.cx + eyeLeft.rx, mouth.cx + mouth.halfLen) + finePadX));
  const fineY0 = Math.max(0, Math.floor(Math.min(browCy - avgEyeRy, head.cy - head.ry) - finePadY * 0.4));
  const fineY1 = Math.min(h, Math.ceil(Math.max(mouth.cy + head.ry * 0.45, head.neckY) + finePadY * 0.3));

  const baseCell = Math.max(12, Math.min(30, Math.round(Math.min(w, h) / 24)));
  const fineCell = Math.max(6, Math.min(16, Math.round(baseCell * 0.5)));
  const eyeCell = Math.max(4, Math.min(10, Math.round(avgEyeRx / 4)));

  const strands: Strand[] = [];
  if (hair.enabled) {
    const sideOffset = head.rx * hair.widthScale * 0.78;
    const strandTop = clamp(head.cy - head.ry * 0.38, hair.crownTopY + 8, hair.bottomY - 36);
    const strandMid1 = strandTop + (hair.bottomY - strandTop) * 0.38;
    const strandMid2 = strandTop + (hair.bottomY - strandTop) * 0.72;
    const sigma = round2(Math.max(14, head.rx * 0.24));
    strands.push(
      {
        name: 'hair_left',
        nodes: [
          [round2(clamp(head.cx - sideOffset * 0.86, 4, w - 4)), round2(strandTop)],
          [round2(clamp(head.cx - sideOffset * 0.98, 4, w - 4)), round2(strandMid1)],
          [round2(clamp(head.cx - sideOffset * 1.02, 4, w - 4)), round2(strandMid2)],
          [round2(clamp(head.cx - sideOffset * 0.94, 4, w - 4)), round2(hair.bottomY)],
        ],
        sigma,
        k: 1,
        max: hair.swayMax,
      },
      {
        name: 'hair_right',
        nodes: [
          [round2(clamp(head.cx + sideOffset * 0.86, 4, w - 4)), round2(strandTop)],
          [round2(clamp(head.cx + sideOffset * 0.98, 4, w - 4)), round2(strandMid1)],
          [round2(clamp(head.cx + sideOffset * 1.02, 4, w - 4)), round2(strandMid2)],
          [round2(clamp(head.cx + sideOffset * 0.94, 4, w - 4)), round2(hair.bottomY)],
        ],
        sigma,
        k: 1,
        max: hair.swayMax,
      },
    );
  }

  const rig: Rig = {
    version: 1,
    image: { width: w, height: h },
    head: {
      cx: head.cx,
      cy: head.cy,
      rx: round2(head.rx * 1.38),
      ry: round2(head.ry * 1.38),
      shiftX: round2(Math.max(12, head.rx * 0.22)),
      shiftY: round2(Math.max(10, head.ry * 0.16)),
      pivotX: head.cx,
      pivotY: round2(head.neckY),
      maxRoll: 0.24,
      weightBand: [weightStart, weightEnd],
      turnBand: [turnStart, turnEnd],
      weightOutline: buildHeadSilhouetteOutline(head, w, h),
      weightFeather: head.weightFeather,
    },
    body: {
      pivotX: head.cx,
      pivotY: round2(h * 0.98),
      maxRoll: 0.08,
      breathBand: [breathStart, breathEnd],
      rollBand: [rollStart, rollEnd],
      chest: {
        cx: head.cx,
        cy: round2(clamp(head.neckY + (h - head.neckY) * 0.45, head.neckY + 12, h - 8)),
        rx: round2(head.rx * 1.25),
        ry: round2(Math.max(24, (h - head.neckY) * 0.42)),
      },
      shoulders: [
        {
          cx: round2(clamp(head.cx - head.rx * 0.95, 10, w - 10)),
          cy: round2(clamp(head.neckY + head.ry * 0.38, head.neckY + 6, h - 10)),
          rx: round2(head.rx * 0.52),
          ry: round2(head.ry * 0.34),
        },
        {
          cx: round2(clamp(head.cx + head.rx * 0.95, 10, w - 10)),
          cy: round2(clamp(head.neckY + head.ry * 0.38, head.neckY + 6, h - 10)),
          rx: round2(head.rx * 0.52),
          ry: round2(head.ry * 0.34),
        },
      ],
    },
    face: {
      nose: { cx: noseX, cy: noseY, rx: round2(Math.max(12, eyeSpan * 0.26)), ry: round2(Math.max(12, head.ry * 0.2)) },
      mouth: { cx: mouth.cx, cy: mouth.cy, rx: round2(Math.max(18, mouth.halfLen * 1.6)), ry: round2(Math.max(14, mouth.halfLen * 0.95)) },
      eyeA: { cx: eyeRight.cx, cy: eyeRight.cy, rx: round2(eyeRight.rx * 1.55), ry: round2(eyeRight.ry * 1.7) },
      eyeB: { cx: eyeLeft.cx, cy: eyeLeft.cy, rx: round2(eyeLeft.rx * 1.55), ry: round2(eyeLeft.ry * 1.7) },
      earL: { cx: round2(clamp(head.cx + head.rx * 0.95, 8, w - 8)), cy: round2(eyeCenterY + avgEyeRy * 0.5), rx: round2(head.rx * 0.28), ry: round2(head.ry * 0.34) },
      earR: { cx: round2(clamp(head.cx - head.rx * 0.95, 8, w - 8)), cy: round2(eyeCenterY + avgEyeRy * 0.5), rx: round2(head.rx * 0.28), ry: round2(head.ry * 0.34) },
      brow: {
        cx: round2(eyeCenterX),
        cy: browCy,
        rx: round2(Math.max(24, eyeSpan * 0.88)),
        ry: round2(Math.max(10, avgEyeRy * 1.15)),
        band: [browBandStart, browBandEnd],
      },
      jaw: {
        cx: mouth.cx,
        cy: round2(clamp(mouth.cy + head.ry * 0.28, mouth.cy + 8, h - 8)),
        rx: round2(Math.max(24, head.rx * 0.62)),
        ry: round2(Math.max(16, head.ry * 0.34)),
        band: [jawBandStart, jawBandEnd],
      },
    },
    eyes,
    mouth: {
      cx: mouth.cx,
      cy: mouth.cy,
      angle: round2((mouth.angleDeg * Math.PI) / 180),
      halfLen: mouth.halfLen,
      bow: mouth.bow,
      area: {
        cx: mouth.cx,
        cy: mouth.cy,
        rx: round2(mouth.halfLen * 1.5),
        ry: round2(Math.max(12, mouth.halfLen * 0.9)),
        angle: round2((mouth.angleDeg * Math.PI) / 180),
      },
    },
    cheeks: [
      [round2(clamp(eyeRight.cx - eyeRight.rx * 0.2, 8, w - 8)), round2(clamp(eyeRight.cy + eyeRight.ry * 2.2, 8, h - 8))],
      [round2(clamp(eyeLeft.cx + eyeLeft.rx * 0.2, 8, w - 8)), round2(clamp(eyeLeft.cy + eyeLeft.ry * 2.2, 8, h - 8))],
    ],
    ...(strands.length ? { strands } : {}),
    mesh: {
      baseCell,
      fine: {
        x0: fineX0,
        x1: Math.max(fineX0 + 8, fineX1),
        y0: fineY0,
        y1: Math.max(fineY0 + 8, fineY1),
        cell: fineCell,
      },
      handCell: Math.max(8, fineCell),
      tasselCell: Math.max(6, fineCell),
      eyeBallCell: eyeCell,
      eyeCell,
      spriteCell: Math.max(6, fineCell),
    },
    view: {
      padTop: 0.04,
      padSide: 0.04,
      gazeCenter: [round2(eyeCenterX), round2(eyeCenterY)],
      irisTravel: round2(Math.max(4, Math.min(12, avgEyeRx * 0.24))),
    },
  };

  return parseRig(rig);
}
