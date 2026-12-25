import txSearch from '@/utils/musicSdk/tx/musicSearch'
import txHot from '@/utils/musicSdk/tx/hotSearch'
import txBoard from '@/utils/musicSdk/tx/leaderboard'
import txSongList from '@/utils/musicSdk/tx/songList'
import kgSearch from '@/utils/musicSdk/kg/musicSearch'
import kgHot from '@/utils/musicSdk/kg/hotSearch'
import kgBoard from '@/utils/musicSdk/kg/leaderboard'
import kgSongList from '@/utils/musicSdk/kg/songList'
import kwSearch from '@/utils/musicSdk/kw/musicSearch'
import kwHot from '@/utils/musicSdk/kw/hotSearch'
import kwBoard from '@/utils/musicSdk/kw/leaderboard'
import kwSongList from '@/utils/musicSdk/kw/songList'
import mgSearch from '@/utils/musicSdk/mg/musicSearch'
import mgHot from '@/utils/musicSdk/mg/hotSearch'
import mgBoard from '@/utils/musicSdk/mg/leaderboard'
import mgSongList from '@/utils/musicSdk/mg/songList'
import txLyric from '@/utils/musicSdk/tx/lyric'
import kgLyric from '@/utils/musicSdk/kg/lyric'
import kwLyric from '@/utils/musicSdk/kw/lyric'
import mgLyric from '@/utils/musicSdk/mg/lyric'

export const platforms = {
  tx: { musicSearch: txSearch, hotSearch: txHot, leaderboard: txBoard, songList: txSongList },
  kg: { musicSearch: kgSearch, hotSearch: kgHot, leaderboard: kgBoard, songList: kgSongList },
  kw: { musicSearch: kwSearch, hotSearch: kwHot, leaderboard: kwBoard, songList: kwSongList },
  mg: { musicSearch: mgSearch, hotSearch: mgHot, leaderboard: mgBoard, songList: mgSongList },
}

export const lyrics = { tx: txLyric, kg: kgLyric, kw: kwLyric, mg: mgLyric }
