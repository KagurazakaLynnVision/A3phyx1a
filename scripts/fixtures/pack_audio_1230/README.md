# Apex Pack Audio Calibration Fixtures (1230 — Offline Exploratory Only)

> **STATUS: OFFLINE EXPLORATORY CANDIDATE ONLY — DO NOT AUTO-INSTALL OR SHIP IN PRODUCTION.**

## Purpose
This directory stores anonymized 16-band normalized spectral feature fixtures extracted from real Apex Legends pack-opening video segments for offline audio-trigger calibration against Rust `pack_capture::PackAudioTemplate` / `PackSpectralMatcher` and TypeScript `PackAudioTriggerMatcher`.

## Compliance & Provenance
- **Feature-only storage**: No raw audio, video, or media files are stored or redistributed. Each fixture contains only 16 kHz / 512-FFT Hann / 256-hop (16 ms/frame) / 16-log-band (100–7200 Hz) zero-mean unit-norm spectral features and frame RMS.
- **Reference sources**:
  - `BV12G4y1d7dD` (`https://www.bilibili.com/video/BV12G4y1d7dD/`): `20` (prior-pack aftermath negative), `21_5` (common pack activation before blue/white reveal), `25` (rare-blue reveal), `30` (epic-purple reveal).
  - `BV1GU4y1d7Sk` (`https://www.bilibili.com/video/BV1GU4y1d7Sk/`): `short-red` (52.5s–57.0s historical gameplay red heirloom shards three-item reveal; visually confirmed, audio exploratory).
- **Legendary / Gold gap**: No visually confirmed independent gold/legendary sample exists in this fixture set. The bright flash near `24s` in `21_5` is **not** confirmed gold/legendary and must never be fabricated as such.

## Generated Offline Artifacts
Run `node --experimental-strip-types scripts/calibrate_pack_audio_1230.mjs` to deterministically regenerate:
- `pack_audio_common_trigger_candidate_1230.json` — Wire-compatible Rust `PackAudioTemplate` JSON (`{ label, frames, bands, data }`) sliced from `21_5` frames `[84..148)` (`64` frames = `1.024 s`, `t = 22.80 s..23.82 s`). Strictly offline candidate; never bundled or auto-installed into `%APPDATA%`.
- `pack_audio_calibration_eval_1230.json` — Full similarity matrix (5 real fixtures + synthetic negative/perturbation controls), RMS-vs-ZNCC comparison, threshold sweep, and false-positive risk summary.

## Architectural Invariants
1. **Audio is trigger-only**: Audio match only opens a short-window game-window (`HWND`) ROI capture; audio alone counts `0` packs.
2. **Visual/OCR + `openingId` dedup**: Rarity and whole-pack counting come strictly from visual/OCR recognition + `openingId` deduplication.
3. **Red heirloom shards = 1 pack**: Three red shard slots (`54s → 56s → 60s`) represent a single pack opening (`actualOpened = 1`), never 3 packs.
4. **No fabricated gold/legendary**: Unconfirmed bright flashes must never be labeled or counted as legendary/gold.
