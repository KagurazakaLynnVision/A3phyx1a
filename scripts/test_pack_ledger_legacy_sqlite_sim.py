#!/usr/bin/env python3
"""Offline SQLite detection/simulation harness for 10th-candidate pack_ledger legacy compatibility.

NOTE: This script is strictly for offline macOS detection/verification of the SQLite schema,
SHA-256 legacy hash computation, close/reopen persistence, replay/conflict/correction logic,
and mixed cross-timezone ordering. Real Rust compilation & `cargo test` must still be run on Windows.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import sqlite3
import tempfile
from pathlib import Path

PITY_THRESHOLD = 500
MAX_ACTUAL_OPENED_PER_EVENT = 5000
DEFAULT_RULE_VERSION = "apex-pity-v1"
RFC3339_RE = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:([Zz])|([+-])(\d{2}):(\d{2}))$"
)


def extract_schema_sql(rs_path: Path) -> str:
    text = rs_path.read_text(encoding="utf-8")
    marker = 'pub fn init_schema_in_tx(tx: &Transaction<\'_>) -> Result<(), String> {'
    start = text.index(marker)
    q1 = text.index('"', start)
    q2 = text.index('",', q1)
    return text[q1 + 1 : q2]


def normalize_opened_at_utc(raw: str) -> str:
    trimmed = raw.strip()
    if not trimmed:
        raise ValueError("opened_at_utc cannot be empty")
    m = RFC3339_RE.match(trimmed)
    if not m:
        raise ValueError(f"invalid opened_at_utc (expected RFC3339 with timezone): {trimmed}")
    year, month, day, hour, minute, second = (int(m.group(i)) for i in range(1, 7))
    frac = m.group(7) or ""
    ms = int(frac[:3].ljust(3, "0")) if frac else 0
    if m.group(8):
        tz = dt.timezone.utc
    else:
        sign = 1 if m.group(9) == "+" else -1
        tz_h, tz_m = int(m.group(10)), int(m.group(11))
        if tz_h > 23 or tz_m > 59:
            raise ValueError(f"invalid timezone offset: {trimmed}")
        tz = dt.timezone(dt.timedelta(minutes=sign * (tz_h * 60 + tz_m)))
    parsed = dt.datetime(year, month, day, hour, minute, second, ms * 1000, tzinfo=tz)
    utc_dt = parsed.astimezone(dt.timezone.utc)
    return utc_dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc_dt.microsecond // 1000:03d}Z"


def try_normalize(raw: str) -> str | None:
    try:
        return normalize_opened_at_utc(raw)
    except ValueError:
        return None


def canonical_sort_timestamp(raw: str) -> str:
    return try_normalize(raw) or raw.strip()


def normalize_optional_id(raw: str | None) -> str | None:
    if raw is None:
        return None
    t = raw.strip()
    return t if t else None


def rust_canonical_payload_hash(
    *,
    session_id: str,
    sequence_in_session: int,
    opened_at_utc: str,
    monotonic_ms: int | None,
    signal_kind: str,
    source: str,
    pack_kind: str,
    actual_opened: int,
    heirloom_reward: str,
    linked_opening_id: str | None,
    audio_anchor_ids: list[str],
    slots: list[dict],
    confidence: float,
    status: str,
    rule_version: str,
    evidence_summary: str,
) -> str:
    # Matches Rust serde_json::to_vec(&CanonicalPayload) field order and compact separators.
    payload = {
        "session_id": session_id,
        "sequence_in_session": sequence_in_session,
        "opened_at_utc": opened_at_utc,
        "monotonic_ms": monotonic_ms,
        "signal_kind": signal_kind,
        "source": source,
        "pack_kind": pack_kind,
        "actual_opened": actual_opened,
        "heirloom_reward": heirloom_reward,
        "linked_opening_id": linked_opening_id,
        "audio_anchor_ids": audio_anchor_ids,
        "slots": slots,
        "confidence_bps": int(round(confidence * 10000.0)),
        "status": status,
        "rule_version": rule_version,
        "evidence_summary": evidence_summary,
    }
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def load_events(conn: sqlite3.Connection, account_id: str) -> list[dict]:
    cur = conn.execute(
        """SELECT id, account_id, opening_id, session_id, sequence_in_session, opened_at_utc,
                  monotonic_ms, signal_kind, source, pack_kind, actual_opened, effective_counted,
                  heirloom_reward, linked_opening_id, audio_anchors_json, slots_json, confidence,
                  status, rule_version, evidence_summary, payload_hash, revision
           FROM pack_opening_events
           WHERE account_id = ?""",
        (account_id,),
    )
    cols = [d[0] for d in cur.description]
    rows = [dict(zip(cols, r)) for r in cur.fetchall()]
    rows.sort(
        key=lambda e: (
            canonical_sort_timestamp(e["opened_at_utc"]),
            e["sequence_in_session"],
            e["monotonic_ms"] or 0,
            e["id"],
        )
    )
    return rows


def replay_projection(conn: sqlite3.Connection, account_id: str) -> dict:
    events = load_events(conn, account_id)
    pity = 0
    actual_total = 0
    hits = []
    for ev in events:
        if ev["status"] != "confirmed":
            continue
        if ev["pack_kind"] == "standardApex":
            opened = ev["actual_opened"]
            actual_total += opened
            if ev["heirloom_reward"] == "confirmedNormalPackShards" and opened > 0:
                pack_num = pity + opened
                hits.append({"opening_id": ev["opening_id"], "pack_number_in_cycle": pack_num})
                pity = 0
            else:
                pity += opened
    prev = conn.execute(
        "SELECT projection_version FROM pack_ledger_projections WHERE account_id = ?",
        (account_id,),
    ).fetchone()
    next_ver = (prev[0] if prev else 0) + 1
    conn.execute(
        """INSERT INTO pack_ledger_projections (
               account_id, projection_version, rule_version, baseline_pity_count,
               pity_count, pity_remaining, post_baseline_actual_opened,
               post_baseline_eligible_opened, post_baseline_excluded_opened,
               pending_review_count, has_pending_blocking_sequence, over_pity_anomaly,
               breakdown_json, hits_json, cursor_last_event_id, cursor_last_opening_id, updated_at_utc
           ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, 0, 0, 0, 0, '{}', ?, ?, ?, '2026-12-30T10:10:00Z')
           ON CONFLICT(account_id) DO UPDATE SET
               projection_version = excluded.projection_version,
               pity_count = excluded.pity_count,
               pity_remaining = excluded.pity_remaining,
               post_baseline_actual_opened = excluded.post_baseline_actual_opened,
               post_baseline_eligible_opened = excluded.post_baseline_eligible_opened,
               hits_json = excluded.hits_json,
               cursor_last_event_id = excluded.cursor_last_event_id,
               cursor_last_opening_id = excluded.cursor_last_opening_id""",
        (
            account_id,
            next_ver,
            DEFAULT_RULE_VERSION,
            pity,
            max(0, PITY_THRESHOLD - pity),
            actual_total,
            actual_total,
            json.dumps(hits),
            events[-1]["id"] if events else None,
            events[-1]["opening_id"] if events else None,
        ),
    )
    return {"projection_version": next_ver, "pity_count": pity, "hits": hits, "actual_opened": actual_total}


def load_projection(conn: sqlite3.Connection, account_id: str) -> dict:
    r = conn.execute(
        "SELECT projection_version, pity_count, hits_json, post_baseline_actual_opened FROM pack_ledger_projections WHERE account_id = ?",
        (account_id,),
    ).fetchone()
    return {
        "projection_version": r[0],
        "pity_count": r[1],
        "hits": json.loads(r[2]),
        "actual_opened": r[3],
    }


def record_opening(conn: sqlite3.Connection, inp: dict) -> tuple[str, dict, dict]:
    # Validation first (never bypassed by hash)
    acct = inp["account_id"].strip()
    oid = inp["opening_id"].strip()
    if not acct or acct.lower() == "default":
        raise ValueError("InvalidAccount")
    if not oid:
        raise ValueError("InvalidOpeningId")
    raw_ts = inp["opened_at_utc"].strip()
    if not raw_ts:
        raise ValueError("InvalidInput: empty timestamp")
    if inp["signal_kind"] == "audioOnly":
        raise ValueError("AudioOnlyCannotCount")
    if inp["actual_opened"] < 0 or inp["actual_opened"] > MAX_ACTUAL_OPENED_PER_EVENT:
        raise ValueError("InvalidInput: actual_opened out of range")

    linked_norm = normalize_optional_id(inp.get("linked_opening_id"))
    norm_in = try_normalize(raw_ts)

    row = conn.execute(
        "SELECT opened_at_utc, linked_opening_id, payload_hash, revision FROM pack_opening_events WHERE account_id = ? AND opening_id = ?",
        (acct, oid),
    ).fetchone()

    def hash_for(ts: str, linked: str | None) -> str:
        return rust_canonical_payload_hash(
            session_id=inp["session_id"].strip(),
            sequence_in_session=inp["sequence_in_session"],
            opened_at_utc=ts,
            monotonic_ms=inp["monotonic_ms"],
            signal_kind=inp["signal_kind"],
            source=inp["source"],
            pack_kind=inp["pack_kind"],
            actual_opened=inp["actual_opened"],
            heirloom_reward=inp["heirloom_reward"],
            linked_opening_id=linked,
            audio_anchor_ids=inp["audio_anchor_ids"],
            slots=inp["slots"],
            confidence=inp["confidence"],
            status=inp["status"],
            rule_version=inp["rule_version"],
            evidence_summary=inp["evidence_summary"].strip(),
        )

    if row is not None:
        ex_ts, ex_linked, ex_hash, ex_rev = row
        ex_linked_norm = normalize_optional_id(ex_linked)
        matched = False
        if norm_in is not None:
            if ex_hash == hash_for(norm_in, linked_norm):
                matched = True
            elif ex_linked_norm == linked_norm:
                norm_ex = try_normalize(ex_ts)
                if norm_ex is not None and norm_ex == norm_in:
                    matched = hash_for(ex_ts, ex_linked) == ex_hash
        else:
            if try_normalize(ex_ts) is None and ex_ts.strip() == raw_ts:
                if ex_linked_norm == linked_norm:
                    matched = hash_for(ex_ts, ex_linked) == ex_hash
            else:
                raise ValueError(f"InvalidInput: invalid opened_at_utc: {raw_ts}")

        if matched:
            return ("IdempotentReplay", {"opened_at_utc": ex_ts, "payload_hash": ex_hash, "revision": ex_rev}, load_projection(conn, acct))
        raise RuntimeError(f"OpeningConflict(revision={ex_rev})")

    if norm_in is None:
        raise ValueError(f"InvalidInput: invalid opened_at_utc: {raw_ts}")

    payload_hash = hash_for(norm_in, linked_norm)
    conn.execute(
        """INSERT INTO pack_opening_events (
               account_id, opening_id, session_id, sequence_in_session, opened_at_utc, monotonic_ms,
               signal_kind, source, pack_kind, actual_opened, effective_counted, heirloom_reward,
               linked_opening_id, audio_anchors_json, slots_json, confidence, status, rule_version,
               evidence_summary, payload_hash, revision, created_at_utc, updated_at_utc
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '2026-12-30T10:10:00Z', '2026-12-30T10:10:00Z')""",
        (
            acct,
            oid,
            inp["session_id"].strip(),
            inp["sequence_in_session"],
            norm_in,
            inp["monotonic_ms"],
            inp["signal_kind"],
            inp["source"],
            inp["pack_kind"],
            inp["actual_opened"],
            inp["heirloom_reward"],
            linked_norm,
            json.dumps(inp["audio_anchor_ids"]),
            json.dumps(inp["slots"]),
            inp["confidence"],
            inp["status"],
            inp["rule_version"],
            inp["evidence_summary"].strip(),
            payload_hash,
        ),
    )
    proj = replay_projection(conn, acct)
    conn.commit()
    return ("Inserted", {"opened_at_utc": norm_in, "payload_hash": payload_hash, "revision": 1}, proj)


def correct_opening(conn: sqlite3.Connection, acct: str, oid: str, patch: dict) -> tuple[dict, dict]:
    ev = [e for e in load_events(conn, acct) if e["opening_id"] == oid][0]
    if ev["revision"] != patch["expected_revision"]:
        raise RuntimeError("RevisionConflict")
    if patch.get("opened_at_utc") is not None:
        next_ts = normalize_opened_at_utc(patch["opened_at_utc"])
    else:
        next_ts = try_normalize(ev["opened_at_utc"]) or ev["opened_at_utc"].strip()
    next_source = patch.get("source", ev["source"])
    next_status = patch.get("status", ev["status"])
    next_rev = ev["revision"] + 1
    next_hash = rust_canonical_payload_hash(
        session_id=ev["session_id"],
        sequence_in_session=ev["sequence_in_session"],
        opened_at_utc=next_ts,
        monotonic_ms=ev["monotonic_ms"],
        signal_kind=ev["signal_kind"],
        source=next_source,
        pack_kind=ev["pack_kind"],
        actual_opened=ev["actual_opened"],
        heirloom_reward=ev["heirloom_reward"],
        linked_opening_id=normalize_optional_id(ev["linked_opening_id"]),
        audio_anchor_ids=json.loads(ev["audio_anchors_json"]),
        slots=json.loads(ev["slots_json"]),
        confidence=ev["confidence"],
        status=next_status,
        rule_version=ev["rule_version"],
        evidence_summary=ev["evidence_summary"],
    )
    conn.execute(
        "UPDATE pack_opening_events SET opened_at_utc=?, source=?, status=?, payload_hash=?, revision=? WHERE account_id=? AND opening_id=?",
        (next_ts, next_source, next_status, next_hash, next_rev, acct, oid),
    )
    proj = replay_projection(conn, acct)
    conn.commit()
    return ({"opened_at_utc": next_ts, "source": next_source, "status": next_status, "revision": next_rev}, proj)


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    schema_sql = extract_schema_sql(repo_root / "src-tauri" / "src" / "pack_ledger.rs")
    acct = "acct-legacy-v10"

    def mk(oid: str, ts: str, seq: int, source: str, reward: str = "none", linked: str | None = None) -> dict:
        return {
            "account_id": acct,
            "opening_id": oid,
            "session_id": "sess-1",
            "sequence_in_session": seq,
            "opened_at_utc": ts,
            "monotonic_ms": seq * 1000,
            "signal_kind": "visualConfirmed",
            "source": source,
            "pack_kind": "standardApex",
            "actual_opened": 1,
            "heirloom_reward": reward,
            "linked_opening_id": linked,
            "audio_anchor_ids": [f"aud-{seq}"],
            "slots": [],
            "confidence": 0.95,
            "status": "confirmed",
            "rule_version": DEFAULT_RULE_VERSION,
            "evidence_summary": f"opening {oid}",
        }

    legacy_z = mk("op-legacy-z", "2026-12-30T10:00:00Z", 1, "level", linked="   ")
    legacy_tz = mk("op-legacy-tz", "2026-12-30T18:05:00+08:00", 2, "purchased")
    legacy_non_rfc = mk("op-legacy-non-rfc", "2026-12-30 09:50:00", 0, "battlePass")

    legacy_z_hash = rust_canonical_payload_hash(
        session_id="sess-1", sequence_in_session=1, opened_at_utc="2026-12-30T10:00:00Z",
        monotonic_ms=1000, signal_kind="visualConfirmed", source="level", pack_kind="standardApex",
        actual_opened=1, heirloom_reward="none", linked_opening_id="", audio_anchor_ids=["aud-1"],
        slots=[], confidence=0.95, status="confirmed", rule_version=DEFAULT_RULE_VERSION,
        evidence_summary="opening op-legacy-z",
    )
    legacy_tz_hash = rust_canonical_payload_hash(
        session_id="sess-1", sequence_in_session=2, opened_at_utc="2026-12-30T18:05:00+08:00",
        monotonic_ms=2000, signal_kind="visualConfirmed", source="purchased", pack_kind="standardApex",
        actual_opened=1, heirloom_reward="none", linked_opening_id=None, audio_anchor_ids=["aud-2"],
        slots=[], confidence=0.95, status="confirmed", rule_version=DEFAULT_RULE_VERSION,
        evidence_summary="opening op-legacy-tz",
    )
    legacy_non_rfc_hash = rust_canonical_payload_hash(
        session_id="sess-1", sequence_in_session=0, opened_at_utc="2026-12-30 09:50:00",
        monotonic_ms=0, signal_kind="visualConfirmed", source="battlePass", pack_kind="standardApex",
        actual_opened=1, heirloom_reward="none", linked_opening_id=None, audio_anchor_ids=["aud-0"],
        slots=[], confidence=0.95, status="confirmed", rule_version=DEFAULT_RULE_VERSION,
        evidence_summary="opening op-legacy-non-rfc",
    )

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "legacy_v10_fixture.sqlite3"
        # Phase 1: create on-disk 10th-candidate DB and close
        conn = sqlite3.connect(db_path)
        conn.executescript(schema_sql)
        for ev, raw_ts, raw_linked, h in [
            (legacy_z, "2026-12-30T10:00:00Z", "", legacy_z_hash),
            (legacy_tz, "2026-12-30T18:05:00+08:00", None, legacy_tz_hash),
            (legacy_non_rfc, "2026-12-30 09:50:00", None, legacy_non_rfc_hash),
        ]:
            conn.execute(
                """INSERT INTO pack_opening_events (
                       account_id, opening_id, session_id, sequence_in_session, opened_at_utc, monotonic_ms,
                       signal_kind, source, pack_kind, actual_opened, effective_counted, heirloom_reward,
                       linked_opening_id, audio_anchors_json, slots_json, confidence, status, rule_version,
                       evidence_summary, payload_hash, revision, created_at_utc, updated_at_utc
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '2026-12-30T10:10:00Z', '2026-12-30T10:10:00Z')""",
                (
                    acct, ev["opening_id"], ev["session_id"], ev["sequence_in_session"], raw_ts,
                    ev["monotonic_ms"], ev["signal_kind"], ev["source"], ev["pack_kind"],
                    ev["actual_opened"], ev["heirloom_reward"], raw_linked,
                    json.dumps(ev["audio_anchor_ids"]), "[]", ev["confidence"], ev["status"],
                    DEFAULT_RULE_VERSION, ev["evidence_summary"], h,
                ),
            )
        replay_projection(conn, acct)
        conn.commit()
        conn.close()

        # Phase 2: reopen from disk and run all 7 checks
        conn = sqlite3.connect(db_path)
        before_proj = load_projection(conn, acct)
        before_rows = conn.execute("SELECT COUNT(*) FROM pack_opening_events WHERE account_id=?", (acct,)).fetchone()[0]
        assert before_proj["pity_count"] == 3
        assert before_rows == 3
        v0 = before_proj["projection_version"]

        # 1. Raw replay
        out1, ev1, p1 = record_opening(conn, legacy_z)
        assert out1 == "IdempotentReplay"
        assert ev1["opened_at_utc"] == "2026-12-30T10:00:00Z"
        assert ev1["payload_hash"] == legacy_z_hash
        assert p1["projection_version"] == v0 and p1["pity_count"] == 3

        # 2. Equivalent TZ / fractional replay
        out2, ev2, p2 = record_opening(conn, {**legacy_z, "opened_at_utc": "2026-12-30T18:00:00+08:00", "linked_opening_id": None})
        assert out2 == "IdempotentReplay" and ev2["payload_hash"] == legacy_z_hash and p2["projection_version"] == v0
        out3, ev3, p3 = record_opening(conn, {**legacy_tz, "opened_at_utc": "2026-12-30T10:05:00.000Z"})
        assert out3 == "IdempotentReplay" and ev3["payload_hash"] == legacy_tz_hash and p3["projection_version"] == v0

        # 3. True different-payload conflict
        for bad in [
            {**legacy_z, "opened_at_utc": "2026-12-30T18:00:00+08:00", "source": "event"},
            {**legacy_tz, "opened_at_utc": "2026-12-30T10:05:01Z"},
        ]:
            try:
                record_opening(conn, bad)
                raise AssertionError("expected OpeningConflict")
            except RuntimeError as e:
                assert "OpeningConflict" in str(e)

        # 4. Validation-first (not bypassed)
        for bad in [
            {**legacy_z, "actual_opened": MAX_ACTUAL_OPENED_PER_EVENT + 1},
            {**legacy_z, "signal_kind": "audioOnly"},
        ]:
            try:
                record_opening(conn, bad)
                raise AssertionError("expected validation error")
            except ValueError:
                pass

        # 5. Legacy non-RFC3339 row: raw replay OK, conflict detected, new non-RFC rejected
        out5, ev5, p5 = record_opening(conn, legacy_non_rfc)
        assert out5 == "IdempotentReplay" and ev5["opened_at_utc"] == "2026-12-30 09:50:00" and ev5["payload_hash"] == legacy_non_rfc_hash and p5["projection_version"] == v0
        try:
            record_opening(conn, {**legacy_non_rfc, "source": "purchased"})
            raise AssertionError("expected OpeningConflict")
        except RuntimeError as e:
            assert "OpeningConflict" in str(e)
        try:
            record_opening(conn, mk("op-new-bad", "2026-12-30 09:55:00", 5, "level"))
            raise AssertionError("expected InvalidInput")
        except ValueError:
            pass

        # Verify zero mutation on SQLite rows before new insert
        assert conn.execute("SELECT COUNT(*) FROM pack_opening_events WHERE account_id=?", (acct,)).fetchone()[0] == 3
        assert conn.execute("SELECT opened_at_utc, payload_hash, linked_opening_id FROM pack_opening_events WHERE opening_id='op-legacy-z'").fetchone() == (
            "2026-12-30T10:00:00Z", legacy_z_hash, ""
        )

        # 6. Mixed cross-TZ + same-instant sequence ordering
        out6, _, p6 = record_opening(conn, mk("op-new-shards-seq1", "2026-12-30T10:05:00.000Z", 1, "purchased", reward="confirmedNormalPackShards"))
        assert out6 == "Inserted"
        assert [e["opening_id"] for e in load_events(conn, acct)] == [
            "op-legacy-non-rfc", "op-legacy-z", "op-new-shards-seq1", "op-legacy-tz"
        ]
        assert p6["hits"][0]["pack_number_in_cycle"] == 3 and p6["pity_count"] == 1

        # 7. Explicit correction on both legacy RFC3339 and legacy non-RFC3339 rows
        cz, pz = correct_opening(conn, acct, "op-legacy-z", {"expected_revision": 1, "status": "rejected"})
        assert cz["revision"] == 2 and pz["hits"][0]["pack_number_in_cycle"] == 2 and pz["pity_count"] == 1
        cnr, _ = correct_opening(conn, acct, "op-legacy-non-rfc", {"expected_revision": 1, "source": "purchased"})
        assert cnr["revision"] == 2 and cnr["opened_at_utc"] == "2026-12-30 09:50:00"
        conn.close()

    print("PASS: offline SQLite 10th-candidate legacy compatibility simulation (7/7 checks)")


if __name__ == "__main__":
    main()
