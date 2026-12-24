/**
 * page world の注入スクリプトと content script の両方が使う、受け渡しの名前。
 * 注入スクリプトは pixiv のどのページでも最初に走るので、束へ余計な定数が入らないよう独立させている。
 */

/**
 * page world の注入スクリプトと content script の間でやり取りするイベント名。
 * world をまたげるのは DOM だけなので、遷移の通知も解除の指示も DOM イベントで送る。
 */
export const NAV_EVENTS = Object.freeze({
	/** 注入側 -> content script。history が呼ばれた */
	NAVIGATE: 'xviewer:navigate',
	/** content script -> 注入側。history のフックを外して pixiv 標準に戻す */
	UNHOOK: 'xviewer:unhook',
	/** content script -> 注入側。外したフックを張り直す */
	REHOOK: 'xviewer:rehook',
	/**
	 * content script -> 注入側。今の履歴 state を保ったまま URL だけ差し替える。(detail は URL の文字列)
	 * isolated world から読んだ history.state は古いことがあり、それを書き戻すと
	 * Next.js の state を壊すので、読むのも書くのも page world に任せる。
	 */
	REPLACE_URL: 'xviewer:replace-url',
	/**
	 * content script -> 注入側。pixiv 本体の「おすすめユーザー」欄を開かせる。(detail はフォローしたユーザー ID の文字列)
	 * 欄は本体の Redux が持つので、本体と同じ world からしか開けない。
	 */
	SHOW_RECOMMEND: 'xviewer:show-recommend',
	/**
	 * content script -> 注入側。拡張で済ませたフォローとブックマークを、pixiv 本体の表示へ写す。
	 * detail は知らせの中身の JSON 文字列。(world をまたいでオブジェクトを読めない環境があるため)
	 */
	SYNC_PAGE: 'xviewer:sync-page',
});

/** ページへ写す知らせの種類。 */
export const PAGE_SYNC_KINDS = Object.freeze({ FOLLOW: 'follow', BOOKMARK: 'bookmark' });
