import { invoke } from '@tauri-apps/api/core';

export type MonitorControl = {
  code: 16 | 18;
  current: number;
  max: number;
  original: number | null;
  pending: boolean;
  backupError: boolean;
};

export type MonitorState = {
  device: string;
  identified: boolean;
  controls: MonitorControl[];
};

type Change = { device: string; code: 16 | 18; current: number; max: number };
export type MonitorRequest = { kind: 'probe' }
  | (Change & { kind: 'apply'; value: number; original: number | null })
  | (Change & { kind: 'restore' | 'keep' | 'discard'; original: number });

export function inRange(value: unknown, max: number): value is number {
  return Number.isInteger(max) && max > 0 && max <= 65535 && typeof value === 'number'
    && Number.isInteger(value) && value >= 0 && value <= max;
}

export type MonitorDraft = Partial<Record<MonitorControl['code'], number>>;

export function reconcileDraft(
  draft: MonitorDraft, previous: MonitorState | undefined, next: MonitorState, request: MonitorRequest,
): MonitorDraft {
  if (request.kind === 'probe' || !previous?.identified || !next.identified
    || previous.device !== request.device || next.device !== request.device) return {};

  const other = next.controls.find(c => c.code !== request.code);
  if (!other || other.backupError || other.pending) return {};
  const before = previous.controls.find(c => c.code === other.code);
  const value = draft[other.code];
  if (!before || before.backupError || before.pending || before.original !== other.original
    || before.current !== other.current
    || before.max !== other.max || !inRange(value, other.max)) return {};
  return { [other.code]: value };
}

export function validateMonitor(state: MonitorState): MonitorState {
  const seen = new Set<number>();
  if (!state || typeof state.device !== 'string' || !/^[A-F0-9]{64}$/.test(state.device)
    || typeof state.identified !== 'boolean' || !Array.isArray(state.controls)
    || state.controls.some(c => {
      if (!c || (c.code !== 16 && c.code !== 18) || seen.has(c.code)
        || !inRange(c.current, c.max) || typeof c.backupError !== 'boolean'
        || typeof c.pending !== 'boolean' || (c.pending && (c.original === null || c.backupError))
        || (c.original !== null && !inRange(c.original, c.max))) return true;
      seen.add(c.code);
      return false;
    })) throw new Error('无法验证显示器读数，请重新检测。');
  return state;
}

export async function monitorDdc(request: MonitorRequest) {
  if (request.kind !== 'probe' && !(request.kind === 'apply' && request.original === null)
    && !inRange(request.original, request.max)) throw new Error('请重新检测原值备份。');
  const state = validateMonitor(await invoke<MonitorState>('monitor_ddc', { request }));
  if (request.kind !== 'probe') {
    const read = state.controls.find(c => c.code === request.code);
    const original = request.kind === 'discard' ? null : request.original ?? request.current;
    const current = request.kind === 'apply' ? request.value
      : request.kind === 'restore' ? request.original : request.current;
    if (!state.identified || state.device !== request.device || !read || read.backupError || read.pending
      || read.original !== original || read.max !== request.max || read.current !== current) {
      throw new Error('无法确认操作结果，请重新检测并核对备份。');
    }
  }
  return state;
}

export const openInzoneHub = () => invoke<void>('open_inzone_hub');

const maxBytes = 1024 * 1024;
export type HubPicture = { name: string; blob: Blob };

// JSON.parse is a syntax check only. Never serialize the parsed value.
// Retain BOM, whitespace, duplicated keys and numbers beyond JS precision.
export async function loadHubPicture(file: File): Promise<HubPicture> {
  if (!/\.json$/i.test(file.name) || !file.size || file.size > maxBytes) {
    throw new Error('请选择非空的 .json 文件，最大 1 MiB。');
  }
  const bytes = await file.slice(0, maxBytes + 1).arrayBuffer();
  if (bytes.byteLength !== file.size) throw new Error('文件读取不完整，请重新选择。');
  try {
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('文件不是有效的 UTF-8 JSON，请重新从 INZONE Hub 导出。');
  }
  return { name: file.name, blob: new Blob([bytes], { type: 'application/json' }) };
}

type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable(): Promise<FileSystemWritableFileStream> }>;

export async function saveHubPicture({ name, blob }: HubPicture) {
  const suggestedName = name.slice(0, -5) + '-copy.json';
  const host = window as Window & { showSaveFilePicker?: SavePicker };
  if (host.showSaveFilePicker) {
    const file = await host.showSaveFilePicker({
      suggestedName, types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
    });
    const writer = await file.createWritable();
    try {
      await writer.write(blob);
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
    return '已按原始字节另存文件。';
  }
  const link = document.createElement('a');
  link.download = suggestedName;
  link.href = URL.createObjectURL(blob);
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }
  return '已请求下载副本，请检查下载目录。';
}
