import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, writeSync, fsyncSync, closeSync, renameSync, unlinkSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const readRepo = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const sha256Hex = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

interface SavedDvcRecord {
  displayId?: string;
  displayIndex?: number;
  displayName?: string;
  originalLevel: number;
}

interface AckRequest {
  recordKey: string;
  expectedStateFingerprint: string;
  expectedRecordFingerprint: string;
  expectedOriginalLevel: number;
  userConfirmedManualRestore: boolean;
}

const ARCHIVE_DIR = 'legacy_dvc_acks';
const STATE_FILE = 'system_restore_state.json';

function canonicalRecordFingerprint(key: string, rec: SavedDvcRecord): string {
  const payload = JSON.stringify({
    recordKey: key,
    displayId: rec.displayId ?? '',
    displayIndex: rec.displayIndex ?? null,
    displayName: rec.displayName ?? null,
    originalLevel: rec.originalLevel,
  });
  return sha256Hex(payload);
}

function isLegacyIndexOnly(key: string, rec: SavedDvcRecord): boolean {
  const displayId = rec.displayId ?? '';
  return (
    displayId === '' &&
    typeof rec.displayIndex === 'number' &&
    Number.isInteger(rec.displayIndex) &&
    rec.displayIndex >= 0 &&
    String(rec.displayIndex) === key
  );
}

let archiveSeq = 0;

/**
 * Reference state-machine implementation of the proposed Rust
 * SystemRestoreStore::acknowledge_legacy_dvc_record contract.
 * Operates strictly inside an isolated temp dir with synthetic fixtures.
 */
function acknowledgeLegacyDvcRecord(appDataDir: string, req: AckRequest) {
  if (req.userConfirmedManualRestore !== true) {
    throw new Error('default_deny: explicit user confirmation required');
  }
  if (typeof req.recordKey !== 'string' || req.recordKey.trim() !== req.recordKey || req.recordKey === '' || req.recordKey === '*') {
    throw new Error('invalid_record_key');
  }
  if (!/^[a-f0-9]{64}$/.test(req.expectedStateFingerprint) || !/^[a-f0-9]{64}$/.test(req.expectedRecordFingerprint)) {
    throw new Error('invalid_fingerprint');
  }

  const statePath = join(appDataDir, STATE_FILE);
  const st = lstatSync(statePath);
  if (!st.isFile() || st.isSymbolicLink()) {
    throw new Error('state_path_not_regular_file');
  }
  const rawBytes = readFileSync(statePath);
  const stateFp = sha256Hex(rawBytes);
  if (stateFp !== req.expectedStateFingerprint) {
    throw new Error('state_changed_since_display');
  }

  const state = JSON.parse(rawBytes.toString('utf8')) as {
    version: number;
    dvcDisplays?: Record<string, SavedDvcRecord>;
    micVolumes?: Record<string, unknown>;
    defaultRecordingDevice?: unknown;
    apoConfigs?: Record<string, unknown>;
  };
  if (state.version !== 1 || !state.dvcDisplays || typeof state.dvcDisplays !== 'object' || Array.isArray(state.dvcDisplays)) {
    throw new Error('invalid_schema');
  }
  if (!Object.prototype.hasOwnProperty.call(state.dvcDisplays, req.recordKey)) {
    throw new Error('record_not_found');
  }

  const rec = state.dvcDisplays[req.recordKey];
  if (!isLegacyIndexOnly(req.recordKey, rec)) {
    throw new Error('not_legacy_index_only_record');
  }
  if (rec.originalLevel !== req.expectedOriginalLevel) {
    throw new Error('original_level_mismatch');
  }
  const recFp = canonicalRecordFingerprint(req.recordKey, rec);
  if (recFp !== req.expectedRecordFingerprint) {
    throw new Error('record_fingerprint_mismatch');
  }

  // 1. Archive evidence FIRST (immutable unique file via exclusive create).
  const archiveDir = join(appDataDir, ARCHIVE_DIR);
  mkdirSync(archiveDir, { recursive: true });
  const dirStat = lstatSync(archiveDir);
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    throw new Error('archive_dir_not_regular_directory');
  }
  const archiveEntry = {
    schemaVersion: 1,
    acknowledgedAtUnixMs: Date.now(),
    recordKey: req.recordKey,
    displayIndex: rec.displayIndex,
    displayName: rec.displayName ?? null,
    originalLevel: rec.originalLevel,
    stateFingerprint: stateFp,
    recordFingerprint: recFp,
    reason: 'user_confirmed_manual_restore_legacy_index_only',
  };
  const archivePath = join(archiveDir, `legacy_ack_${req.recordKey}_${archiveEntry.acknowledgedAtUnixMs}_${archiveSeq++}.json`);
  const afd = openSync(archivePath, 'wx');
  try {
    writeSync(afd, Buffer.from(JSON.stringify(archiveEntry, null, 2) + '\n', 'utf8'));
    fsyncSync(afd);
  } finally {
    closeSync(afd);
  }

  // 2. Re-check raw state bytes right before committing removal (TOCTOU guard).
  const recheckBytes = readFileSync(statePath);
  if (sha256Hex(recheckBytes) !== req.expectedStateFingerprint) {
    throw new Error('state_changed_during_archive');
  }

  // 3. Remove ONLY the confirmed legacy record; delete file only if empty.
  delete state.dvcDisplays[req.recordKey];
  const remainingEmpty =
    Object.keys(state.dvcDisplays).length === 0 &&
    Object.keys(state.micVolumes ?? {}).length === 0 &&
    !state.defaultRecordingDevice &&
    Object.keys(state.apoConfigs ?? {}).length === 0;

  if (remainingEmpty) {
    unlinkSync(statePath);
  } else {
    const tmpPath = join(appDataDir, `.${STATE_FILE}.tmp.${process.pid}.${archiveSeq}`);
    const tfd = openSync(tmpPath, 'wx');
    try {
      writeSync(tfd, Buffer.from(JSON.stringify(state, null, 2) + '\n', 'utf8'));
      fsyncSync(tfd);
    } finally {
      closeSync(tfd);
    }
    renameSync(tmpPath, statePath);
  }

  return { archivePath, remainingEmpty };
}

test('product red/green gate: legacy DVC ack path is wired with strict gates and existing lock', () => {
  const rs = readRepo('src-tauri/src/system_restore.rs');
  assert.match(rs, /legacy_index_only_dvc_record_is_not_blindly_restored_and_kept_with_manual_steps/);
  assert.match(rs, /缺少稳定的显示器硬件标识（旧版序号记录），为防止误改其他显示器已跳过自动还原/);
  assert.match(rs, /pub fn acknowledge_legacy_dvc_record/);
  assert.match(rs, /deny_unknown_fields\)\]\s*pub struct LegacyDvcAckRequest/);
  assert.match(rs, /if !req\.user_confirmed_manual_restore/);
  assert.match(rs, /if !is_legacy_dvc_index_only\(&req\.record_key, rec\)/);
  assert.match(rs, /create_new\(true\)/);
  assert.match(rs, /sync_all\(\)/);
  assert.match(rs, /verified_bytes != archive_json/);
  assert.match(rs, /sha256_hex\(&recheck_bytes\) != req\.expected_state_fingerprint/);
  assert.match(rs, /pub fn with_lock<T>/);
  assert.match(rs, /fn legacy_dvc_ack_default_deny_and_rejects_wildcard_stable_id_and_stale_fingerprints/);
  assert.match(rs, /fn legacy_dvc_ack_archives_and_removes_only_target_record_and_blocks_replay/);
  assert.match(rs, /fn legacy_dvc_ack_last_record_removes_state_file_and_unblocks_restore/);
  assert.match(rs, /fn legacy_dvc_ack_preserves_corrupted_state_file/);
  assert.match(rs, /fn legacy_dvc_ack_symlink_and_readonly_archive_dir_fail_closed/);

  const lib = readRepo('src-tauri/src/lib.rs');
  assert.match(lib, /startup_guard\(SingleInstanceOutcome::Failed/);
  assert.match(lib, /fn acknowledge_legacy_dvc_record\(/);
  assert.match(lib, /state\.with_lock\(/);
  assert.match(lib, /acknowledge_legacy_dvc_record,/);
  assert.doesNotMatch(lib, /struct LegacyDvcAckMutex/);

  const bridge = readRepo('src/lib/tauriBridge.ts');
  assert.match(bridge, /export interface LegacyDvcRecordInfo/);
  assert.match(bridge, /export interface LegacyDvcAckRequest/);
  assert.match(bridge, /legacyDvcRecords\?: LegacyDvcRecordInfo\[\]/);
  assert.match(bridge, /async acknowledgeLegacyDvcRecord\(request: LegacyDvcAckRequest\)/);

  const app = readRepo('src/App.tsx');
  assert.match(app, /legacyDvcRecords\?\.length/);
  assert.match(app, /legacyAckChecked\[rec\.recordKey\]/);
  assert.match(app, /disabled=\{!checked \|\| ackingLegacyKey !== null\}/);
  assert.match(app, /不能识别真实物理设备/);
  assert.match(app, /不存在批量忽略/);
  assert.doesNotMatch(app, /批量忽略旧记录|全部忽略/);
});

test('reference contract: default-deny, rejects wildcard, rejects stable-ID, rejects stale fingerprint/level', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apex-legacy-dvc-'));
  try {
    const state = {
      version: 1,
      dvcDisplays: {
        '0': { displayIndex: 0, originalLevel: 50 },
        '1': { displayIndex: 1, displayName: 'Old Secondary', originalLevel: 65 },
        'pnp:\\\\?\\DISPLAY#BNQ7F91#main': {
          displayId: 'pnp:\\\\?\\DISPLAY#BNQ7F91#main',
          displayIndex: 0,
          displayName: 'BenQ Main',
          originalLevel: 70,
        },
      },
    };
    const statePath = join(dir, STATE_FILE);
    const raw = JSON.stringify(state, null, 2);
    writeFileSync(statePath, raw, 'utf8');
    const stateFp = sha256Hex(raw);
    const rec0Fp = canonicalRecordFingerprint('0', state.dvcDisplays['0']);

    const baseReq: AckRequest = {
      recordKey: '0',
      expectedStateFingerprint: stateFp,
      expectedRecordFingerprint: rec0Fp,
      expectedOriginalLevel: 50,
      userConfirmedManualRestore: true,
    };

    // 1. Default deny when user has not confirmed.
    assert.throws(() => acknowledgeLegacyDvcRecord(dir, { ...baseReq, userConfirmedManualRestore: false }), /default_deny/);
    // 2. Reject wildcard / batch key.
    assert.throws(() => acknowledgeLegacyDvcRecord(dir, { ...baseReq, recordKey: '*' }), /invalid_record_key/);
    // 3. Reject stable hardware ID record even if confirmed.
    const stableKey = 'pnp:\\\\?\\DISPLAY#BNQ7F91#main';
    assert.throws(() => acknowledgeLegacyDvcRecord(dir, {
      ...baseReq,
      recordKey: stableKey,
      expectedRecordFingerprint: canonicalRecordFingerprint(stableKey, state.dvcDisplays[stableKey]),
      expectedOriginalLevel: 70,
    }), /not_legacy_index_only_record/);
    // 4. Reject mismatched state fingerprint or original level.
    assert.throws(() => acknowledgeLegacyDvcRecord(dir, { ...baseReq, expectedStateFingerprint: '0'.repeat(64) }), /state_changed_since_display/);
    assert.throws(() => acknowledgeLegacyDvcRecord(dir, { ...baseReq, expectedOriginalLevel: 55 }), /original_level_mismatch/);

    // Original file completely untouched after all rejections.
    assert.equal(readFileSync(statePath, 'utf8'), raw);
    assert.equal(existsSync(join(dir, ARCHIVE_DIR)), false);

    // 5. Valid single-record ack archives evidence and removes ONLY record '0'.
    const res1 = acknowledgeLegacyDvcRecord(dir, baseReq);
    assert.equal(res1.remainingEmpty, false);
    assert.equal(existsSync(res1.archivePath), true);
    const archived1 = JSON.parse(readFileSync(res1.archivePath, 'utf8'));
    assert.equal(archived1.recordKey, '0');
    assert.equal(archived1.originalLevel, 50);
    assert.equal(archived1.stateFingerprint, stateFp);

    const after1 = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal('0' in after1.dvcDisplays, false);
    assert.equal('1' in after1.dvcDisplays, true);
    assert.equal(stableKey in after1.dvcDisplays, true);

    // 6. Replay of old fingerprint fails cleanly without overwriting archive.
    assert.throws(() => acknowledgeLegacyDvcRecord(dir, baseReq), /state_changed_since_display/);
    assert.equal(readdirSync(join(dir, ARCHIVE_DIR)).length, 1);

    // 7. Ack second legacy record leaves stable-ID record intact.
    const raw2 = readFileSync(statePath, 'utf8');
    const res2 = acknowledgeLegacyDvcRecord(dir, {
      recordKey: '1',
      expectedStateFingerprint: sha256Hex(raw2),
      expectedRecordFingerprint: canonicalRecordFingerprint('1', after1.dvcDisplays['1']),
      expectedOriginalLevel: 65,
      userConfirmedManualRestore: true,
    });
    assert.equal(res2.remainingEmpty, false);
    assert.equal(readdirSync(join(dir, ARCHIVE_DIR)).length, 2);
    const after2 = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.deepEqual(Object.keys(after2.dvcDisplays), [stableKey]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reference contract: last legacy record removes state file; symlink & archive failure fail closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'apex-legacy-dvc-edge-'));
  try {
    const state = { version: 1, dvcDisplays: { '0': { displayIndex: 0, originalLevel: 50 } } };
    const statePath = join(dir, STATE_FILE);
    const raw = JSON.stringify(state, null, 2);
    writeFileSync(statePath, raw, 'utf8');
    const req: AckRequest = {
      recordKey: '0',
      expectedStateFingerprint: sha256Hex(raw),
      expectedRecordFingerprint: canonicalRecordFingerprint('0', state.dvcDisplays['0']),
      expectedOriginalLevel: 50,
      userConfirmedManualRestore: true,
    };

    // Archive directory symlink is rejected without touching state file.
    const decoyTarget = mkdtempSync(join(tmpdir(), 'apex-decoy-'));
    try {
      symlinkSync(decoyTarget, join(dir, ARCHIVE_DIR));
      assert.throws(() => acknowledgeLegacyDvcRecord(dir, req), /archive_dir_not_regular_directory/);
      assert.equal(readFileSync(statePath, 'utf8'), raw);
      rmSync(join(dir, ARCHIVE_DIR), { force: true });
    } finally {
      rmSync(decoyTarget, { recursive: true, force: true });
    }

    // Read-only archive directory fails closed without touching state file (skipped when running as root).
    if (process.getuid && process.getuid() !== 0) {
      const archiveDir = join(dir, ARCHIVE_DIR);
      mkdirSync(archiveDir);
      chmodSync(archiveDir, 0o500);
      try {
        assert.throws(() => acknowledgeLegacyDvcRecord(dir, req));
        assert.equal(readFileSync(statePath, 'utf8'), raw);
      } finally {
        chmodSync(archiveDir, 0o700);
      }
    }

    // Clean ack of the final legacy record removes state file so --restore can exit 0.
    const res = acknowledgeLegacyDvcRecord(dir, req);
    assert.equal(res.remainingEmpty, true);
    assert.equal(existsSync(statePath), false);
    assert.equal(existsSync(res.archivePath), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
