#!/usr/bin/env python3
"""새 판 알림 — 알아채기(probe) 결과를 사이트가 쓰는 판과 견주어, 새 자료가 나왔으면 GitHub 이슈를 연다(이현준님께 메일).

왜: probe는 지난주 결과와만 견줘 '새 판' 표시가 그 주에만 뜨고, 따로 알림이 없다(12-02 확인 — 상가정보 2026Q3판이
    10-30에 나왔는데 사이트는 12-03까지 2026Q2판이었다). 사이트가 쓰는 판과 견주면 일을 마칠 때까지 알림이 남는다.
무엇: 사이트 자료 판(web/public/data/latest.json → manifest.json)과 견준다.
  - 상가정보: 판 이름 끝 날짜(YYYYMMDD)가 사이트 분기(manifest snapshot)의 끝날보다 뒤면
  - 상권분석서비스: 서울 OpenAPI 추정매출의 가장 최근 분기가 사이트가 배운 매출 기간(manifest sales)의 끝보다 뒤면
  - OpenStreetMap: 사이트 판(sources의 as_of)이 180일 넘게 묵었으면 — 길은 수시로 바뀌지만 반년에 한 번이면 충분(마스터플랜 W7.9)
  - SGIS 격자 통계: manifest에 판이 없어 지난주와 판 이름이 달라졌을 때만
  - 알아채기 문제: 상가정보 · 상권분석의 판을 두 주 내리 못 읽었으면 — 두 번 다 사이트에 닿지도 못했으면(시간 초과 등)
    '해외 서버에서 안 열림'으로, 그 밖에는 '주소나 형식이 바뀌었을 수 있음'으로 적는다
  제목이 같은 이슈가 이미 있으면(닫힌 것 포함 — '알아채기 문제'는 열린 것만 본다) 다시 열지 않는다.
  건물(GIS건물통합정보)은 다달이 바뀌고 손으로 받는 자료라(W7.9) 알리지 않는다.
표준 라이브러리만 쓴다. 이슈는 GitHub REST API로(토큰은 GH_TOKEN 또는 GITHUB_TOKEN).

    python3 pipeline/probe_notice.py --probe <out>/latest.json [--prev <지난결과>/latest.json] --site web/public/data [--open-issues] [--dry-run] [--test-notice]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
LABEL = '알아채기'
OSM_DAYS = 180
SANGGA_PAGE = 'https://www.data.go.kr/data/15083033/fileData.do'
FOOT = '\n\n---\n매주 월요일 알아채기(`.github/workflows/probe.yml` · `pipeline/probe_notice.py`)가 연 이슈예요. 일을 마치면 닫아 주세요 — 같은 제목으로는 다시 열지 않아요.'
# '알아채기 문제'는 열린 이슈만 보고 겹침을 가린다(only_open) — 풀리지 않은 채 닫으면 다음 주에 다시 열린다. 위 글('다시 열지 않아요')을 붙이면 틀린 말이 된다
FOOT_PROBLEM = '\n\n---\n매주 월요일 알아채기(`.github/workflows/probe.yml` · `pipeline/probe_notice.py`)가 연 이슈예요. 문제가 풀리면 닫아 주세요 — 풀리지 않았는데 닫으면 다음 주에 같은 제목으로 다시 열려요.'


@dataclass
class Notice:
    key: str
    title: str
    body: str
    only_open: bool = False  # True면 열린 이슈만 보고 겹침을 가린다 (문제가 고쳐진 뒤 다시 생기면 다시 알린다)


# ── 판 읽기 ──────────────────────────────────────────────

QRE = re.compile(r'^(\d{4})Q([1-4])$')


def q_tuple(q: str) -> tuple[int, int] | None:
    m = QRE.match(q.strip()) if q else None
    return (int(m.group(1)), int(m.group(2))) if m else None


def q_end(q: str) -> date | None:
    t = q_tuple(q)
    if not t:
        return None
    y, n = t
    return date(y, n * 3, (31, 30, 30, 31)[n - 1])


def api_quarter(code: str | None) -> str | None:
    """서울 OpenAPI 분기 코드 '20263' → '2026Q3'"""
    m = re.fullmatch(r'(\d{4})([1-4])', str(code or ''))
    return f'{m.group(1)}Q{m.group(2)}' if m else None


def file_date(alt: str | None) -> date | None:
    """공공데이터포털 판 이름 끝 날짜 '…_20260930' → 2026-09-30"""
    m = re.search(r'_(\d{8})$', alt or '')
    if not m:
        return None
    try:
        return datetime.strptime(m.group(1), '%Y%m%d').date()
    except ValueError:
        return None


def quarter_of_date(d: date) -> str | None:
    """분기 끝(3·6·9·12월 말) 날짜만 분기로 — 적재 스크립트(scripts/ingest_sangga.py)도 분기 끝 판만 넣는다"""
    return f'{d.year}Q{d.month // 3}' if d.month % 3 == 0 and d.day >= 28 else None


def site_info(site_dir: Path) -> dict:
    """사이트 자료 판의 manifest에서 견줄 값 — 못 읽는 값은 None (규칙 하나만 건너뛴다)"""
    ver = json.loads((site_dir / 'latest.json').read_text(encoding='utf-8'))['ver']
    m = json.loads((site_dir / ver / 'manifest.json').read_text(encoding='utf-8'))
    sales = str(m.get('sales') or '')
    osm = next((s.get('as_of') for s in m.get('sources', []) if 'OpenStreetMap' in str(s.get('name', ''))), None)
    try:
        osm_d = date.fromisoformat(str(osm)) if osm else None
    except ValueError:
        osm_d = None
    return {
        'ver': ver,
        'snapshot': m.get('snapshot') if q_tuple(str(m.get('snapshot') or '')) else None,
        'sales': sales or None,
        'sales_last': sales.split('~')[-1] if q_tuple(sales.split('~')[-1]) else None,
        'osm': osm_d,
    }


# ── 규칙 ────────────────────────────────────────────────

def _by_id(doc: dict | None) -> dict:
    return {r['id']: r for r in (doc or {}).get('results', [])}


def _state(r: dict | None) -> str:
    if not r:
        return '결과 없음'
    code = r.get('status') if r.get('status') is not None else (r.get('error') or '').split(':')[0]
    return f"{r.get('state')} · {code}"


def _why_unread(pid: str, name: str, now_r: dict | None, prev_r: dict | None, res: dict) -> list[str]:
    """두 주 내리 판을 못 읽은 까닭에 맞는 말.
    두 번 다 사이트에 닿지도 못했으면(state 'down' — 시간 초과 · 연결 끊김) 주소가 바뀐 것이 아니라 길이 막힌 것일 수 있다:
    알아채기는 GitHub 서버(해외)에서 돌고, 2026-12에 공공데이터포털 · SGIS · 공정위가 세 주 내리 시간 초과였는데
    한국(이현준님 Mac)에서는 같은 주소가 바로 열렸다(판도 주소도 그대로 — 12-28 확인). 그때 이슈 글은 '주소나 형식이 바뀌었을 수 있어요'뿐이었다"""
    if (now_r or {}).get('state') == 'down' and (prev_r or {}).get('state') == 'down':
        also = [r.get('name', i) for i, r in res.items() if i != pid and r.get('state') == 'down']
        lines = ['- 두 번 모두 사이트에 닿지 못했어요(시간 초과 등). 알아채기는 GitHub 서버(해외)에서 도는데, 공공데이터포털 같은 자료 사이트는 '
                 '해외에서 한동안 열리지 않을 때가 있어요 — 주소나 형식은 그대로일 수 있어요.']
        if also:
            lines.append(f"- 이번에 함께 안 닿은 곳 {len(also)}곳: {' · '.join(also[:8])}" + (' …' if len(also) > 8 else ''))
        lines += ['- 이대로면 새 판이 나와도 이 알림(GitHub)은 오지 않아요.',
                  f'- 할 일: Claude에게 "{name} 새 판이 나왔는지 한국에서 확인해 주세요"라고 하면 Mac 브라우저로 같은 주소를 읽어 확인해요. '
                  '해외에서 다시 열릴 때까지 이 이슈는 열어 두세요. 다시 열렸는지는 `probe` 가지의 `probe/latest.md`에서 볼 수 있어요.']
        return lines
    return ['- 자료 사이트의 주소나 형식이 바뀌었을 수 있어요. 이대로면 새 판이 나와도 알림이 오지 않아요.',
            '- 할 일: Claude에게 "알아채기 문제 이슈 봐 주세요"라고 하면 돼요. 저절로 풀리면 이 이슈는 닫아 주세요.']


def build_notices(cur: dict, prev: dict | None, site: dict, today: date) -> list[Notice]:
    res, old = _by_id(cur), _by_id(prev)
    when = cur.get('checked_kst', '')
    head = f'매주 알아채기(probe)가 {when}에 찾았어요.\n\n'
    out: list[Notice] = []

    # 상가정보 — 분기마다. 사이트 분기 끝날보다 뒤 날짜의 판이면
    r = res.get('datagokr-sangga') or {}
    v = r.get('version') or {}
    d, end = file_date(v.get('alternateName')), q_end(site['snapshot'] or '')
    if d and end and d > end:
        q = quarter_of_date(d)
        lines = [f"- 새 판: `{v['alternateName']}` (공공데이터포털, {v.get('dateModified', '?')} 고침)",
                 f"- 사이트가 쓰는 판: 상가정보 {site['snapshot']} (자료 판 `{site['ver']}`)",
                 f'- 받는 곳: {SANGGA_PAGE} — 로그인 없이 받아요']
        if q:
            lines.append(f'- 할 일: zip을 `isohex/소상공인시장진흥공간_상가/`에 저장하고 Claude에게 "상가정보 {q} 넣어 주세요"라고 하면 돼요. '
                         '매출 수준 모형은 그대로 두고 가게 수만 다시 세며, 배포 전에 여쭤요.')
            title = f'새 자료: 상가정보 {q} ({d:%Y-%m-%d} 기준)'
        else:
            lines.append('- 분기 끝(3·6·9·12월 말) 판이 아니에요. 적재 스크립트(scripts/ingest_sangga.py)는 분기 끝 판만 넣어요 — '
                         '같은 분기의 분기 끝 판이 따로 있는지 먼저 보세요.')
            title = f'새 자료: 상가정보 {d:%Y-%m-%d} 기준 판 (분기 끝 판이 아님)'
        out.append(Notice(f'sangga:{d:%Y%m%d}', title, head + '\n'.join(lines) + FOOT))

    # 상권분석서비스 — 분기마다. 추정매출의 가장 최근 분기가 사이트가 배운 기간의 끝보다 뒤면
    r = res.get('seoul-api-sales') or {}
    q = api_quarter((r.get('version') or {}).get('latest_quarter'))
    last = site['sales_last']
    if q and last and q_tuple(q) > q_tuple(last):
        rows = (r.get('version') or {}).get('latest_quarter_rows')
        sq = api_quarter(((res.get('seoul-api-store') or {}).get('version') or {}).get('latest_quarter'))
        lines = [f"- 서울 OpenAPI 추정매출(상권)의 가장 최근 분기: {q}" + (f' ({rows:,}줄)' if isinstance(rows, int) else ''),
                 f"- 점포(상권)의 가장 최근 분기: {sq or '못 읽음'}",
                 f"- 사이트가 배운 매출 기간: {site['sales']} (자료 판 `{site['ver']}`)",
                 '- 받는 곳: 서울 열린데이터광장 — 상권분석서비스(추정매출-상권 · 점포-상권)',
                 '- 할 일: 매출 수준 모형을 다시 맞출지 정하세요. 계수는 연 1회 손으로 다시 맞추기로 했어요(마스터플랜 W7.9). '
                 f'다시 맞출 때는 Claude에게 "상권분석 {q}로 모형 다시 맞춰 주세요"라고 하면 돼요.']
        out.append(Notice(f'sales:{q}', f'새 자료: 상권분석서비스 {q} 매출', head + '\n'.join(lines) + FOOT))

    # OpenStreetMap — 반년에 한 번
    osm = site['osm']
    if osm and (today - osm).days > OSM_DAYS:
        lm = ((res.get('geofabrik-kr') or {}).get('version') or {}).get('last-modified')
        lines = [f"- 사이트의 이동 시간 그래프는 OpenStreetMap {osm:%Y-%m-%d} 판이에요({(today - osm).days}일 전, 자료 판 `{site['ver']}`).",
                 f"- Geofabrik 한국 파일 최근 고침: {lm or '못 읽음'}",
                 '- 길은 수시로 바뀌지만 반년에 한 번 바꾸면 충분해요(마스터플랜 W7.9). 급하지 않아요.',
                 '- 할 일: Claude에게 "OSM 길을 다시 받아 이동 시간 그래프를 새로 만들어 주세요"라고 하면 돼요.']
        out.append(Notice(f'osm:{osm:%Y%m%d}', f'다시 받을 때: OpenStreetMap 길 (사이트 판 {osm:%Y-%m-%d})',
                          f'알아채기(probe)가 {when}에 알려요.\n\n' + '\n'.join(lines) + FOOT))

    # SGIS 격자 통계 — manifest에 판이 없어 지난주와 판 이름이 달라졌을 때만
    a = ((res.get('datagokr-sgis-grid') or {}).get('version') or {}).get('alternateName')
    b = ((old.get('datagokr-sgis-grid') or {}).get('version') or {}).get('alternateName')
    if a and b and a != b:
        lines = [f'- 판 이름: `{b}` → `{a}`',
                 '- 쓰임: 종사자 1km 격자 — 매출 수준 모형의 재료',
                 '- 사이트 manifest에는 이 자료의 판이 적혀 있지 않아, 지난주와 판 이름이 달라졌을 때만 알려요.',
                 '- 할 일: 급하지 않아요. 연 1회 모형을 다시 맞출 때 함께 넣으면 돼요.']
        tail = file_date(a)
        out.append(Notice(f'sgis:{a}', f"새 자료: SGIS 격자 통계 ({f'{tail:%Y-%m-%d}' if tail else a})", head + '\n'.join(lines) + FOOT))

    # 알아채기 문제 — 견줄 판을 두 주 내리 못 읽음 (이대로면 새 판이 나와도 알림이 오지 않는다)
    readers = (('datagokr-sangga', lambda v: file_date(v.get('alternateName')), '상가정보'),
               ('seoul-api-sales', lambda v: api_quarter(v.get('latest_quarter')), '상권분석서비스 매출'))
    for pid, read, name in readers:
        now_r, prev_r = res.get(pid), old.get(pid)
        if prev is None or read((now_r or {}).get('version') or {}) or read((prev_r or {}).get('version') or {}):
            continue
        lines = [f'- 이번({when}): {_state(now_r)}' + (f" · {now_r['error']}" if now_r and now_r.get('error') else ''),
                 f"- 지난번({prev.get('checked_kst', '?')}): {_state(prev_r)}",
                 f"- 주소: {(now_r or prev_r or {}).get('url', '?')}",
                 *_why_unread(pid, name, now_r, prev_r, res)]
        out.append(Notice(f'broken:{pid}', f'알아채기 문제: {name} 판을 두 주 내리 못 읽음',
                          f'알아채기(probe)가 {name}의 판을 두 주 내리 읽지 못했어요.\n\n' + '\n'.join(lines) + FOOT_PROBLEM, only_open=True))
    return out


def to_open(notices: list[Notice], existing: dict[str, str]) -> list[Notice]:
    """existing: 제목 → 'open' · 'closed'. 같은 제목이 있으면 건너뛴다(only_open이면 열린 것만 본다)"""
    return [n for n in notices if not (existing.get(n.title) == 'open' or (existing.get(n.title) == 'closed' and not n.only_open))]


# ── GitHub REST ─────────────────────────────────────────

def api(method: str, path: str, token: str, body: dict | None = None) -> tuple[int, object]:
    req = urllib.request.Request(
        'https://api.github.com' + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json',
                 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'jeomji-probe-notice'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'null')


def existing_titles(repo: str, token: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for page in range(1, 11):
        code, items = api('GET', f'/repos/{repo}/issues?state=all&per_page=100&page={page}&labels={urllib.parse.quote(LABEL)}', token)
        if code != 200:
            raise SystemExit(f'이슈 목록을 못 읽음: {code} {items}')
        for it in items:
            if 'pull_request' not in it and out.get(it['title']) != 'open':
                out[it['title']] = it['state']
        if len(items) < 100:
            break
    return out


def open_issues(notices: list[Notice], repo: str, owner: str, token: str) -> list[str]:
    todo = to_open(notices, existing_titles(repo, token))
    if todo:
        code, res = api('POST', f'/repos/{repo}/labels', token,
                        {'name': LABEL, 'color': '5319e7', 'description': '매주 알아채기(probe)가 연 새 자료 알림'})
        if code not in (201, 422):  # 422 = 이미 있음
            raise SystemExit(f'라벨을 못 만듦: {code} {res}')
    made = []
    for n in todo:
        code, res = api('POST', f'/repos/{repo}/issues', token, {'title': n.title, 'body': n.body, 'labels': [LABEL], 'assignees': [owner]})
        if code != 201:
            raise SystemExit(f'이슈를 못 엶 ({n.title}): {code} {res}')
        made.append(f"#{res['number']} {n.title}")
    return made


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--probe', type=Path, required=True, help='이번 probe latest.json')
    ap.add_argument('--prev', type=Path, help='지난번 probe latest.json (없거나 비어 있어도 된다)')
    ap.add_argument('--site', type=Path, required=True, help='web/public/data')
    ap.add_argument('--today', help='시험용 — YYYY-MM-DD (기본: 오늘, 한국 시간)')
    ap.add_argument('--open-issues', action='store_true', help='GitHub 이슈를 연다 (GITHUB_REPOSITORY · GH_TOKEN 필요)')
    ap.add_argument('--dry-run', action='store_true', help='이슈를 열지 않고 무엇을 열지만 보인다')
    ap.add_argument('--test-notice', action='store_true', help='알림 시험 이슈 하나를 더한다 — 손으로 돌려 메일이 오는지 볼 때')
    a = ap.parse_args()

    cur = json.loads(a.probe.read_text(encoding='utf-8'))
    prev = None
    if a.prev and a.prev.exists() and a.prev.stat().st_size:
        try:
            prev = json.loads(a.prev.read_text(encoding='utf-8'))
        except json.JSONDecodeError:
            prev = None
    today = date.fromisoformat(a.today) if a.today else datetime.now(KST).date()
    site = site_info(a.site)
    missing = [k for k in ('snapshot', 'sales_last', 'osm') if not site[k]]
    notices = build_notices(cur, prev, site, today)
    if a.test_notice:
        notices.append(Notice('test', f'알림 시험: 알아채기 이슈가 메일로 오는지 ({today:%Y-%m-%d})',
                              '손으로 돌린 알림 시험이에요(probe 워크플로의 test_notice). 메일을 받으셨으면 이 이슈는 닫아 주세요.' + FOOT, only_open=True))

    print(f"사이트 판 {site['ver']} · 상가정보 {site['snapshot']} · 매출 {site['sales']} · OSM {site['osm']} → 알림 {len(notices)}개")
    for n in notices:
        print(f'  - {n.title}')
    made: list[str] = []
    if a.open_issues and notices and not a.dry_run:
        token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')
        repo, owner = os.environ.get('GITHUB_REPOSITORY'), os.environ.get('GITHUB_REPOSITORY_OWNER')
        if not (token and repo and owner):
            raise SystemExit('GH_TOKEN · GITHUB_REPOSITORY · GITHUB_REPOSITORY_OWNER가 있어야 이슈를 연다')
        made = open_issues(notices, repo, owner, token)
        print(f"새로 연 이슈 {len(made)}개" + ''.join(f'\n  {m}' for m in made))
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as f:
            f.write(f"\n## 새 판 알림\n\n알림 {len(notices)}개 · 새로 연 이슈 {len(made)}개\n"
                    + ''.join(f'\n- {n.title}' for n in notices) + '\n')
    if missing:  # 사이트 판의 형식이 바뀌어 견줄 값을 못 읽으면 그 규칙이 조용히 꺼진다 — 실패로 드러낸다
        print(f"사이트 manifest에서 못 읽은 값: {', '.join(missing)}", file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
