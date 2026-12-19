/**
 * ソロキャン集合 設定ファイル
 * GAS をデプロイしたら、ウェブアプリの URL（…/exec）を GAS_URL に貼り付けてください。
 */
window.APP_CONFIG = {
  APP_NAME: 'ソロキャン集合',
  VERSION: '2.4.0',

  // ★ GAS ウェブアプリ URL（デプロイ → ウェブアプリ → URL）
  GAS_URL: 'https://script.google.com/macros/s/AKfycbzD85h4lvlg6D0OJOBfNVY66BvE0TaEsVXv2qX16bgCwc4ownyJYcdveT1_xwphPE1X/exec',

  // 公開サイトの URL（LINE 共有リンクに使います）
  SITE_URL: 'https://kenken6291.github.io/solo-camp-meetup/',

  // Google Earth Studio で書き出した背景動画（例: 'assets/bg.mp4'）。空なら背景はグラデーション
  BG_VIDEO_URL: '',

  // 地図の初期位置 [緯度, 経度] とズーム
  MAP_CENTER: [35.681, 139.767],
  MAP_ZOOM: 6,

  // 読み上げの声（Gemini TTS の声の名前）
  TTS_VOICES: [
    { id: 'Kore', label: '落ち着いた声（Kore）' },
    { id: 'Aoede', label: 'さわやかな声（Aoede）' },
    { id: 'Puck', label: '明るい声（Puck）' },
    { id: 'Charon', label: '低めの声（Charon）' },
    { id: 'Leda', label: 'やわらかい声（Leda）' }
  ]
};
