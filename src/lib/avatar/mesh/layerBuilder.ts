import { defaultManifest, parseManifest, type Eye, type Point, type Rig } from './runtime/src/index';
import { createMeshFolderBundle, type MeshAvatarFolderBundle } from './folderModel';
import { buildRigFromAnchors, normalizeAnchorDraft, type MeshAnchorDraft } from './rigPreset';
import type { RgbaImage } from './syntheticAvatar';

export type PngEncoder = (width: number, height: number, rgba: Uint8Array | Uint8ClampedArray) => Promise<Uint8Array>;

export interface BuiltMeshLayersResult {
  bundle: MeshAvatarFolderBundle;
  draft: MeshAnchorDraft;
  rig: Rig;
  previewLayers: {
    base: RgbaImage;
    hairmask: RgbaImage;
    eyeRects: Record<string, [number, number, number, number]>;
  };
}

const textEncoder = new TextEncoder();
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

function luma(r: number, g: number, b: number): number {
  return 0.3 * r + 0.59 * g + 0.11 * b;
}

function pointInPolygon(x: number, y: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const crosses = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function rasterizePolygon(width: number, height: number, poly: readonly Point[]): Uint8Array {
  const mask = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (const [px, py] of poly) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(width - 1, Math.ceil(maxX));
  const y1 = Math.min(height - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (pointInPolygon(x + 0.5, y + 0.5, poly)) {
        mask[y * width + x] = 255;
      }
    }
  }
  return mask;
}

function dilateMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  const r = Math.max(1, Math.round(radius));
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      let hit = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      for (let yy = y0; yy <= y1 && !hit; yy++) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          if (mask[row + xx] > 0) {
            hit = 255;
            break;
          }
        }
      }
      out[y * width + x] = hit;
    }
  }
  return out;
}

function maskBounds(mask: Uint8Array, width: number, height: number): [number, number, number, number] | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x] > 0) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 >= x0 && y1 >= y0 ? [x0, y0, x1, y1] : null;
}

function sampleCurve(arr: readonly number[], u: number): number {
  const n = arr.length;
  const f = clamp(u, 0, 1) * (n - 1);
  const i = Math.min(Math.floor(f), n - 2);
  const t = f - i;
  return arr[i] + (arr[i + 1] - arr[i]) * t;
}

function estimateLocalSkin(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  hole: Uint8Array,
  bounds: [number, number, number, number],
): [number, number, number] {
  const pad = 16;
  const x0 = Math.max(0, bounds[0] - pad);
  const y0 = Math.max(0, bounds[1] - pad);
  const x1 = Math.min(width - 1, bounds[2] + pad);
  const y1 = Math.min(height - 1, bounds[3] + pad);
  const samples: { r: number; g: number; b: number; l: number }[] = [];

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      if (hole[row + x] > 0) continue;
      const idx = (row + x) * 4;
      if (rgba[idx + 3] < 200) continue;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      samples.push({ r, g, b, l: luma(r, g, b) });
    }
  }

  if (samples.length === 0) {
    return [242, 218, 200];
  }
  samples.sort((a, b) => a.l - b.l);
  // Brighter half of the ring avoids lashes, brows, and hair edges.
  const start = Math.floor(samples.length * 0.55);
  const bright = samples.slice(start);
  const mid = bright[Math.floor(bright.length / 2)] ?? samples[Math.floor(samples.length / 2)];
  return [mid.r, mid.g, mid.b];
}

/**
 * Smoothly inpaints an eye ROI hole using iterative harmonic membrane diffusion inside
 * the local bounding box, seeded from the estimated skin boundary.
 */
function inpaintEyeHole(
  target: Uint8ClampedArray,
  source: Uint8ClampedArray,
  width: number,
  height: number,
  hole: Uint8Array,
  skin: readonly [number, number, number],
  iterations: number,
) {
  const bounds = maskBounds(hole, width, height);
  if (!bounds) return;
  const pad = 4;
  const bx0 = Math.max(0, bounds[0] - pad);
  const by0 = Math.max(0, bounds[1] - pad);
  const bx1 = Math.min(width - 1, bounds[2] + pad);
  const by1 = Math.min(height - 1, bounds[3] + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;

  const rBuf = new Float32Array(bw * bh);
  const gBuf = new Float32Array(bw * bh);
  const bBuf = new Float32Array(bw * bh);
  const nextR = new Float32Array(bw * bh);
  const nextG = new Float32Array(bw * bh);
  const nextB = new Float32Array(bw * bh);
  const solve = new Uint8Array(bw * bh);

  for (let ly = 0; ly < bh; ly++) {
    const sy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const sx = bx0 + lx;
      const gi = sy * width + sx;
      const li = ly * bw + lx;
      const idx = gi * 4;
      const isHole = hole[gi] > 0;
      const darkNearHole =
        !isHole &&
        source[idx + 3] > 200 &&
        Math.max(Math.abs(source[idx] - skin[0]), Math.abs(source[idx + 1] - skin[1]), Math.abs(source[idx + 2] - skin[2])) > 48;
      if (isHole) {
        solve[li] = 1;
        rBuf[li] = skin[0];
        gBuf[li] = skin[1];
        bBuf[li] = skin[2];
      } else if (darkNearHole) {
        // Clamp boundary strokes toward local skin so diffusion doesn't bleed lash ink inward.
        rBuf[li] = skin[0];
        gBuf[li] = skin[1];
        bBuf[li] = skin[2];
      } else {
        rBuf[li] = source[idx];
        gBuf[li] = source[idx + 1];
        bBuf[li] = source[idx + 2];
      }
    }
  }

  const iters = clamp(Math.round(iterations), 24, 240);
  for (let it = 0; it < iters; it++) {
    nextR.set(rBuf);
    nextG.set(gBuf);
    nextB.set(bBuf);
    for (let ly = 1; ly < bh - 1; ly++) {
      const row = ly * bw;
      for (let lx = 1; lx < bw - 1; lx++) {
        const li = row + lx;
        if (!solve[li]) continue;
        nextR[li] = 0.25 * (rBuf[li - 1] + rBuf[li + 1] + rBuf[li - bw] + rBuf[li + bw]);
        nextG[li] = 0.25 * (gBuf[li - 1] + gBuf[li + 1] + gBuf[li - bw] + gBuf[li + bw]);
        nextB[li] = 0.25 * (bBuf[li - 1] + bBuf[li + 1] + bBuf[li - bw] + bBuf[li + bw]);
      }
    }
    rBuf.set(nextR);
    gBuf.set(nextG);
    bBuf.set(nextB);
  }

  for (let ly = 0; ly < bh; ly++) {
    const sy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const sx = bx0 + lx;
      const gi = sy * width + sx;
      if (!hole[gi]) continue;
      const li = ly * bw + lx;
      const idx = gi * 4;
      if (source[idx + 3] === 0) continue;
      target[idx] = clampByte(rBuf[li]);
      target[idx + 1] = clampByte(gBuf[li]);
      target[idx + 2] = clampByte(bBuf[li]);
      target[idx + 3] = source[idx + 3];
    }
  }
}

function cropMaskedLayer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaMask: Uint8Array,
  pad = 3,
): { image: RgbaImage; rect: [number, number, number, number] } {
  const bounds = maskBounds(alphaMask, width, height);
  if (!bounds) {
    return {
      image: { width: 1, height: 1, data: new Uint8ClampedArray(4) },
      rect: [0, 0, 1, 1],
    };
  }
  const x0 = Math.max(0, bounds[0] - pad);
  const y0 = Math.max(0, bounds[1] - pad);
  const x1 = Math.min(width - 1, bounds[2] + pad);
  const y1 = Math.min(height - 1, bounds[3] + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const sy = y0 + y;
    for (let x = 0; x < cw; x++) {
      const sx = x0 + x;
      const gi = sy * width + sx;
      const m = alphaMask[gi] / 255;
      if (m <= 0) continue;
      const si = gi * 4;
      const di = (y * cw + x) * 4;
      out[di] = rgba[si];
      out[di + 1] = rgba[si + 1];
      out[di + 2] = rgba[si + 2];
      out[di + 3] = clampByte(rgba[si + 3] * m);
    }
  }
  return {
    image: { width: cw, height: ch, data: out },
    rect: [x0, y0, cw, ch],
  };
}

function cropUnblendedStrokeLayer(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  skin: readonly [number, number, number],
  pad = 3,
): { image: RgbaImage; rect: [number, number, number, number] } {
  const bounds = maskBounds(mask, width, height);
  if (!bounds) {
    return {
      image: { width: 1, height: 1, data: new Uint8ClampedArray(4) },
      rect: [0, 0, 1, 1],
    };
  }
  // Infer darkest stroke color inside mask so soft edges keep crisp alpha over skin.
  let darkR = skin[0];
  let darkG = skin[1];
  let darkB = skin[2];
  let minL = Infinity;
  for (let y = bounds[1]; y <= bounds[3]; y++) {
    for (let x = bounds[0]; x <= bounds[2]; x++) {
      const gi = y * width + x;
      if (!mask[gi]) continue;
      const si = gi * 4;
      if (source[si + 3] < 180) continue;
      const l = luma(source[si], source[si + 1], source[si + 2]);
      if (l < minL) {
        minL = l;
        darkR = source[si];
        darkG = source[si + 1];
        darkB = source[si + 2];
      }
    }
  }
  const ref = [Math.min(skin[0] - 1, darkR), Math.min(skin[1] - 1, darkG), Math.min(skin[2] - 1, darkB)];

  const x0 = Math.max(0, bounds[0] - pad);
  const y0 = Math.max(0, bounds[1] - pad);
  const x1 = Math.min(width - 1, bounds[2] + pad);
  const y1 = Math.min(height - 1, bounds[3] + pad);
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const out = new Uint8ClampedArray(cw * ch * 4);

  for (let y = 0; y < ch; y++) {
    const sy = y0 + y;
    for (let x = 0; x < cw; x++) {
      const sx = x0 + x;
      const gi = sy * width + sx;
      if (!mask[gi]) continue;
      const si = gi * 4;
      if (source[si + 3] < 12) continue;
      const aR = (skin[0] - source[si]) / Math.max(1, skin[0] - ref[0]);
      const aG = (skin[1] - source[si + 1]) / Math.max(1, skin[1] - ref[1]);
      const aB = (skin[2] - source[si + 2]) / Math.max(1, skin[2] - ref[2]);
      const a = clamp(Math.max(aR, aG, aB), 0, 1) * (source[si + 3] / 255);
      if (a <= 0.02) continue;
      const di = (y * cw + x) * 4;
      out[di] = clampByte((source[si] - skin[0] * (1 - a)) / Math.max(a, 1e-3));
      out[di + 1] = clampByte((source[si + 1] - skin[1] * (1 - a)) / Math.max(a, 1e-3));
      out[di + 2] = clampByte((source[si + 2] - skin[2] * (1 - a)) / Math.max(a, 1e-3));
      out[di + 3] = clampByte(a * 255);
    }
  }
  return {
    image: { width: cw, height: ch, data: out },
    rect: [x0, y0, cw, ch],
  };
}

function buildHairMaskRgba(source: RgbaImage, draft: MeshAnchorDraft): RgbaImage {
  const { width, height, data } = source;
  const out = new Uint8ClampedArray(width * height * 4);
  if (!draft.hair.enabled) {
    // Valid full-size transparent/zero hairmask when hair sway is disabled.
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    return { width, height, data: out };
  }

  const { head, hair } = draft;
  // Sample average skin near face center (between eyes & mouth) to exclude skin cleanly.
  const skinX = Math.round(head.cx);
  const skinY = Math.round((draft.eyeRight.cy + draft.eyeLeft.cy) * 0.5 + (draft.mouth.cy - head.cy) * 0.35);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sCount = 0;
  for (let dy = -6; dy <= 6; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      const px = clamp(skinX + dx, 0, width - 1);
      const py = clamp(skinY + dy, 0, height - 1);
      const idx = (py * width + px) * 4;
      if (data[idx + 3] > 200) {
        sr += data[idx];
        sg += data[idx + 1];
        sb += data[idx + 2];
        sCount++;
      }
    }
  }
  const skinRgb = sCount > 0 ? [sr / sCount, sg / sCount, sb / sCount] : [244, 220, 200];

  const hairRx = head.rx * hair.widthScale;
  const faceExcludeRx = head.rx * 0.86;
  const faceExcludeRy = head.ry * 0.78;
  const contrastCutoff = clamp(hair.maskContrast, 0.05, 0.85) * 255;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const gi = y * width + x;
      const idx = gi * 4;
      let val = 0;
      if (data[idx + 3] > 40 && y >= hair.crownTopY && y <= hair.bottomY) {
        const dxHead = (x - head.cx) / Math.max(1, hairRx);
        const dyHair = (y - (hair.crownTopY + hair.bottomY) * 0.5) / Math.max(1, (hair.bottomY - hair.crownTopY) * 0.55);
        const inHairEnvelope = dxHead * dxHead + dyHair * dyHair <= 1.25;
        if (inHairEnvelope) {
          const fx = (x - head.cx) / Math.max(1, faceExcludeRx);
          const fy = (y - (head.cy + head.ry * 0.16)) / Math.max(1, faceExcludeRy);
          const insideFaceCore = fx * fx + fy * fy < 0.92;
          const colorDiff = Math.hypot(data[idx] - skinRgb[0], data[idx + 1] - skinRgb[1], data[idx + 2] - skinRgb[2]);
          if (!insideFaceCore && colorDiff >= contrastCutoff) {
            const soft = clamp((colorDiff - contrastCutoff) / 36, 0.35, 1);
            val = clampByte(soft * 255);
          }
        }
      }
      out[idx] = val;
      out[idx + 1] = val;
      out[idx + 2] = val;
      out[idx + 3] = 255;
    }
  }
  return { width, height, data: out };
}

function hashBuildString(rigJson: string, width: number, height: number): string {
  // Deterministic non-cryptographic FNV-1a 64-bit-like hex build tag (pure JS, offline).
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < rigJson.length; i++) {
    const ch = rigJson.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  return `${width}x${height}-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Pure pixel-buffer single-image skinning & layering pipeline.
 * Works identically in browser (Canvas2D PNG encoder) and Node tests (zlib PNG encoder).
 * Outputs a 100% official mesh-avatar v1 folder validated by official validateAvatarFiles().
 */
export async function buildMeshAvatarFolderFromRgba(
  source: RgbaImage,
  rawDraft: MeshAnchorDraft,
  encodePng: PngEncoder,
): Promise<BuiltMeshLayersResult> {
  const draft = normalizeAnchorDraft({
    ...rawDraft,
    imageWidth: source.width,
    imageHeight: source.height,
  });
  const rig = buildRigFromAnchors(draft);
  const { width, height } = source;
  const baseData = new Uint8ClampedArray(source.data);
  const layerRects: Record<string, [number, number, number, number]> = {};
  const layerPngs: Record<string, Uint8Array> = {};

  for (let eyeIdx = 0; eyeIdx < rig.eyes.length; eyeIdx++) {
    const eye: Eye = rig.eyes[eyeIdx];
    const coreMask = rasterizePolygon(width, height, eye.opening);
    const roiMask = rasterizePolygon(width, height, eye.roi);
    const ballMask = dilateMask(coreMask, width, height, 2);
    const roiBounds = maskBounds(roiMask, width, height) ?? [0, 0, Math.min(width - 1, 16), Math.min(height - 1, 16)];
    const skin = estimateLocalSkin(source.data, width, height, roiMask, roiBounds);
    const skinLuma = luma(skin[0], skin[1], skin[2]);

    const lashMask = new Uint8Array(width * height);
    const lowMask = new Uint8Array(width * height);
    const creaseMask = new Uint8Array(width * height);

    const span = Math.max(1, eye.x1 - eye.x0);
    const darkDelta = draft.skinning.lashDarkDelta;
    const creaseOffset = draft.skinning.creaseOffsetPx;

    for (let y = roiBounds[1]; y <= roiBounds[3]; y++) {
      const row = y * width;
      for (let x = roiBounds[0]; x <= roiBounds[2]; x++) {
        const gi = row + x;
        if (!roiMask[gi] || coreMask[gi]) continue;
        const si = gi * 4;
        if (source.data[si + 3] < 40) continue;
        const pixLuma = luma(source.data[si], source.data[si + 1], source.data[si + 2]);
        const maxDiff = Math.max(
          Math.abs(source.data[si] - skin[0]),
          Math.abs(source.data[si + 1] - skin[1]),
          Math.abs(source.data[si + 2] - skin[2]),
        );
        // Only treat pixels darker than skin as lid/lash/crease strokes (never sclera or bright skin).
        if (maxDiff < darkDelta || pixLuma > skinLuma - darkDelta * 0.45) continue;
        const insideX = x >= eye.x0 && x <= eye.x1;
        const u = clamp((x - eye.x0) / span, 0, 1);
        const topY = sampleCurve(eye.top, u);
        const cornerY = eye.top[0] + (eye.top[eye.top.length - 1] - eye.top[0]) * u;
        const isUpper = insideX ? y <= topY + 3 : y <= cornerY + 2;
        if (insideX && y < topY - creaseOffset && pixLuma > skinLuma * 0.35) {
          creaseMask[gi] = 255;
        } else if (isUpper) {
          lashMask[gi] = 255;
        } else {
          lowMask[gi] = 255;
        }
      }
    }

    // Inpaint base image under the eye ROI so closing the eye reveals skin, not a static eye.
    inpaintEyeHole(baseData, source.data, width, height, roiMask, skin, draft.skinning.inpaintIterations);

    const ball = cropMaskedLayer(source.data, width, height, ballMask, 3);
    const lash = cropUnblendedStrokeLayer(source.data, width, height, lashMask, skin, 3);
    const low = cropUnblendedStrokeLayer(source.data, width, height, lowMask, skin, 3);
    const crease = cropUnblendedStrokeLayer(source.data, width, height, creaseMask, skin, 3);

    const parts: [string, { image: RgbaImage; rect: [number, number, number, number] }][] = [
      [`eye${eyeIdx}_ball`, ball],
      [`eye${eyeIdx}_low`, low],
      [`eye${eyeIdx}_crease`, crease],
      [`eye${eyeIdx}_lash`, lash],
    ];
    for (const [partName, built] of parts) {
      layerRects[partName] = built.rect;
      layerPngs[`built/${partName}.png`] = await encodePng(built.image.width, built.image.height, built.image.data);
    }
  }

  const baseImage: RgbaImage = { width, height, data: baseData };
  const hairmaskImage = buildHairMaskRgba(source, draft);

  const rigJsonStr = JSON.stringify(rig, null, 2) + '\n';
  const buildId = hashBuildString(rigJsonStr, width, height);
  const layersJsonObj = {
    version: 1,
    size: [width, height],
    build: buildId,
    layers: layerRects,
    eyes: rig.eyes.map(e => ({ x0: e.x0, x1: e.x1, top: e.top, bot: e.bot })),
  };
  const manifest = parseManifest({
    ...defaultManifest(draft.name),
    author: 'ApexStudio Local User',
    license: 'User-owned single-image avatar (runtime: mesh-avatar@0.11.1 MIT)',
    source: 'source.png',
    studio: { version: 'apex-mesh-1230' },
  });

  const [sourcePng, basePng, hairmaskPng] = await Promise.all([
    encodePng(width, height, source.data),
    encodePng(width, height, baseImage.data),
    encodePng(width, height, hairmaskImage.data),
  ]);

  const files: Record<string, Uint8Array> = Object.create(null);
  files['avatar.json'] = textEncoder.encode(JSON.stringify(manifest, null, 2) + '\n');
  files['rig.json'] = textEncoder.encode(rigJsonStr);
  files['source.png'] = sourcePng;
  files['built/layers.json'] = textEncoder.encode(JSON.stringify(layersJsonObj, null, 2) + '\n');
  files['built/base.png'] = basePng;
  files['built/hairmask.png'] = hairmaskPng;
  for (const [k, v] of Object.entries(layerPngs)) {
    files[k] = v;
  }

  const bundle = createMeshFolderBundle(files, draft.name);
  return {
    bundle,
    draft,
    rig,
    previewLayers: {
      base: baseImage,
      hairmask: hairmaskImage,
      eyeRects: layerRects,
    },
  };
}

/** Browser-native Canvas2D PNG encoder (zero external packages, fully offline). */
export async function encodeRgbaToPngBrowser(
  width: number,
  height: number,
  rgba: Uint8Array | Uint8ClampedArray,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable for PNG encoding');
  const clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
  const copy = new Uint8ClampedArray(clamped.length);
  copy.set(clamped);
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(result => (result ? resolve(result) : reject(new Error('Failed to encode PNG blob'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/** Decodes a user-uploaded single image File (PNG/JPEG/WebP) into a bounded RGBA buffer. */
export async function decodeUserImageFileToRgba(file: File, maxDimension = 1024): Promise<RgbaImage> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('仅支持 PNG、JPEG 或 WebP 单图');
  }
  if (file.size <= 0 || file.size > 12 * 1024 * 1024) {
    throw new Error('单图大小需在 12 MB 以内');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();
    const scale = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const width = Math.max(64, Math.round(img.naturalWidth * scale));
    const height = Math.max(64, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return { width, height, data: imageData.data };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
