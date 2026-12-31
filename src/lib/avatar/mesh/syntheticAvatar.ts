import { createDefaultAnchorDraft, type MeshAnchorDraft } from './rigPreset';

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

function blendPixel(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
) {
  if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return;
  const idx = (y * width + x) * 4;
  const a = Math.min(1, alpha);
  const dstA = data[idx + 3] / 255;
  const outA = a + dstA * (1 - a);
  if (outA <= 1e-6) return;
  data[idx] = clampByte((r * a + data[idx] * dstA * (1 - a)) / outA);
  data[idx + 1] = clampByte((g * a + data[idx + 1] * dstA * (1 - a)) / outA);
  data[idx + 2] = clampByte((b * a + data[idx + 2] * dstA * (1 - a)) / outA);
  data[idx + 3] = clampByte(outA * 255);
}

function fillEllipse(
  img: RgbaImage,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: readonly [number, number, number, number],
  softPx = 1.4,
) {
  const x0 = Math.max(0, Math.floor(cx - rx - softPx - 1));
  const x1 = Math.min(img.width - 1, Math.ceil(cx + rx + softPx + 1));
  const y0 = Math.max(0, Math.floor(cy - ry - softPx - 1));
  const y1 = Math.min(img.height - 1, Math.ceil(cy + ry + softPx + 1));
  const invRx = 1 / Math.max(1, rx);
  const invRy = 1 / Math.max(1, ry);
  const aaStep = softPx / Math.max(1, Math.min(rx, ry));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) * invRx;
      const dy = (y + 0.5 - cy) * invRy;
      const d = Math.hypot(dx, dy);
      if (d > 1 + aaStep) continue;
      const cov = d <= 1 - aaStep ? 1 : (1 + aaStep - d) / (2 * aaStep);
      blendPixel(img.data, img.width, img.height, x, y, color[0], color[1], color[2], color[3] * cov);
    }
  }
}

function drawCapsule(
  img: RgbaImage,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  color: readonly [number, number, number, number],
) {
  const pad = radius + 2;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
  const x1 = Math.min(img.width - 1, Math.ceil(Math.max(ax, bx) + pad));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad));
  const y1 = Math.min(img.height - 1, Math.ceil(Math.max(ay, by) + pad));
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = Math.max(1e-6, vx * vx + vy * vy);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / lenSq));
      const d = Math.hypot(x - (ax + vx * t), y - (ay + vy * t));
      if (d > radius + 1.2) continue;
      const cov = d <= radius - 0.6 ? 1 : Math.max(0, (radius + 1.2 - d) / 1.8);
      blendPixel(img.data, img.width, img.height, x, y, color[0], color[1], color[2], color[3] * cov);
    }
  }
}

function drawCurve(
  img: RgbaImage,
  points: readonly [number, number][],
  radius: number,
  color: readonly [number, number, number, number],
) {
  for (let i = 0; i < points.length - 1; i++) {
    drawCapsule(img, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], radius, color);
  }
}

/**
 * Generates a 100% original, legally clean procedural geometric test character (RGBA buffer).
 * Contains zero third-party artwork and zero real-person photos.
 */
export function renderGeometricCharacterRgba(width = 512, height = 512): RgbaImage {
  const w = Math.max(128, Math.round(width));
  const h = Math.max(128, Math.round(height));
  const img: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  const cx = w * 0.5;
  const headCy = h * 0.43;
  const headRx = w * 0.245;
  const headRy = h * 0.255;

  // Back hair silhouette (deep teal-indigo) so hairmask and strand sway have clear geometry.
  fillEllipse(img, cx, headCy + headRy * 0.14, headRx * 1.44, headRy * 1.46, [34, 62, 92, 1], 2);
  fillEllipse(img, cx - headRx * 1.06, headCy + headRy * 0.85, headRx * 0.42, headRy * 0.92, [28, 52, 80, 1], 1.8);
  fillEllipse(img, cx + headRx * 1.06, headCy + headRy * 0.85, headRx * 0.42, headRy * 0.92, [28, 52, 80, 1], 1.8);

  // Shoulders & geometric jacket collar (slate navy + cyan trim)
  fillEllipse(img, cx, h * 0.95, w * 0.34, h * 0.26, [44, 56, 78, 1], 2);
  fillEllipse(img, cx, h * 0.89, w * 0.16, h * 0.11, [74, 152, 198, 1], 1.6);

  // Neck
  fillEllipse(img, cx, headCy + headRy * 1.1, headRx * 0.34, headRy * 0.42, [238, 206, 184, 1], 1.5);
  fillEllipse(img, cx, headCy + headRy * 0.98, headRx * 0.31, headRy * 0.18, [220, 184, 160, 0.7], 2);

  // Ears
  fillEllipse(img, cx - headRx * 0.98, headCy + headRy * 0.08, headRx * 0.14, headRy * 0.22, [242, 212, 192, 1], 1.4);
  fillEllipse(img, cx + headRx * 0.98, headCy + headRy * 0.08, headRx * 0.14, headRy * 0.22, [242, 212, 192, 1], 1.4);

  // Face oval (warm ivory skin with soft outline)
  fillEllipse(img, cx, headCy, headRx * 1.02, headRy * 1.02, [118, 92, 84, 0.75], 1.5);
  fillEllipse(img, cx, headCy, headRx, headRy, [249, 224, 206, 1], 1.5);

  // Front hair crown & side bangs (leaving clear forehead/brows/eyes)
  fillEllipse(img, cx, headCy - headRy * 0.84, headRx * 1.24, headRy * 0.62, [42, 84, 122, 1], 1.8);
  drawCapsule(img, cx - headRx * 0.96, headCy - headRy * 0.42, cx - headRx * 1.14, headCy + headRy * 1.18, headRx * 0.23, [38, 76, 112, 1]);
  drawCapsule(img, cx + headRx * 0.96, headCy - headRy * 0.42, cx + headRx * 1.14, headCy + headRy * 1.18, headRx * 0.23, [38, 76, 112, 1]);
  // Geometric hair highlight bar
  drawCapsule(img, cx - headRx * 0.45, headCy - headRy * 0.92, cx + headRx * 0.45, headCy - headRy * 0.92, headRy * 0.06, [120, 198, 232, 0.65]);

  // Subtle geometric cheek blush accents
  const eyeY = headCy + headRy * 0.04;
  const eyeOffsetX = headRx * 0.44;
  const eyeRx = headRx * 0.24;
  const eyeRy = headRy * 0.145;
  fillEllipse(img, cx - eyeOffsetX * 1.08, eyeY + eyeRy * 2.1, eyeRx * 0.75, eyeRy * 0.45, [244, 174, 174, 0.28], 3);
  fillEllipse(img, cx + eyeOffsetX * 1.08, eyeY + eyeRy * 2.1, eyeRx * 0.75, eyeRy * 0.45, [244, 174, 174, 0.28], 3);

  // Two crisp geometric eyes (sclera + iris + pupil + highlight + upper lash + lower lid + crease + brow)
  for (const dir of [-1, 1] as const) {
    const ex = cx + dir * eyeOffsetX;
    const ey = eyeY;

    // Eyebrow
    drawCurve(
      img,
      [
        [ex - eyeRx * 0.95, ey - eyeRy * 1.75],
        [ex, ey - eyeRy * 2.02],
        [ex + eyeRx * 0.95, ey - eyeRy * 1.72],
      ],
      Math.max(1.8, eyeRy * 0.14),
      [38, 66, 98, 0.95],
    );

    // Eyelid crease above upper lash
    drawCurve(
      img,
      [
        [ex - eyeRx * 0.72, ey - eyeRy * 1.28],
        [ex, ey - eyeRy * 1.44],
        [ex + eyeRx * 0.72, ey - eyeRy * 1.28],
      ],
      Math.max(0.9, eyeRy * 0.06),
      [148, 114, 104, 0.75],
    );

    // Sclera (white of eye)
    fillEllipse(img, ex, ey, eyeRx * 0.98, eyeRy * 0.96, [252, 253, 255, 1], 1.1);

    // Iris (bright sapphire) + pupil + highlight
    fillEllipse(img, ex, ey + eyeRy * 0.04, eyeRy * 0.76, eyeRy * 0.84, [42, 116, 198, 1], 1.1);
    fillEllipse(img, ex, ey + eyeRy * 0.06, eyeRy * 0.36, eyeRy * 0.42, [18, 34, 62, 1], 1.0);
    fillEllipse(img, ex - eyeRy * 0.25, ey - eyeRy * 0.22, eyeRy * 0.18, eyeRy * 0.18, [255, 255, 255, 0.95], 0.8);

    // Upper lash arc (dark ink stroke so layer builder extracts eye*_lash cleanly)
    const upperPts: [number, number][] = [];
    const lowerPts: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      const theta = Math.PI * (1 - u);
      const px = ex + Math.cos(theta) * eyeRx * 1.06;
      const topY = ey - Math.sin(theta) * eyeRy * 1.02;
      const botY = ey + Math.sin(theta) * eyeRy * 0.98;
      upperPts.push([px, topY]);
      lowerPts.push([px, botY]);
    }
    drawCurve(img, upperPts, Math.max(2.2, eyeRy * 0.18), [28, 34, 48, 1]);
    drawCurve(img, lowerPts.slice(2, 11), Math.max(1.0, eyeRy * 0.08), [108, 86, 82, 0.8]);
  }

  // Nose chevron
  const noseY = headCy + headRy * 0.3;
  drawCurve(
    img,
    [
      [cx - headRx * 0.04, noseY - headRy * 0.05],
      [cx, noseY + headRy * 0.04],
      [cx + headRx * 0.04, noseY - headRy * 0.02],
    ],
    Math.max(1.2, headRx * 0.015),
    [166, 126, 112, 0.8],
  );

  // Closed mouth line (clean neutral curve matching rig.mouth)
  const mouthY = headCy + headRy * 0.56;
  const mouthHalf = headRx * 0.28;
  drawCurve(
    img,
    [
      [cx - mouthHalf, mouthY],
      [cx - mouthHalf * 0.45, mouthY + headRy * 0.025],
      [cx, mouthY + headRy * 0.032],
      [cx + mouthHalf * 0.45, mouthY + headRy * 0.025],
      [cx + mouthHalf, mouthY],
    ],
    Math.max(1.5, headRy * 0.016),
    [136, 72, 74, 0.92],
  );

  return img;
}

export function createGeometricAnchorDraft(width = 512, height = 512): MeshAnchorDraft {
  const draft = createDefaultAnchorDraft(width, height, 'Geometric Test Mascot (Self-Made)');
  const cx = width * 0.5;
  const headCy = height * 0.43;
  const headRx = width * 0.245;
  const headRy = height * 0.255;
  const eyeY = headCy + headRy * 0.04;
  const eyeOffsetX = headRx * 0.44;
  const eyeRx = headRx * 0.24;
  const eyeRy = headRy * 0.145;

  return {
    ...draft,
    head: {
      ...draft.head,
      cx: Math.round(cx * 100) / 100,
      cy: Math.round(headCy * 100) / 100,
      rx: Math.round(headRx * 100) / 100,
      ry: Math.round(headRy * 100) / 100,
      neckY: Math.round((headCy + headRy * 1.08) * 100) / 100,
      silhouetteScale: 1.32,
    },
    eyeRight: {
      cx: Math.round((cx - eyeOffsetX) * 100) / 100,
      cy: Math.round(eyeY * 100) / 100,
      rx: Math.round(eyeRx * 100) / 100,
      ry: Math.round(eyeRy * 100) / 100,
      tiltDeg: 0,
    },
    eyeLeft: {
      cx: Math.round((cx + eyeOffsetX) * 100) / 100,
      cy: Math.round(eyeY * 100) / 100,
      rx: Math.round(eyeRx * 100) / 100,
      ry: Math.round(eyeRy * 100) / 100,
      tiltDeg: 0,
    },
    mouth: {
      cx: Math.round(cx * 100) / 100,
      cy: Math.round((headCy + headRy * 0.56) * 100) / 100,
      halfLen: Math.round(headRx * 0.28 * 100) / 100,
      angleDeg: 0,
      bow: Math.round(headRy * 0.03 * 100) / 100,
    },
    hair: {
      enabled: true,
      crownTopY: Math.round(Math.max(4, headCy - headRy * 1.35) * 100) / 100,
      bottomY: Math.round(Math.min(height - 8, headCy + headRy * 1.42) * 100) / 100,
      widthScale: 1.34,
      swayMax: Math.round(Math.max(8, Math.min(width, height) * 0.024) * 100) / 100,
      maskContrast: 0.24,
    },
  };
}
