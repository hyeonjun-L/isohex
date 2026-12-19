import { type BaseData, loadJSON } from '../core/data'
import { type PlaceIndex, type PlaceNames, type StationData, buildPlaceIndex, placeGrid } from '../core/places'

/** 판마다 한 번 — 찾기 칸 · 후보 찾기 · 이 화면 칸 목록이 같은 목록을 쓴다 */
let made: { ver: string; p: Promise<PlaceIndex> } | null = null

/**
 * 곳 찾기 목록 — 동(dongs.json) + 역(places/stations.json) + 상권 · 법정동 이름(places/names.json).
 * 역이나 이름 파일을 못 받아도(옛 판 · 받기 실패) 받은 것만으로 만든다
 */
export function loadPlaces(data: BaseData): Promise<PlaceIndex> {
  if (made?.ver !== data.ver) {
    made = {
      ver: data.ver,
      p: Promise.all([
        loadJSON<StationData>(data.ver, 'places/stations.json').catch(() => null),
        loadJSON<PlaceNames>(data.ver, 'places/names.json').catch(() => null),
      ]).then(([st, nm]) => buildPlaceIndex(placeGrid(data.cells), data.dongs, st, nm)),
    }
  }
  return made.p
}
