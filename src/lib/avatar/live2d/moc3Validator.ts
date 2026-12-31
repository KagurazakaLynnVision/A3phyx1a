import { checkMoc3ImportBudget } from './importBudget';
import { hasPngSignature } from './pngSignature';
import type { Moc3BinaryInfo, Moc3ValidationReport, Moc3VerificationBoundary, Model3Summary } from './types';

const REQUIRED_MODEL3_GROUPS = ['EyeBlink', 'LipSync'] as const;
const MOC3_MIN_SECTION_OFFSET = 64 + 80 * 4;
const TEXT_DECODER = new TextDecoder('utf-8');
const STATIC_VERIFICATION_BOUNDARY: Moc3VerificationBoundary = {
  staticStructureOnly: true,
  officialSdkVerified: false,
  vtubeStudioRuntimeVerified: false,
  cameraTrackingVerified: false,
};

function normalizeRelPath(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  if (raw.includes('\0') || raw.includes('\\')) return null;
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null;
  const parts: string[] = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    parts.push(seg);
  }
  return parts.length > 0 ? parts.join('/') : null;
}

function resolveRelativeToFile(manifestPath: string, refPath: string): string | null {
  const safeRef = normalizeRelPath(refPath);
  if (!safeRef) return null;
  const slash = manifestPath.lastIndexOf('/');
  const baseDir = slash >= 0 ? manifestPath.slice(0, slash) : '';
  return baseDir ? `${baseDir}/${safeRef}` : safeRef;
}

/**
 * Extract 64-byte null-terminated ASCII parameter IDs from a Cubism MOC3 binary
 * (ported from MIT-licensed shino369/live2d-from-image/scripts/live2d_pipeline.py).
 */
export function extractMoc3ParamIds(raw: Uint8Array): Set<string> | null {
  if (raw.byteLength < MOC3_MIN_SECTION_OFFSET) return null;
  if (raw[5] !== 0 && raw[5] !== 1) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const littleEndian = raw[5] === 0;
  const countOff = view.getUint32(64, littleEndian);
  const paramOff = view.getUint32(64 + 50 * 4, littleEndian);
  if (countOff < MOC3_MIN_SECTION_OFFSET || countOff + 24 > raw.byteLength) return null;
  const nParams = view.getUint32(countOff + 20, littleEndian);
  const paramBytes = nParams * 64;
  if (nParams < 1 || paramOff < MOC3_MIN_SECTION_OFFSET || paramOff + paramBytes > raw.byteLength) return null;
  if (countOff < paramOff + paramBytes && paramOff < countOff + 24) return null;
  const ids = new Set<string>();
  for (let i = 0; i < nParams; i++) {
    const start = paramOff + i * 64;
    let end = start;
    while (end < start + 64 && raw[end] !== 0) end++;
    if (end === start) return null;
    let id = '';
    for (let j = start; j < end; j++) {
      const b = raw[j];
      if (b < 0x20 || b > 0x7e) return null;
      id += String.fromCharCode(b);
    }
    ids.add(id);
  }
  return ids;
}

export function inspectMoc3Binary(path: string, raw: Uint8Array): {
  info: Moc3BinaryInfo;
  paramIds: Set<string> | null;
} {
  const magic =
    raw.byteLength >= 4
      ? String.fromCharCode(raw[0], raw[1], raw[2], raw[3])
      : String.fromCharCode(...raw);
  const version = raw.byteLength > 4 ? raw[4] : null;
  const endianByte = raw.byteLength > 5 ? raw[5] : null;
  const bigEndian = endianByte === 1;
  const headerOk =
    magic === 'MOC3' &&
    version !== null &&
    version >= 1 &&
    version <= 6 &&
    (endianByte === 0 || endianByte === 1) &&
    raw.byteLength >= 64;
  const paramIds = headerOk ? extractMoc3ParamIds(raw) : null;
  return {
    info: {
      path,
      bytes: raw.byteLength,
      magic,
      version,
      bigEndian,
      headerOk,
      paramCount: paramIds ? paramIds.size : null,
    },
    paramIds,
  };
}

/**
 * Statically validate an exported Live2D package map (`relativePath -> Uint8Array`).
 * Returns `ok: true` ONLY for static structure/header/asset/physics cross-checks.
 * NEVER proves official Cubism Core SDK instantiation, VTube Studio runtime loading, or camera tracking.
 */
export function validateMoc3Package(
  rawFiles: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>,
  options: { requireVtubeJson?: boolean } = {},
): Moc3ValidationReport {
  const issues: string[] = [];
  const warnings: string[] = [];
  const fileMap = new Map<string, Uint8Array>();

  const entries = rawFiles instanceof Map ? Array.from(rawFiles.entries()) : Object.entries(rawFiles);
  if (entries.length > 0) {
    const budget = checkMoc3ImportBudget(entries.map(([, b]) => ({ size: b.byteLength })));
    if (!budget.ok) {
      return {
        ok: false,
        verificationBoundary: { ...STATIC_VERIFICATION_BOUNDARY },
        files: [],
        moc3: null,
        model3: null,
        vtubeJson: null,
        physicsUnmatchedOutputs: [],
        issues: [budget.reason || '导出包超出文件数量或总大小限制'],
        warnings: [],
      };
    }
  }
  for (const [rawKey, bytes] of entries) {
    const clean = normalizeRelPath(rawKey);
    if (!clean) {
      issues.push(`不安全的文件路径已被拒绝：${rawKey}`);
      continue;
    }
    fileMap.set(clean, bytes);
  }

  const files = Array.from(fileMap.keys()).sort();
  if (files.length === 0) {
    return {
      ok: false,
      verificationBoundary: { ...STATIC_VERIFICATION_BOUNDARY },
      files: [],
      moc3: null,
      model3: null,
      vtubeJson: null,
      physicsUnmatchedOutputs: [],
      issues: ['导出目录为空，未发现 .moc3 或 .model3.json'],
      warnings: [],
    };
  }

  let mocInfo: Moc3BinaryInfo | null = null;
  let mocParamIds: Set<string> | null = null;
  let model3Summary: Model3Summary | null = null;
  const physicsUnmatchedOutputs: string[] = [];

  const mocFiles = files.filter(f => f.toLowerCase().endsWith('.moc3'));
  if (mocFiles.length === 0) {
    issues.push('缺少 .moc3 二进制模型文件');
  }

  const m3Files = files.filter(f => f.toLowerCase().endsWith('.model3.json'));
  if (m3Files.length === 0) {
    issues.push('缺少 .model3.json 清单文件');
    if (mocFiles.length > 0) {
      const checked = inspectMoc3Binary(mocFiles[0], fileMap.get(mocFiles[0])!);
      mocInfo = checked.info;
      mocParamIds = checked.paramIds;
      if (!mocInfo.headerOk) {
        issues.push(`无效或截断的 .moc3 文件头（magic=${mocInfo.magic}, bytes=${mocInfo.bytes}）`);
      }
    }
  } else {
    const m3Path = m3Files[0];
    let parsed: Record<string, unknown> | null = null;
    try {
      const rawText = TEXT_DECODER.decode(fileMap.get(m3Path)!).replace(/^\uFEFF/, '');
      const candidate = JSON.parse(rawText);
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
        issues.push('invalid .model3.json: expected JSON object');
      } else {
        parsed = candidate as Record<string, unknown>;
      }
    } catch (err) {
      issues.push(`invalid .model3.json: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (parsed) {
      const refs =
        parsed.FileReferences && typeof parsed.FileReferences === 'object' && !Array.isArray(parsed.FileReferences)
          ? (parsed.FileReferences as Record<string, unknown>)
          : {};
      const referenced: string[] = [];
      const mocRef = typeof refs.Moc === 'string' && refs.Moc ? refs.Moc : null;
      if (mocRef) {
        referenced.push(mocRef);
      } else {
        issues.push('model3.json 缺少 FileReferences.Moc');
      }

      const textures: string[] = [];
      if (!Array.isArray(refs.Textures) || refs.Textures.length === 0) {
        issues.push('model3.json 缺少有效的非空 FileReferences.Textures 数组');
      } else {
        let hasInvalidTextureItem = false;
        for (const item of refs.Textures) {
          if (typeof item !== 'string' || item.trim().length === 0) {
            hasInvalidTextureItem = true;
          } else {
            textures.push(item);
          }
        }
        if (hasInvalidTextureItem) {
          issues.push('model3.json FileReferences.Textures 包含非法或空字符串项');
        }
      }
      referenced.push(...textures);

      const physicsRef = typeof refs.Physics === 'string' && refs.Physics ? refs.Physics : null;
      const displayInfoRef = typeof refs.DisplayInfo === 'string' && refs.DisplayInfo ? refs.DisplayInfo : null;
      if (physicsRef) referenced.push(physicsRef);
      if (displayInfoRef) referenced.push(displayInfoRef);

      const exprNames: string[] = [];
      if (Array.isArray(refs.Expressions)) {
        for (const item of refs.Expressions) {
          if (item && typeof item === 'object') {
            const ex = item as Record<string, unknown>;
            if (typeof ex.Name === 'string') exprNames.push(ex.Name);
            if (typeof ex.File === 'string' && ex.File) referenced.push(ex.File);
          }
        }
      }

      const motionCounts: Record<string, number> = {};
      if (refs.Motions && typeof refs.Motions === 'object' && !Array.isArray(refs.Motions)) {
        for (const [group, rawList] of Object.entries(refs.Motions as Record<string, unknown>)) {
          const list = Array.isArray(rawList) ? rawList : [];
          motionCounts[group] = list.length;
          for (const item of list) {
            if (item && typeof item === 'object') {
              const mt = item as Record<string, unknown>;
              if (typeof mt.File === 'string' && mt.File) referenced.push(mt.File);
            }
          }
        }
      }

      const missingFiles: string[] = [];
      for (const relRef of referenced) {
        const resolved = resolveRelativeToFile(m3Path, relRef);
        if (!resolved) {
          issues.push(`FileReferences 路径必须为包内相对路径：${relRef}`);
          missingFiles.push(relRef);
          continue;
        }
        const bytes = fileMap.get(resolved);
        if (!bytes) {
          missingFiles.push(relRef);
        } else if (textures.includes(relRef) && !hasPngSignature(bytes)) {
          issues.push(`贴图不是有效 PNG 签名：${relRef}`);
        } else if (relRef === mocRef) {
          if (!resolved.toLowerCase().endsWith('.moc3')) {
            issues.push('FileReferences.Moc 未指向包内 .moc3 文件');
          } else {
            const checked = inspectMoc3Binary(resolved, bytes);
            mocInfo = checked.info;
            mocParamIds = checked.paramIds;
            if (!mocInfo.headerOk) {
              issues.push(`无效或截断的 .moc3 文件头（magic=${mocInfo.magic}, bytes=${mocInfo.bytes}）`);
            }
          }
        }
      }
      if (missingFiles.length > 0) {
        issues.push(`model3.json 引用文件缺失：${missingFiles.join(', ')}`);
      }

      const groupsMap = new Map<string, unknown[]>();
      if (Array.isArray(parsed.Groups)) {
        for (const item of parsed.Groups) {
          if (item && typeof item === 'object') {
            const g = item as Record<string, unknown>;
            if (typeof g.Name === 'string' && g.Name) {
              groupsMap.set(g.Name, Array.isArray(g.Ids) ? g.Ids : []);
            }
          }
        }
      }
      const missingGroups = REQUIRED_MODEL3_GROUPS.filter(g => !groupsMap.has(g));
      const emptyGroups = REQUIRED_MODEL3_GROUPS.filter(g => groupsMap.has(g) && (groupsMap.get(g)?.length ?? 0) === 0);
      if (missingGroups.length > 0) {
        warnings.push(`model3.json 缺少标准 Groups：${missingGroups.join(', ')}`);
      }
      if (emptyGroups.length > 0) {
        warnings.push(`model3.json 空 Groups：${emptyGroups.join(', ')}`);
      }

      model3Summary = {
        path: m3Path,
        version: typeof parsed.Version === 'number' ? parsed.Version : null,
        moc: mocRef,
        textures,
        physics: physicsRef,
        displayInfo: displayInfoRef,
        expressions: exprNames,
        motions: motionCounts,
        groups: Array.from(groupsMap.keys()),
        missingFiles,
        missingGroups: [...missingGroups],
        emptyGroups: [...emptyGroups],
      };

      if (physicsRef && !missingFiles.includes(physicsRef)) {
        const physPath = resolveRelativeToFile(m3Path, physicsRef);
        const physBytes = physPath ? fileMap.get(physPath) : undefined;
        if (physBytes) {
          try {
            const physObj = JSON.parse(TEXT_DECODER.decode(physBytes).replace(/^\uFEFF/, '')) as Record<string, unknown>;
            if (!physObj || typeof physObj !== 'object' || Array.isArray(physObj)) {
              issues.push('invalid physics3.json: expected JSON object');
            } else if (Array.isArray(physObj.PhysicsSettings)) {
              for (const setting of physObj.PhysicsSettings) {
                if (!setting || typeof setting !== 'object') continue;
                const outputs = (setting as Record<string, unknown>).Output;
                if (!Array.isArray(outputs)) continue;
                for (const out of outputs) {
                  const dest = out && typeof out === 'object' ? (out as Record<string, unknown>).Destination : null;
                  const pid = dest && typeof dest === 'object' ? (dest as Record<string, unknown>).Id : null;
                  if (typeof pid !== 'string') {
                    issues.push('physics3.json output entry missing Destination.Id');
                  } else if (mocParamIds === null) {
                    issues.push('无法从 .moc3 二进制参数表校验 physics3.json 输出参数 ID');
                  } else if (!mocParamIds.has(pid)) {
                    physicsUnmatchedOutputs.push(pid);
                  }
                }
              }
              if (physicsUnmatchedOutputs.length > 0) {
                warnings.push(
                  `physics3.json 存在 ${physicsUnmatchedOutputs.length} 个未在 .moc3 参数表中匹配的输出 ID`,
                );
              }
            }
          } catch (err) {
            issues.push(`invalid physics3.json: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
    }
  }

  if (mocInfo?.headerOk && mocParamIds === null) {
    issues.push('无效或截断的 .moc3 参数表');
  }

  const vtsFiles = files.filter(f => f.toLowerCase().endsWith('.vtube.json'));
  const vtubeJson = vtsFiles[0] ?? null;
  if (options.requireVtubeJson && !vtubeJson) {
    issues.push('缺少 .vtube.json（VTube Studio 配置）');
  }

  return {
    ok: issues.length === 0 && Boolean(mocInfo?.headerOk),
    verificationBoundary: { ...STATIC_VERIFICATION_BOUNDARY },
    files,
    moc3: mocInfo,
    model3: model3Summary,
    vtubeJson,
    physicsUnmatchedOutputs,
    issues,
    warnings,
  };
}
