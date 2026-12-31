import {
  defaultManifest,
  parseManifest,
  parseRig,
  registerArchiveAssets,
  validateAvatarFiles,
  type AvatarManifest,
  type Rig,
} from './runtime/src/index';

const MAX_FOLDER_FILES = 200;
const MAX_FOLDER_FILE_BYTES = 16 * 1024 * 1024;
const MAX_FOLDER_BYTES = 64 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_PNG_DIMENSION = 4096;
const MAX_TOTAL_PNG_PIXELS = 32 * 1024 * 1024;
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function readPngDimensions(bytes: Uint8Array, path: string): [number, number] {
  if (bytes.byteLength < 33) {
    throw new Error(`${path}: invalid PNG (too short)`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) {
    throw new Error(`${path}: invalid PNG signature`);
  }
  if (view.getUint32(8) !== 13 || String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== 'IHDR') {
    throw new Error(`${path}: missing PNG IHDR`);
  }
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width < 1 || height < 1 || width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION) {
    throw new Error(`${path}: PNG dimensions out of bounds (${width}x${height})`);
  }
  let hasIdat = false;
  for (let pos = 8; pos + 12 <= bytes.byteLength; ) {
    const chunkLen = view.getUint32(pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const next = pos + 12 + chunkLen;
    if (next > bytes.byteLength) {
      throw new Error(`${path}: truncated PNG chunk ${type}`);
    }
    if (type === 'acTL') {
      throw new Error(`${path}: animated PNG is not allowed`);
    }
    if (pos > 8 && type === 'IHDR') {
      throw new Error(`${path}: duplicate PNG IHDR`);
    }
    if (type === 'IDAT') hasIdat = true;
    if (type === 'IEND') {
      if (!hasIdat || chunkLen !== 0 || next !== bytes.byteLength) {
        throw new Error(`${path}: malformed PNG IEND`);
      }
      return [width, height];
    }
    pos = next;
  }
  throw new Error(`${path}: missing PNG IEND`);
}

export interface MeshAvatarFolderBundle {
  manifest: AvatarManifest;
  rig: Rig;
  files: Record<string, Uint8Array>;
  assets: Record<string, string>;
  fileList: readonly string[];
  totalBytes: number;
  release(): void;
}

export interface FolderInputEntry {
  name: string;
  webkitRelativePath?: string;
  size?: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface DirectoryWritableHandle {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export interface DirectoryFileHandle {
  createWritable(): Promise<DirectoryWritableHandle>;
}

export interface DirectoryHandleLike {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<DirectoryFileHandle>;
}

export function assertSafeRelativePath(path: string): string {
  const normalized = path.replace(/^\/+/, '');
  if (
    !normalized ||
    path.length > 512 ||
    path.startsWith('/') ||
    /[\\:\x00-\x1f\x7f]/.test(path) ||
    normalized.split('/').some(seg => !seg || seg === '.' || seg === '..')
  ) {
    throw new Error(`Unsafe folder file path rejected: ${JSON.stringify(path)}`);
  }
  return normalized;
}

function decodeJson(bytes: Uint8Array, path: string): Record<string, unknown> {
  if (bytes.byteLength > MAX_JSON_BYTES) {
    throw new Error(`${path}: JSON exceeds maximum size (${MAX_JSON_BYTES} bytes)`);
  }
  try {
    const parsed = JSON.parse(textDecoder.decode(bytes), (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error(`disallowed key ${key}`);
      }
      return value;
    });
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('expected JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new Error(`${path}: invalid UTF-8 JSON (${err instanceof Error ? err.message : String(err)})`);
  }
}

function collectBuiltAssetNames(
  layers: Record<string, unknown>,
  sprites: Record<string, unknown> | undefined,
  overlays: Record<string, unknown> | undefined,
  rig: Rig,
): string[] {
  const layerMap = (layers.layers && typeof layers.layers === 'object' ? layers.layers : {}) as Record<string, unknown>;
  const spriteMap = (sprites?.layers && typeof sprites.layers === 'object' ? sprites.layers : {}) as Record<string, unknown>;
  const overlayList = Array.isArray(overlays?.overlays) ? (overlays.overlays as { file?: unknown }[]) : [];
  return Array.from(
    new Set([
      'layers.json',
      'base.png',
      'hairmask.png',
      ...(rig.cloth?.length ? ['base_cloth.png'] : []),
      ...Object.keys(layerMap).map(name => `${name}.png`),
      ...(sprites ? ['sprites/sprites.json', ...Object.keys(spriteMap).map(name => `sprites/${name}.png`)] : []),
      ...(overlays
        ? [
            'overlays/overlays.json',
            ...overlayList.flatMap(item => (typeof item?.file === 'string' ? [`overlays/${item.file}`] : [])),
          ]
        : []),
    ]),
  );
}

/**
 * Creates a validated, self-contained MeshAvatarFolderBundle from an official v1 folder file map.
 * Uses the official runtime's registerArchiveAssets() WeakMap store so createMeshAvatar():
 *   - performs zero fetch() network calls,
 *   - bypasses module-level imageCache / jsonCache retention,
 *   - decodes PNG bytes via createImageBitmap and closes them on destroy().
 */
export function createMeshFolderBundle(
  inputFiles: Record<string, Uint8Array>,
  fallbackName = 'Mesh Avatar',
): MeshAvatarFolderBundle {
  const files: Record<string, Uint8Array> = Object.create(null);
  let totalBytes = 0;
  const keys = Object.keys(inputFiles);
  if (keys.length > MAX_FOLDER_FILES) {
    throw new Error(`Folder exceeds maximum file count (${MAX_FOLDER_FILES})`);
  }
  for (const rawKey of keys) {
    const safeKey = assertSafeRelativePath(rawKey);
    const data = inputFiles[rawKey];
    if (!(data instanceof Uint8Array)) {
      throw new Error(`${safeKey}: expected Uint8Array bytes`);
    }
    if (data.byteLength > MAX_FOLDER_FILE_BYTES) {
      throw new Error(`File exceeds maximum size (${MAX_FOLDER_FILE_BYTES} bytes): ${safeKey}`);
    }
    totalBytes += data.byteLength;
    if (totalBytes > MAX_FOLDER_BYTES) {
      throw new Error(`Folder exceeds maximum size (${MAX_FOLDER_BYTES} bytes)`);
    }
    files[safeKey] = data;
  }

  const errors = validateAvatarFiles(files);
  if (errors.length > 0) {
    throw new Error(`Official folder validation failed:\n${errors.join('\n')}`);
  }

  const manifest = Object.hasOwn(files, 'avatar.json')
    ? parseManifest(decodeJson(files['avatar.json'], 'avatar.json'))
    : defaultManifest(fallbackName);
  const rig = parseRig(decodeJson(files['rig.json'], 'rig.json'));
  const layersJson = decodeJson(files['built/layers.json'], 'built/layers.json');
  const spritesJson = Object.hasOwn(files, 'built/sprites/sprites.json')
    ? decodeJson(files['built/sprites/sprites.json'], 'built/sprites/sprites.json')
    : undefined;
  const overlaysJson = Object.hasOwn(files, 'built/overlays/overlays.json')
    ? decodeJson(files['built/overlays/overlays.json'], 'built/overlays/overlays.json')
    : undefined;

  const builtNames = collectBuiltAssetNames(layersJson, spritesJson, overlaysJson, rig);
  const builtBytes = new Map<string, Uint8Array>();
  const objectUrls = new Map<string, string>();
  const assets: Record<string, string> = {};
  let released = false;
  let totalPixels = 0;

  function readBytes(name: string): Uint8Array {
    if (released) throw new Error('Mesh avatar folder bundle has been released');
    const data = builtBytes.get(name);
    if (!data) throw new Error(`Missing built project asset: ${name}`);
    return data;
  }

  for (const name of builtNames) {
    const fullKey = `built/${name}`;
    const bytes = files[fullKey];
    if (!bytes) throw new Error(`Missing required built file: ${fullKey}`);
    if (name.endsWith('.png')) {
      const [w, h] = readPngDimensions(bytes, fullKey);
      totalPixels += w * h;
      if (totalPixels > MAX_TOTAL_PNG_PIXELS) {
        throw new Error(`Folder PNG total pixels exceed limit (${MAX_TOTAL_PNG_PIXELS})`);
      }
    }
    builtBytes.set(name, bytes);
    Object.defineProperty(assets, name, {
      enumerable: true,
      configurable: true,
      get() {
        const existing = objectUrls.get(name);
        if (existing) return existing;
        const mime = name.endsWith('.json') ? 'application/json' : 'image/png';
        const url = URL.createObjectURL(new Blob([new Uint8Array(readBytes(name))], { type: mime }));
        objectUrls.set(name, url);
        return url;
      },
    });
  }

  registerArchiveAssets(assets, {
    has: name => !released && builtBytes.has(name),
    readBytes,
    readJson: name => decodeJson(readBytes(name), name),
  });

  function release() {
    if (released) return;
    released = true;
    builtBytes.clear();
    for (const url of objectUrls.values()) {
      URL.revokeObjectURL(url);
    }
    objectUrls.clear();
  }

  return {
    manifest,
    rig,
    files,
    assets,
    fileList: Object.keys(files).sort(),
    totalBytes,
    release,
  };
}

function stripCommonRootPrefix(paths: string[]): { prefix: string; rootName: string } {
  const split = paths.map(p => p.split('/'));
  if (split.length === 0) return { prefix: '', rootName: 'Mesh Avatar' };
  const firstRoot = split[0][0];
  const allShareRoot =
    split.every(parts => parts.length >= 2 && parts[0] === firstRoot) &&
    split.some(parts => parts[1] === 'rig.json' || parts[1] === 'built');
  if (allShareRoot) {
    return { prefix: `${firstRoot}/`, rootName: firstRoot };
  }
  return { prefix: '', rootName: 'Mesh Avatar' };
}

/**
 * Loads an official v1 mesh-avatar folder selected via <input type="file" webkitdirectory multiple />
 * or an equivalent FileList-like collection. Rejects path traversal and non-conformant folders.
 */
export async function loadMeshFolderFromFileList(
  entries: Iterable<FolderInputEntry>,
): Promise<MeshAvatarFolderBundle> {
  const list = Array.from(entries);
  if (list.length === 0) {
    throw new Error('No files were selected for folder reload.');
  }
  if (list.length > MAX_FOLDER_FILES) {
    throw new Error(`Folder contains more than ${MAX_FOLDER_FILES} files.`);
  }

  const rawPaths = list.map(entry => (entry.webkitRelativePath?.trim() ? entry.webkitRelativePath.trim() : entry.name.trim()));
  const { prefix, rootName } = stripCommonRootPrefix(rawPaths);

  const files: Record<string, Uint8Array> = Object.create(null);
  let totalBytes = 0;

  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    const relRaw = prefix && rawPaths[i].startsWith(prefix) ? rawPaths[i].slice(prefix.length) : rawPaths[i];
    // Ignore macOS / Finder metadata files inside user-selected folders.
    const baseName = relRaw.split('/').at(-1) ?? '';
    if (baseName === '.DS_Store' || baseName === 'Thumbs.db' || relRaw.startsWith('__MACOSX/')) {
      continue;
    }
    const safePath = assertSafeRelativePath(relRaw);
    if (Object.hasOwn(files, safePath)) {
      throw new Error(`Duplicate folder file path rejected: ${safePath}`);
    }
    if (typeof entry.size === 'number' && (entry.size > MAX_FOLDER_FILE_BYTES || totalBytes + entry.size > MAX_FOLDER_BYTES)) {
      throw new Error(`Folder exceeds maximum size (${MAX_FOLDER_BYTES} bytes).`);
    }
    const buffer = await entry.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength > MAX_FOLDER_FILE_BYTES) {
      throw new Error(`File exceeds maximum size (${MAX_FOLDER_FILE_BYTES} bytes): ${safePath}`);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_FOLDER_BYTES) {
      throw new Error(`Folder exceeds maximum size (${MAX_FOLDER_BYTES} bytes).`);
    }
    files[safePath] = bytes;
  }

  return createMeshFolderBundle(files, rootName);
}

/**
 * Writes every file in a validated MeshAvatarFolderBundle to a local directory chosen via
 * window.showDirectoryPicker(), preserving the official v1 folder layout (avatar.json, rig.json,
 * built/layers.json, built/*.png, optional source.png).
 */
export async function exportMeshFolderToDirectory(
  bundle: MeshAvatarFolderBundle,
  rootDirectory: DirectoryHandleLike,
): Promise<string[]> {
  const written: string[] = [];
  for (const relPath of bundle.fileList) {
    const safe = assertSafeRelativePath(relPath);
    const segments = safe.split('/');
    let dir = rootDirectory;
    for (let i = 0; i < segments.length - 1; i++) {
      dir = await dir.getDirectoryHandle(segments[i], { create: true });
    }
    const fileHandle = await dir.getFileHandle(segments[segments.length - 1], { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(bundle.files[relPath]);
    } finally {
      await writable.close();
    }
    written.push(safe);
  }
  return written;
}

export interface ExportedFolderRecord {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
}

export function listMeshFolderFiles(bundle: MeshAvatarFolderBundle): ExportedFolderRecord[] {
  return bundle.fileList.map(path => ({
    path,
    mimeType: path.endsWith('.json') ? 'application/json' : 'image/png',
    bytes: bundle.files[path],
  }));
}
