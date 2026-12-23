"""Refresh the Year 6 Champs APAC South snapshot from EEC Pro Hub."""
import html
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urlencode

OUT = Path(__file__).resolve().parents[1] / 'src/data/apacScrims.json'
BASE = 'https://eternalesports.club'
SEASON = 5684
REGION = 'apacsouth'


def fetch(path, **params):
    url = BASE + path + ('?' + urlencode(params) if params else '')
    return subprocess.check_output(['curl', '--compressed', '--retry', '2', '--max-time', '30',
                                    '-fsSL', url], text=True)


def parse_scores(page, names):
    rows = re.findall(r'tabular-nums leading-none">(\d+)</span>.*?text-\[28px\] leading-none">(\d+)</span>.*?font-semibold text-white">([^<]+)', page)
    if not 15 <= len(rows) <= 20 or [int(r[0]) for r in rows] != list(range(1,len(rows)+1)):
        raise ValueError('Incomplete EEC standings')
    return [dict(rank=int(rank),points=int(points),name=html.unescape(name))
            for rank,points,name in rows if html.unescape(name) in names]


def refresh():
    previous = json.loads(OUT.read_text())
    results = {r['url']:r for r in previous['results']}
    board = json.loads(fetch('/api/team/',region=REGION,date='null',seasonId=SEASON))
    teams = [dict(name=t['teamName'],avg=round(t['score'],2),games=t['gamesPlayed']) for t in board if t['gamesPlayed'] and t['score'] is not None]
    names = {t['name'] for t in teams}
    if not names or not names.issuperset(t['name'] for t in previous['teams']):
        raise ValueError('Roster changed or missing; keep snapshot for review')
    keys = json.loads(fetch('/api/lobby',seasonId=SEASON))['keys']
    games = json.loads(fetch('/api/lobby',keys=json.dumps(keys,separators=(',',':')),region=REGION,seasonId=SEASON))
    games = sorted((g for g in games if g['numMatches']), key=lambda g:g['time'], reverse=True)
    if not games:
        raise ValueError('Missing lobby data')
    for i,g in enumerate(games):
        path = '/lobbies/' + g['lobbyID'] + '/' + g['tag']
        if not re.fullmatch(r'/lobbies/\d+/[a-f0-9]+', path):
            raise ValueError('Unexpected EEC lobby key')
        url = BASE + path
        old = results.get(url)
        if old and i >= 2 and old['games'] == g['numMatches'] and teams == previous['teams']:
            continue
        scores = parse_scores(fetch(path), names)
        if old and not {s['name'] for s in scores}.issuperset(s['name'] for s in old['scores']):
            raise ValueError('Incomplete score update')
        if scores:
            results[url] = dict(time=g['time'],label=g['alias'] or g['name'],games=g['numMatches'],url=url,scores=scores)
    data = dict(teams=teams,results=sorted(results.values(), key=lambda r:r['time'], reverse=True))
    if data != previous:
        OUT.write_text(json.dumps(data,indent=2))
    print(len(teams),'teams,',len(results),'blocks')


if __name__ == '__main__':
    refresh()
