import type {
  Live2DLayerPreflightIssue,
  Live2DLayerPreflightReport,
  Live2DPartsMap,
  Live2DRegistrationMetrics,
  Psd2LiveLayoutLayer,
  Psd2LiveLayoutV1,
} from './types';

export const LIVE2D_LAYER_ID_RE = /^[a-z][a-z0-9_-]*$/;
export const CUBISM_MAX_ID_BYTES = 64;

/** Recognized PSD2Live semantic tag tokens (from live2d-from-image DEFAULT_SEETHROUGH_TAG_MAP & studio.py). */
export const RECOGNIZED_SEMANTIC_TAGS = new Set<string>([
  'hair',
  'back',
  'front',
  'headwear',
  'face',
  'ear',
  'right',
  'left',
  'nose',
  'mouth',
  'open',
  'closed',
  'lowerline',
  'upperline',
  'tongue',
  'teeth',
  'upper',
  'brow',
  'eye',
  'white',
  'iris',
  'lash',
  'neck',
  'top',
  'bottom',
  'leg',
  'foot',
  'arm',
  'object',
]);

/** Default expression preflight tag requirements (matches studio.py default presets check). */
export const DEFAULT_EXPRESSION_TAG_REQUIREMENTS: readonly { label: string; required: readonly string[] }[] = [
  { label: 'face', required: ['face'] },
  { label: 'mouth', required: ['mouth'] },
  { label: 'eye white right', required: ['eye', 'white', 'right'] },
  { label: 'eye white left', required: ['eye', 'white', 'left'] },
  { label: 'eye iris right', required: ['eye', 'iris', 'right'] },
  { label: 'eye iris left', required: ['eye', 'iris', 'left'] },
  { label: 'eye lash right', required: ['eye', 'lash', 'right'] },
  { label: 'eye lash left', required: ['eye', 'lash', 'left'] },
];

export interface RgbaLayerBuffer {
  id: string;
  fileName: string;
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
  tags: string[];
  origin?: [number, number];
}

export function isSafeRelativePngPath(relPath: string): boolean {
  if (!relPath || typeof relPath !== 'string') return false;
  if (relPath.includes('\0') || relPath.includes('\\')) return false;
  if (relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) return false;
  const segments = relPath.split('/');
  if (segments.some(seg => seg === '' || seg === '.' || seg === '..')) return false;
  return relPath.toLowerCase().endsWith('.png');
}

export function inferSemanticTagsFromFileName(fileName: string): string[] {
  const stem = fileName.replace(/\.[^.]+$/, '').toLowerCase();
  const hasLeft = /(?:^|[_-])(left|l)(?:$|[_-])/.test(stem);
  const hasRight = /(?:^|[_-])(right|r)(?:$|[_-])/.test(stem);
  const side = hasLeft ? ['left'] : hasRight ? ['right'] : [];

  if (/(back.?hair|hair.?back|^back$)/.test(stem)) return ['hair', 'back'];
  if (/(front.?hair|hair.?front|fringe|bangs)/.test(stem)) return ['hair', 'front'];
  if (/headwear|hat/.test(stem)) return ['headwear'];
  if (/white|sclera/.test(stem)) return ['eye', 'white', ...side];
  if (/iris|pupil/.test(stem)) return ['eye', 'iris', ...side];
  if (/lash|lid/.test(stem)) return ['eye', 'lash', ...side];
  if (/brow/.test(stem)) return ['brow', ...side];
  if (/mouth|lip/.test(stem)) return ['mouth', 'open'];
  if (/nose/.test(stem)) return ['nose'];
  if (/face|head/.test(stem)) return ['face'];
  if (/neck/.test(stem)) return ['neck'];
  if (/torso|topwear|shirt|^top$/.test(stem)) return ['top'];
  if (/ear/.test(stem)) return ['ear', ...side];
  if (/arm|hand/.test(stem)) return ['arm', ...side];
  return ['object'];
}

export function sanitizeLayerId(raw: string, fallbackIndex = 0): string {
  const normalized = raw
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/g, '');
  const candidate = normalized || `layer_${fallbackIndex + 1}`;
  return candidate.slice(0, CUBISM_MAX_ID_BYTES);
}

function hasAllTags(layerTags: readonly string[], required: readonly string[]): boolean {
  const set = new Set(layerTags);
  return required.every(tag => set.has(tag));
}

function evaluateSemanticAndOrderChecks(
  layers: readonly { id: string; tags: readonly string[] }[],
  issues: Live2DLayerPreflightIssue[],
): { coveredSemanticTags: string[]; missingDefaultRigTags: string[] } {
  const coveredSet = new Set<string>();
  const backHairIndices: number[] = [];
  const neckIndices: number[] = [];
  const faceIndices: number[] = [];
  const frontHairIndices: number[] = [];

  layers.forEach((layer, idx) => {
    for (const tag of layer.tags) {
      coveredSet.add(tag);
      if (!RECOGNIZED_SEMANTIC_TAGS.has(tag)) {
        issues.push({
          severity: 'warning',
          code: 'unknown-semantic-tag',
          layerId: layer.id,
          message: `图层 ${layer.id} 使用了非标准语义标签 "${tag}"`,
        });
      }
    }
    if (hasAllTags(layer.tags, ['hair', 'back'])) backHairIndices.push(idx);
    if (layer.tags.includes('neck')) neckIndices.push(idx);
    if (layer.tags.includes('face')) faceIndices.push(idx);
    if (hasAllTags(layer.tags, ['hair', 'front'])) frontHairIndices.push(idx);
  });

  for (const bh of backHairIndices) {
    for (const nk of neckIndices) {
      if (bh > nk) {
        issues.push({
          severity: 'error',
          code: 'draw-order-back-hair-in-front-of-neck',
          layerId: layers[bh].id,
          message: `绘制顺序错误（由后到前）：后发 "${layers[bh].id}" 位于颈部 "${layers[nk].id}" 之后`,
        });
      }
    }
  }

  for (const fh of frontHairIndices) {
    for (const fc of faceIndices) {
      if (fh < fc) {
        issues.push({
          severity: 'warning',
          code: 'draw-order-front-hair-behind-face',
          layerId: layers[fh].id,
          message: `绘制顺序提示：前发 "${layers[fh].id}" 位于脸部 "${layers[fc].id}" 之前，可能被脸部遮挡`,
        });
      }
    }
  }

  const missingDefaultRigTags: string[] = [];
  for (const req of DEFAULT_EXPRESSION_TAG_REQUIREMENTS) {
    const matched = layers.some(layer => hasAllTags(layer.tags, req.required));
    if (!matched) {
      missingDefaultRigTags.push(req.label);
    }
  }
  if (missingDefaultRigTags.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'missing-default-rig-tags',
      message: `缺少默认表情绑定所需语义层：${missingDefaultRigTags.join(', ')}`,
    });
  }

  return {
    coveredSemanticTags: Array.from(coveredSet).sort(),
    missingDefaultRigTags,
  };
}

/** Validate a psd2live-layout v1 JSON object (schema, safe paths, IDs, 64-byte Cubism limit, bounds, tags, order). */
export function validatePsd2LiveLayout(raw: unknown): Live2DLayerPreflightReport {
  const issues: Live2DLayerPreflightIssue[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      mode: 'layout-json',
      name: 'invalid',
      canvas: null,
      layerCount: 0,
      coveredSemanticTags: [],
      missingDefaultRigTags: DEFAULT_EXPRESSION_TAG_REQUIREMENTS.map(r => r.label),
      issues: [{ severity: 'error', code: 'invalid-json', message: 'layout.json 必须是 JSON 对象' }],
      metrics: null,
      layout: null,
    };
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'unnamed';
  if (obj.format !== 'psd2live-layout' || obj.version !== 1) {
    issues.push({
      severity: 'error',
      code: 'invalid-format',
      message: `layout.json 必须声明 format="psd2live-layout" 且 version=1`,
    });
  }

  const canvasRaw = obj.canvas as Record<string, unknown> | undefined;
  const cw = typeof canvasRaw?.width === 'number' ? canvasRaw.width : 0;
  const ch = typeof canvasRaw?.height === 'number' ? canvasRaw.height : 0;
  if (!Number.isInteger(cw) || !Number.isInteger(ch) || cw <= 0 || ch <= 0 || cw > 8192 || ch > 8192) {
    issues.push({
      severity: 'error',
      code: 'invalid-canvas',
      message: `画布尺寸无效（要求 1..8192 正整数）：${cw}×${ch}`,
    });
  }

  const rawLayers = Array.isArray(obj.layers) ? obj.layers : [];
  if (rawLayers.length === 0) {
    issues.push({ severity: 'error', code: 'empty-layers', message: 'layers 数组为空' });
  }

  const seenIds = new Set<string>();
  const validLayers: Psd2LiveLayoutLayer[] = [];

  for (let i = 0; i < rawLayers.length; i++) {
    const entry = rawLayers[i] as Record<string, unknown> | null;
    if (!entry || typeof entry !== 'object') {
      issues.push({ severity: 'error', code: 'invalid-layer', message: `layers[${i}] 不是对象` });
      continue;
    }
    const id = typeof entry.id === 'string' ? entry.id : '';
    if (!LIVE2D_LAYER_ID_RE.test(id)) {
      issues.push({
        severity: 'error',
        code: 'invalid-layer-id',
        layerId: id || `#${i}`,
        message: `图层 ID "${id}" 不符合 ^[a-z][a-z0-9_-]*$ 规范`,
      });
    } else if (new TextEncoder().encode(id).byteLength > CUBISM_MAX_ID_BYTES) {
      issues.push({
        severity: 'error',
        code: 'id-exceeds-64-bytes',
        layerId: id,
        message: `图层 ID "${id}" 超过 Cubism 64 字节上限，导出 .moc3 时会被截断`,
      });
    }
    if (id && seenIds.has(id)) {
      issues.push({
        severity: 'error',
        code: 'duplicate-layer-id',
        layerId: id,
        message: `图层 ID "${id}" 重复`,
      });
    }
    if (id) seenIds.add(id);

    const img = entry.image as Record<string, unknown> | undefined;
    const rect = entry.rect as Record<string, unknown> | undefined;
    const imgPath = typeof img?.path === 'string' ? img.path : '';
    if (!isSafeRelativePngPath(imgPath)) {
      issues.push({
        severity: 'error',
        code: 'unsafe-image-path',
        layerId: id || `#${i}`,
        message: `图层图片路径 "${imgPath}" 不合法或包含越界路径`,
      });
    }

    const iw = typeof img?.width === 'number' ? img.width : 0;
    const ih = typeof img?.height === 'number' ? img.height : 0;
    const left = typeof rect?.left === 'number' ? rect.left : NaN;
    const top = typeof rect?.top === 'number' ? rect.top : NaN;
    const rw = typeof rect?.width === 'number' ? rect.width : 0;
    const rh = typeof rect?.height === 'number' ? rect.height : 0;

    if (!(iw > 0 && ih > 0 && rw > 0 && rh > 0 && Number.isFinite(left) && Number.isFinite(top))) {
      issues.push({
        severity: 'error',
        code: 'invalid-geometry',
        layerId: id || `#${i}`,
        message: `图层 "${id}" 的 image/rect 几何尺寸无效`,
      });
    } else if (cw > 0 && ch > 0 && (left < 0 || top < 0 || left + rw > cw + 0.01 || top + rh > ch + 0.01)) {
      issues.push({
        severity: 'error',
        code: 'layer-out-of-bounds',
        layerId: id || `#${i}`,
        message: `图层 "${id}" 超出画布边界 (${cw}×${ch})`,
      });
    }

    const tags = Array.isArray(entry.tags) && entry.tags.every(t => typeof t === 'string' && t.length > 0)
      ? (entry.tags as string[])
      : [];
    if (tags.length === 0) {
      issues.push({
        severity: 'warning',
        code: 'missing-tags',
        layerId: id || `#${i}`,
        message: `图层 "${id}" 缺少语义 tags`,
      });
    }

    validLayers.push({
      id,
      name: typeof entry.name === 'string' && entry.name ? entry.name : id,
      tags,
      visible: entry.visible !== false,
      opacity: typeof entry.opacity === 'number' ? entry.opacity : 1,
      image: { path: imgPath, width: iw, height: ih },
      rect: { left, top, width: rw, height: rh },
    });
  }

  const { coveredSemanticTags, missingDefaultRigTags } = evaluateSemanticAndOrderChecks(validLayers, issues);
  const ok = issues.every(issue => issue.severity !== 'error');

  return {
    ok,
    mode: 'layout-json',
    name,
    canvas: cw > 0 && ch > 0 ? { width: cw, height: ch } : null,
    layerCount: validLayers.length,
    coveredSemanticTags,
    missingDefaultRigTags,
    issues,
    metrics: null,
    layout: ok
      ? {
          format: 'psd2live-layout',
          version: 1,
          name,
          canvas: { width: cw, height: ch },
          layers: validLayers,
        }
      : null,
  };
}

/**
 * Inspect a single user-supplied PNG image for Live2D preparation.
 * Computes transparency ratio & bounding box; honestly explains that automatic AI layer splitting
 * (See-through) is blocked locally and requires either layered PNGs or an external GPU host.
 */
export function inspectSinglePngForLive2D(
  fileName: string,
  width: number,
  height: number,
  rgba: Uint8Array | Uint8ClampedArray,
): Live2DLayerPreflightReport {
  const issues: Live2DLayerPreflightIssue[] = [];
  if (width <= 0 || height <= 0 || rgba.length !== width * height * 4) {
    return {
      ok: false,
      mode: 'single-png',
      name: sanitizeLayerId(fileName),
      canvas: null,
      layerCount: 0,
      coveredSemanticTags: [],
      missingDefaultRigTags: DEFAULT_EXPRESSION_TAG_REQUIREMENTS.map(r => r.label),
      issues: [{ severity: 'error', code: 'invalid-rgba', message: '单图 RGBA 缓冲区尺寸不合法' }],
      metrics: null,
      layout: null,
    };
  }

  let opaqueCount = 0;
  let transparentCount = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = rgba[(y * width + x) * 4 + 3];
      if (a >= 128) {
        opaqueCount++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      } else if (a <= 16) {
        transparentCount++;
      }
    }
  }

  const total = width * height;
  const transparentRatio = transparentCount / total;
  if (opaqueCount === 0) {
    issues.push({ severity: 'error', code: 'empty-image', message: '导入的 PNG 完全透明（无 alpha >= 128 像素）' });
  }
  if (width < 512 || height < 512) {
    issues.push({
      severity: 'warning',
      code: 'low-resolution',
      message: `图像尺寸 ${width}×${height} 偏小（建议 >= 768×1024 以保证眼口与发丝网格清晰度）`,
    });
  }
  if (transparentRatio < 0.05) {
    issues.push({
      severity: 'warning',
      code: 'no-transparent-background',
      message: `透明像素占比仅 ${(transparentRatio * 100).toFixed(1)}%，疑似带纯色背景；进入 Live2D 拆层前需先抠除背景`,
    });
  }
  issues.push({
    severity: 'warning',
    code: 'single-image-needs-layer-split',
    message: '单张平面立绘不能直接生成完整可动 Live2D 分层；需导入手工分层 PNG，或在具备 CUDA GPU 的主机通过 See-through 拆分后再回到本工作台注册。',
  });

  const cleanName = sanitizeLayerId(fileName);
  const layout: Psd2LiveLayoutV1 | null =
    opaqueCount > 0
      ? {
          format: 'psd2live-layout',
          version: 1,
          name: cleanName,
          canvas: { width, height },
          layers: [
            {
              id: 'source_reference',
              name: 'source_reference',
              tags: ['object'],
              visible: true,
              opacity: 1,
              image: { path: 'parts/source_reference.png', width: maxX - minX + 1, height: maxY - minY + 1 },
              rect: { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
            },
          ],
        }
      : null;

  return {
    ok: opaqueCount > 0,
    mode: 'single-png',
    name: cleanName,
    canvas: { width, height },
    layerCount: opaqueCount > 0 ? 1 : 0,
    coveredSemanticTags: opaqueCount > 0 ? ['object'] : [],
    missingDefaultRigTags: DEFAULT_EXPRESSION_TAG_REQUIREMENTS.map(r => r.label),
    issues,
    metrics: null,
    layout,
  };
}

/**
 * Register a back-to-front stack of RGBA layers onto a shared canvas, compute real
 * alpha-composited silhouette IoU, premultiplied RGB MAE (against optional reference RGBA),
 * overlap pixel count (coverage > 1), and produce a verified psd2live-layout v1 manifest.
 */
export function registerLive2DLayersFromRgba(
  name: string,
  canvasWidth: number,
  canvasHeight: number,
  layers: readonly RgbaLayerBuffer[],
  referenceRgba?: Uint8Array | Uint8ClampedArray | null,
): Live2DLayerPreflightReport {
  const issues: Live2DLayerPreflightIssue[] = [];
  if (canvasWidth <= 0 || canvasHeight <= 0 || !Number.isInteger(canvasWidth) || !Number.isInteger(canvasHeight)) {
    return {
      ok: false,
      mode: 'layered-parts',
      name,
      canvas: null,
      layerCount: 0,
      coveredSemanticTags: [],
      missingDefaultRigTags: DEFAULT_EXPRESSION_TAG_REQUIREMENTS.map(r => r.label),
      issues: [{ severity: 'error', code: 'invalid-canvas', message: '画布宽高必须是正整数' }],
      metrics: null,
      layout: null,
    };
  }
  if (layers.length === 0) {
    return {
      ok: false,
      mode: 'layered-parts',
      name,
      canvas: { width: canvasWidth, height: canvasHeight },
      layerCount: 0,
      coveredSemanticTags: [],
      missingDefaultRigTags: DEFAULT_EXPRESSION_TAG_REQUIREMENTS.map(r => r.label),
      issues: [{ severity: 'error', code: 'empty-layers', message: '至少需要导入 1 个透明分层 PNG' }],
      metrics: null,
      layout: null,
    };
  }

  const seen = new Set<string>();
  const composite = new Float32Array(canvasWidth * canvasHeight * 4);
  const coverage = new Uint16Array(canvasWidth * canvasHeight);
  const layoutLayers: Psd2LiveLayoutLayer[] = [];

  for (const layer of layers) {
    if (!LIVE2D_LAYER_ID_RE.test(layer.id)) {
      issues.push({
        severity: 'error',
        code: 'invalid-layer-id',
        layerId: layer.id,
        message: `图层 ID "${layer.id}" 不符合 ^[a-z][a-z0-9_-]*$`,
      });
      continue;
    }
    if (new TextEncoder().encode(layer.id).byteLength > CUBISM_MAX_ID_BYTES) {
      issues.push({
        severity: 'error',
        code: 'id-exceeds-64-bytes',
        layerId: layer.id,
        message: `图层 ID "${layer.id}" 超过 64 字节 Cubism 限制`,
      });
      continue;
    }
    if (seen.has(layer.id)) {
      issues.push({
        severity: 'error',
        code: 'duplicate-layer-id',
        layerId: layer.id,
        message: `图层 ID "${layer.id}" 重复`,
      });
      continue;
    }
    seen.add(layer.id);

    const [ox, oy] = layer.origin ?? [0, 0];
    if (
      !Number.isInteger(ox) ||
      !Number.isInteger(oy) ||
      ox < 0 ||
      oy < 0 ||
      ox + layer.width > canvasWidth ||
      oy + layer.height > canvasHeight
    ) {
      issues.push({
        severity: 'error',
        code: 'layer-out-of-bounds',
        layerId: layer.id,
        message: `图层 "${layer.id}" (${layer.width}×${layer.height} @ ${ox},${oy}) 超出画布 ${canvasWidth}×${canvasHeight}`,
      });
      continue;
    }
    if (layer.data.length !== layer.width * layer.height * 4) {
      issues.push({
        severity: 'error',
        code: 'invalid-rgba',
        layerId: layer.id,
        message: `图层 "${layer.id}" RGBA 字节长度不匹配`,
      });
      continue;
    }

    // Tight bbox of non-zero alpha pixels
    let minX = layer.width;
    let minY = layer.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < layer.height; y++) {
      for (let x = 0; x < layer.width; x++) {
        const idx = (y * layer.width + x) * 4;
        const aByte = layer.data[idx + 3];
        if (aByte > 0) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
        const gx = ox + x;
        const gy = oy + y;
        const pIdx = gy * canvasWidth + gx;
        if (aByte >= 128) coverage[pIdx] += 1;
        if (aByte > 0) {
          const sa = aByte / 255;
          const cOff = pIdx * 4;
          const da = composite[cOff + 3];
          const outA = sa + da * (1 - sa);
          if (outA > 0) {
            composite[cOff] = (layer.data[idx] * sa + composite[cOff] * da * (1 - sa)) / outA;
            composite[cOff + 1] = (layer.data[idx + 1] * sa + composite[cOff + 1] * da * (1 - sa)) / outA;
            composite[cOff + 2] = (layer.data[idx + 2] * sa + composite[cOff + 2] * da * (1 - sa)) / outA;
            composite[cOff + 3] = outA;
          }
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      issues.push({
        severity: 'error',
        code: 'empty-layer',
        layerId: layer.id,
        message: `图层 "${layer.id}" 完全透明，无有效像素`,
      });
      continue;
    }

    const left = Math.max(0, minX - 1);
    const top = Math.max(0, minY - 1);
    const right = Math.min(layer.width, maxX + 2);
    const bottom = Math.min(layer.height, maxY + 2);
    const cropW = right - left;
    const cropH = bottom - top;

    layoutLayers.push({
      id: layer.id,
      name: layer.id,
      tags: layer.tags.length > 0 ? [...layer.tags] : ['object'],
      visible: true,
      opacity: 1,
      image: { path: `parts/${layer.id}.png`, width: cropW, height: cropH },
      rect: { left: ox + left, top: oy + top, width: cropW, height: cropH },
    });
  }

  let coveredPixels = 0;
  let intersection = 0;
  let union = 0;
  let premulAbsSum = 0;
  const totalPixels = canvasWidth * canvasHeight;
  const hasRef = Boolean(referenceRgba && referenceRgba.length === totalPixels * 4);

  for (let i = 0; i < totalPixels; i++) {
    if (coverage[i] > 1) coveredPixels++;
    const cOff = i * 4;
    const compAlphaByte = Math.round(composite[cOff + 3] * 255);
    const compOpaque = compAlphaByte >= 128;
    const refOpaque = hasRef ? referenceRgba![cOff + 3] >= 128 : compOpaque;
    if (compOpaque || refOpaque) {
      union++;
      if (compOpaque && refOpaque) intersection++;
      if (hasRef) {
        const ra = referenceRgba![cOff + 3] / 255;
        const ca = compAlphaByte / 255;
        premulAbsSum +=
          Math.abs(referenceRgba![cOff] * ra - composite[cOff] * ca) +
          Math.abs(referenceRgba![cOff + 1] * ra - composite[cOff + 1] * ca) +
          Math.abs(referenceRgba![cOff + 2] * ra - composite[cOff + 2] * ca);
      }
    }
  }

  const metrics: Live2DRegistrationMetrics | null =
    union > 0
      ? {
          iou: intersection / union,
          rgbMae: hasRef ? premulAbsSum / (union * 3) : 0,
          coveredPixels,
          canvasWidth,
          canvasHeight,
        }
      : null;

  if (!metrics) {
    issues.push({ severity: 'error', code: 'empty-composite', message: '合并后无 alpha >= 128 可见像素' });
  } else if (hasRef && metrics.iou < 0.98) {
    issues.push({
      severity: 'warning',
      code: 'low-silhouette-iou',
      message: `合成轮廓 IoU 为 ${(metrics.iou * 100).toFixed(2)}%（低于 98%，可能缺层或坐标偏移）`,
    });
  }

  const { coveredSemanticTags, missingDefaultRigTags } = evaluateSemanticAndOrderChecks(layoutLayers, issues);
  const ok = issues.every(issue => issue.severity !== 'error') && layoutLayers.length > 0;

  return {
    ok,
    mode: 'layered-parts',
    name,
    canvas: { width: canvasWidth, height: canvasHeight },
    layerCount: layoutLayers.length,
    coveredSemanticTags,
    missingDefaultRigTags,
    issues,
    metrics,
    layout: ok
      ? {
          format: 'psd2live-layout',
          version: 1,
          name,
          canvas: { width: canvasWidth, height: canvasHeight },
          layers: layoutLayers,
        }
      : null,
  };
}

export function parsePartsMapJson(raw: unknown): Live2DPartsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('parts.json 必须是 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.reference !== 'string' || !isSafeRelativePngPath(obj.reference)) {
    throw new Error('parts.json 缺少合法相对 PNG 路径 reference');
  }
  if (!Array.isArray(obj.layers) || obj.layers.length === 0) {
    throw new Error('parts.json 缺少非空 layers 数组');
  }
  const layers = obj.layers.map((item, i) => {
    if (!item || typeof item !== 'object') throw new Error(`parts.json layers[${i}] 格式无效`);
    const row = item as Record<string, unknown>;
    if (typeof row.id !== 'string' || !LIVE2D_LAYER_ID_RE.test(row.id)) {
      throw new Error(`parts.json layers[${i}].id 无效`);
    }
    if (typeof row.file !== 'string' || !isSafeRelativePngPath(row.file)) {
      throw new Error(`parts.json layers[${i}].file 路径不安全或非 PNG`);
    }
    const tags = Array.isArray(row.tags) && row.tags.every(t => typeof t === 'string')
      ? (row.tags as string[])
      : ['object'];
    let origin: [number, number] | undefined;
    if (row.origin !== undefined) {
      if (
        !Array.isArray(row.origin) ||
        row.origin.length !== 2 ||
        !Number.isInteger(row.origin[0]) ||
        !Number.isInteger(row.origin[1])
      ) {
        throw new Error(`parts.json layers[${i}].origin 必须为两个整数`);
      }
      origin = [row.origin[0] as number, row.origin[1] as number];
    }
    return { id: row.id, file: row.file, tags, origin };
  });
  return {
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'avatar',
    reference: obj.reference,
    layers,
  };
}
