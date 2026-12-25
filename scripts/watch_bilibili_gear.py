#!/usr/bin/env python3
"""Monitor Bilibili bios & recent dynamics of curated players for gear/setting changes.

Purely read-only public endpoint polling with polite delays.
Stores only SHA-256 hashes & public post IDs in presets/.gear_watch_state.json.
Never modifies presets/players.json directly; outputs a Markdown report so GitHub Actions
can open a deduplicated Issue for quick human review.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLAYERS_PATH = ROOT / "presets" / "players.json"
STATE_PATH = ROOT / "presets" / ".gear_watch_state.json"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
GEAR_RE = re.compile(
    r"(鼠标|鼠标垫|脚贴|键盘|耳机|显示器|外设|手柄|灵敏度|分辨率|启动项|换了|新买|"
    r"(?i:\b(?:dpi|sens|fov|hz|polling|wooting|finalmouse|viper|superlight|zowie|artisan|m10s)\b))"
)


def sha256_short(text: str) -> str:
    return hashlib.sha256(text.strip().encode("utf-8")).hexdigest()[:16]


def fetch_json(url: str, referer: str = "https://space.bilibili.com/") -> dict:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Referer": referer,
            "Accept": "application/json, text/plain, */*",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_bio(uid: str) -> str | None:
    try:
        data = fetch_json(f"https://api.bilibili.com/x/web-interface/card?mid={uid}")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"[WARN] card API failed for {uid}: {exc}", file=sys.stderr)
        return None
    if data.get("code") != 0:
        print(f"[WARN] card API code={data.get('code')} for {uid}: {data.get('message')}", file=sys.stderr)
        return None
    return str(((data.get("data") or {}).get("card") or {}).get("sign") or "").strip()


def fetch_recent_dynamics(uid: str) -> list[dict] | None:
    try:
        data = fetch_json(
            f"https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid={uid}",
            referer=f"https://space.bilibili.com/{uid}/dynamic",
        )
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"[WARN] dynamic API failed for {uid}: {exc}", file=sys.stderr)
        return None
    if data.get("code") != 0:
        # Bilibili risk control (-352 / 412) should warn gracefully without failing CI.
        print(f"[WARN] dynamic API code={data.get('code')} for {uid}: {data.get('message')}", file=sys.stderr)
        return None
    items = (data.get("data") or {}).get("items") or []
    results: list[dict] = []
    for item in items[:8]:
        dyn_id = str(item.get("id_str") or "").strip()
        if not dyn_id:
            continue
        mod = (item.get("modules") or {}).get("module_dynamic") or {}
        desc = str((mod.get("desc") or {}).get("text") or "").strip()
        major = mod.get("major") or {}
        opus_title = str(((major.get("opus") or {}).get("title")) or "").strip()
        opus_sum = str((((major.get("opus") or {}).get("summary") or {}).get("text")) or "").strip()
        archive_title = str(((major.get("archive") or {}).get("title")) or "").strip()
        archive_desc = str(((major.get("archive") or {}).get("desc")) or "").strip()
        text = " ".join(part for part in (desc, opus_title, opus_sum, archive_title, archive_desc) if part)
        if text:
            results.append({"id": dyn_id, "text": text})
    return results


def fetch_pinned_opus(opus_id: str) -> str | None:
    try:
        data = fetch_json(
            f"https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?id={opus_id}&features=itemOpusStyle",
            referer=f"https://www.bilibili.com/opus/{opus_id}",
        )
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        print(f"[WARN] opus detail failed for {opus_id}: {exc}", file=sys.stderr)
        return None
    if data.get("code") != 0:
        print(f"[WARN] opus API code={data.get('code')} for {opus_id}: {data.get('message')}", file=sys.stderr)
        return None
    mod = ((data.get("data") or {}).get("item") or {}).get("modules", {}).get("module_dynamic", {})
    desc = str((mod.get("desc") or {}).get("text") or "").strip()
    opus = str((((mod.get("major") or {}).get("opus") or {}).get("summary") or {}).get("text") or "").strip()
    return desc or opus or None


def extract_opus_id(url: str) -> str:
    m = re.search(r"/opus/(\d+)", url or "")
    return m.group(1) if m else ""


def snippet(text: str, limit: int = 180) -> str:
    clean = re.sub(r"\s+", " ", text).strip()
    return clean if len(clean) <= limit else clean[:limit] + "…"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="Do not update state file")
    ap.add_argument("--report-initial", action="store_true", help="Also emit matches during first bootstrap")
    ap.add_argument("--report-file", default="", help="Write Markdown report here when changes are found")
    args = ap.parse_args()

    players = json.loads(PLAYERS_PATH.read_text(encoding="utf-8"))
    targets = [p for p in players if (p.get("links") or {}).get("bilibiliUid")]
    print(f"Monitoring {len(targets)} Bilibili players...")

    state: dict = {}
    is_bootstrap = True
    if STATE_PATH.exists():
        try:
            state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
            is_bootstrap = False
        except json.JSONDecodeError:
            state = {}

    next_state = dict(state.get("players") or {})
    alerts: list[dict] = []
    ok_bios = 0
    ok_dyns = 0

    for idx, p in enumerate(targets):
        if idx > 0:
            time.sleep(2.0)
        pid = str(p.get("id") or "")
        name = str(p.get("name") or pid)
        uid = str(p["links"]["bilibiliUid"]).strip()
        prev = dict(next_state.get(uid) or {})
        seen_dyn_ids = set(prev.get("seenGearDynIds") or [])

        bio = fetch_bio(uid)
        if bio is not None:
            ok_bios += 1
            bio_hash = sha256_short(bio)
            if prev.get("bioHash") and bio_hash != prev["bioHash"] and GEAR_RE.search(bio):
                alerts.append(
                    {
                        "player": name,
                        "id": pid,
                        "uid": uid,
                        "kind": "简介变更",
                        "url": f"https://space.bilibili.com/{uid}",
                        "snippet": snippet(bio),
                    }
                )
            prev["bioHash"] = bio_hash

        opus_id = extract_opus_id(str(p.get("sourceUrl") or ""))
        if opus_id:
            time.sleep(1.0)
            opus_text = fetch_pinned_opus(opus_id)
            if opus_text is not None:
                opus_hash = sha256_short(opus_text)
                if prev.get("opusHash") and opus_hash != prev["opusHash"] and GEAR_RE.search(opus_text):
                    alerts.append(
                        {
                            "player": name,
                            "id": pid,
                            "uid": uid,
                            "kind": "置顶动态变更",
                            "url": f"https://www.bilibili.com/opus/{opus_id}",
                            "snippet": snippet(opus_text),
                        }
                    )
                prev["opusHash"] = opus_hash

        time.sleep(1.0)
        dyns = fetch_recent_dynamics(uid)
        if dyns is not None:
            ok_dyns += 1
            for d in dyns:
                if not GEAR_RE.search(d["text"]):
                    continue
                if d["id"] in seen_dyn_ids:
                    continue
                seen_dyn_ids.add(d["id"])
                if not is_bootstrap or args.report_initial:
                    alerts.append(
                        {
                            "player": name,
                            "id": pid,
                            "uid": uid,
                            "kind": "新动态命中外设关键词",
                            "url": f"https://www.bilibili.com/opus/{d['id']}",
                            "snippet": snippet(d["text"]),
                        }
                    )
            prev["seenGearDynIds"] = sorted(seen_dyn_ids)[-40:]

        next_state[uid] = prev

    print(f"Done. bio_ok={ok_bios}/{len(targets)} dyn_ok={ok_dyns}/{len(targets)} alerts={len(alerts)}")

    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    new_payload = {
        "updatedAt": now.strftime("%Y-%m-%d %H:%M:%S +08:00"),
        "players": next_state,
    }

    if alerts:
        lines = [
            f"### B站选手外设/参数变更提醒（{now.strftime('%Y-%m-%d')}）",
            "",
            "以下已收录选手的 B站简介、置顶动态或最新动态命中了外设/设置关键词变化，请人工核对后按需更新 `presets/players.json`：",
            "",
        ]
        for a in alerts:
            lines.append(f"- **{a['player']}** (`{a['id']}`) · {a['kind']}：[查看原文]({a['url']})")
            lines.append(f"  > {a['snippet']}")
        report = "\n".join(lines) + "\n"
        print("\n" + report)
        report_file = args.report_file or os.environ.get("GEAR_WATCH_REPORT", "")
        if report_file:
            Path(report_file).write_text(report, encoding="utf-8")

    if not args.dry_run:
        # Compare ignoring updatedAt so git stays clean when nothing changed.
        if (state.get("players") or {}) != next_state:
            STATE_PATH.write_text(json.dumps(new_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"[UPDATED] {STATE_PATH}")
        else:
            print("[OK] Snapshot unchanged.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
