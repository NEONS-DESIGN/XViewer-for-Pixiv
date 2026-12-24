/**
 * page world の注入スクリプトだけが使う定数。
 */

/** history をフック済みであることを示す window のプロパティ名。二重注入の防止に使う。 */
export const NAV_HOOK_FLAG = '__xviewerNavHooked';

/** pixiv 本体の Redux の store をページから探す目印。 */
export const PIXIV_STORE_MARKERS = Object.freeze({
	/** React のアプリを描く根の要素の id */
	ROOT_ID: '__next',
	/** React が根の要素に付ける fiber のキーの接頭辞 */
	FIBER_KEY_PREFIX: '__reactContainer$',
});

/** react-redux の store を探して fiber を辿るノード数の上限。本体の木が深くなっても固まらないための歯止め */
export const FIBER_SEARCH_LIMIT = 5000;

/**
 * pixiv 本体がフォローとブックマークの成功時に投げる action 名。状態を書き換えるだけで通信はしない。
 * 本体の内部の名前なので、変わったらページ側の表示が古いまま残るだけになる。
 */
export const PIXIV_SYNC_ACTIONS = Object.freeze({
	FOLLOW: 'pixiv/spa/userdata/FOLLOW',
	UNFOLLOW: 'pixiv/spa/userdata/UNFOLLOW',
	BOOKMARK: 'pixiv/spa/work/BOOKMARK',
	UNBOOKMARK: 'pixiv/spa/work/UNBOOKMARK',
});

/** 本体の store がイラスト・マンガ・うごイラの作品に使う種別名。 */
export const PIXIV_WORK_KIND = 'illust';

/**
 * pixiv 本体の「おすすめユーザー」欄を開くために探す目印。
 * 本体の内部の名前なので、変わったら欄が出なくなるだけで、フォローには影響させない。
 */
export const PIXIV_RECOMMEND_MARKERS = Object.freeze({
	/** Next.js の webpack が chunk を積む window のプロパティ名 */
	CHUNK_KEY: 'webpackChunk_N_E',
	/** 欄を開く action 名 */
	OPEN: 'pixiv/recommendUsers/OPEN_RECOMMEND',
	/** 欄を閉じる action 名。おすすめのモジュールを見分けるのに使う */
	CLOSE: 'pixiv/recommendUsers/CLOSE_RECOMMEND',
	/** 欄の中の 1 人を、その人を種にしたおすすめで差し替える action 名 */
	REPLACE: 'pixiv/recommendUsers/REPLACE_USER',
});
