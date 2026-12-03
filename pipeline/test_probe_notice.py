#!/usr/bin/env python3
"""새 판 알림 규칙 시험 — python3 pipeline/test_probe_notice.py (표준 라이브러리만, probe 워크플로가 매번 돌린다)"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from probe_notice import (  # noqa: E402
    Notice, api_quarter, build_notices, file_date, q_end, quarter_of_date, site_info, to_open,
)

SITE = Path(__file__).resolve().parent.parent / 'web' / 'public' / 'data'


def probe(sangga='소상공인시장진흥공단_상가(상권)정보_20260930', sales='20262', store='20262',
          sgis='국가데이터처_SGIS 격자 통계 및 경계_20250630', when='2026-12-07 06:17 KST') -> dict:
    def r(pid, version, state='ok'):
        return {'id': pid, 'name': pid, 'url': f'https://example.test/{pid}', 'state': state, 'status': 200, 'version': version}
    return {'checked_kst': when, 'results': [
        r('datagokr-sangga', {'alternateName': sangga, 'dateModified': '2026-10-30'} if sangga else {}),
        r('seoul-api-sales', {'total': 1, 'latest_quarter': sales, 'latest_quarter_rows': 21133} if sales else {}),
        r('seoul-api-store', {'total': 1, 'latest_quarter': store} if store else {}),
        r('datagokr-sgis-grid', {'alternateName': sgis} if sgis else {}),
        r('geofabrik-kr', {'last-modified': 'Sun, 29 Nov 2026 07:21:17 GMT'}),
    ]}


BASE = {'ver': 'v3-20261203-4ebcdd5c', 'snapshot': '2026Q3', 'sales': '2025Q3~2026Q2', 'sales_last': '2026Q2', 'osm': date(2026, 10, 11)}
TODAY = date(2026, 12, 7)


def titles(cur, prev=None, site=BASE, today=TODAY):
    return [n.title for n in build_notices(cur, prev, site, today)]


class 읽기(unittest.TestCase):
    def test_날짜와_분기(self):
        self.assertEqual(file_date('…_20260930'), date(2026, 9, 30))
        self.assertIsNone(file_date('이름만'))
        self.assertIsNone(file_date('…_20261332'))
        self.assertEqual(quarter_of_date(date(2026, 12, 31)), '2026Q4')
        self.assertIsNone(quarter_of_date(date(2025, 10, 30)))  # 2025-10-30 공개분처럼 분기 끝이 아닌 판
        self.assertEqual(q_end('2026Q3'), date(2026, 9, 30))
        self.assertEqual(q_end('2024Q1'), date(2024, 3, 31))
        self.assertIsNone(q_end('2026-Q3'))
        self.assertEqual(api_quarter('20263'), '2026Q3')
        self.assertIsNone(api_quarter('20265'))

    def test_지금_사이트_판을_읽는다(self):
        # 사이트 판의 형식이 바뀌면 여기서 먼저 깨진다 (규칙이 조용히 꺼지지 않게)
        s = site_info(SITE)
        self.assertRegex(s['snapshot'], r'^\d{4}Q[1-4]$')
        self.assertRegex(s['sales_last'], r'^\d{4}Q[1-4]$')
        self.assertIsInstance(s['osm'], date)

    def test_가짜_사이트_판(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            (d / 'latest.json').write_text('{"ver":"v9"}', encoding='utf-8')
            (d / 'v9').mkdir()
            (d / 'v9' / 'manifest.json').write_text(json.dumps({'snapshot': '2027Q1', 'sales': '2026Q2~2027Q1', 'sources': [
                {'name': 'OpenStreetMap', 'as_of': '2027-01-02'}]}), encoding='utf-8')
            self.assertEqual(site_info(d), {'ver': 'v9', 'snapshot': '2027Q1', 'sales': '2026Q2~2027Q1', 'sales_last': '2027Q1', 'osm': date(2027, 1, 2)})
            (d / 'v9' / 'manifest.json').write_text(json.dumps({'snapshot': '2027-1', 'sales': '', 'sources': []}), encoding='utf-8')
            s = site_info(d)
            self.assertEqual([s['snapshot'], s['sales_last'], s['osm']], [None, None, None])


class 알림(unittest.TestCase):
    def test_지금은_알릴_것이_없다(self):
        self.assertEqual(titles(probe(), probe()), [])

    def test_상가정보_새_분기(self):
        n = build_notices(probe(sangga='소상공인시장진흥공단_상가(상권)정보_20261231'), probe(), BASE, TODAY)
        self.assertEqual([x.title for x in n], ['새 자료: 상가정보 2026Q4 (2026-12-31 기준)'])
        self.assertIn('상가정보 2026Q4 넣어 주세요', n[0].body)
        self.assertIn('v3-20261203-4ebcdd5c', n[0].body)
        self.assertFalse(n[0].only_open)

    def test_상가정보_분기_끝이_아닌_판(self):
        self.assertEqual(titles(probe(sangga='…_20261030')), ['새 자료: 상가정보 2026-10-30 기준 판 (분기 끝 판이 아님)'])
        self.assertEqual(titles(probe(sangga='…_20260815')), [])  # 사이트 판보다 앞

    def test_상권분석_새_분기(self):
        t = titles(probe(sales='20263', store='20263'))
        self.assertEqual(t, ['새 자료: 상권분석서비스 2026Q3 매출'])
        body = build_notices(probe(sales='20263', store=None), None, BASE, TODAY)[0].body
        self.assertIn('점포(상권)의 가장 최근 분기: 못 읽음', body)
        self.assertIn('21,133줄', body)
        self.assertEqual(titles(probe(sales='20262')), [])
        self.assertEqual(titles(probe(sales='20254')), [])

    def test_OSM은_반년(self):
        osm = BASE['osm']
        self.assertEqual(titles(probe(), today=osm + timedelta(days=180)), [])
        self.assertEqual(titles(probe(), today=osm + timedelta(days=181)), ['다시 받을 때: OpenStreetMap 길 (사이트 판 2026-10-11)'])

    def test_SGIS는_판_이름이_바뀔_때만(self):
        new = '국가데이터처_SGIS 격자 통계 및 경계_20260630'
        self.assertEqual(titles(probe(sgis=new), probe()), ['새 자료: SGIS 격자 통계 (2026-06-30)'])
        self.assertEqual(titles(probe(sgis=new), probe(sgis=new)), [])
        self.assertEqual(titles(probe(sgis=new), None), [])  # 처음 도는 주에는 견줄 것이 없다

    def test_두_주_내리_못_읽으면_문제(self):
        n = build_notices(probe(sangga=None), probe(sangga='이름이_바뀜'), BASE, TODAY)
        self.assertEqual([x.title for x in n], ['알아채기 문제: 상가정보 판을 두 주 내리 못 읽음'])
        self.assertTrue(n[0].only_open)
        self.assertEqual(titles(probe(sangga=None), probe()), [])  # 한 주만이면 기다린다
        self.assertEqual(titles(probe(sangga=None), None), [])
        self.assertEqual(titles(probe(sales=None), probe(sales=None)), ['알아채기 문제: 상권분석서비스 매출 판을 두 주 내리 못 읽음'])

    def test_사이트_값을_못_읽으면_그_규칙만_건너뛴다(self):
        site = {**BASE, 'snapshot': None, 'sales_last': None, 'osm': None}
        self.assertEqual(titles(probe(sangga='…_20261231', sales='20263'), probe(), site=site), [])


class 겹침(unittest.TestCase):
    def test_같은_제목은_다시_열지_않는다(self):
        a, b = Notice('a', '새 자료: 상가정보 2026Q4 (2026-12-31 기준)', ''), Notice('b', '알아채기 문제: 상가정보 판을 두 주 내리 못 읽음', '', only_open=True)
        self.assertEqual(to_open([a, b], {}), [a, b])
        self.assertEqual(to_open([a, b], {a.title: 'closed', b.title: 'closed'}), [b])  # 문제는 닫힌 뒤 다시 생기면 다시 알린다
        self.assertEqual(to_open([a, b], {a.title: 'open', b.title: 'open'}), [])


if __name__ == '__main__':
    unittest.main(verbosity=1)
