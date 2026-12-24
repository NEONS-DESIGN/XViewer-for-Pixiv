/**
 * ビュワーで済ませたフォローとブックマークを、後ろのページの表示へ写す。
 *
 * 本体が描いた部品は page world の注入スクリプトに頼み、
 * 拡張が継ぎ足したカードのハートは本体の管理外なのでここで直接塗る。
 */
import { XV_CARD_ATTR } from '../common/constants.js';
import { NAV_EVENTS, PAGE_SYNC_KINDS } from '../common/page-events.js';
import { setCardBookmark } from './card-clone.js';

/**
 * @typedef {object} PageSyncMessage 注入スクリプトへの知らせ。world をまたぐので JSON 文字列にして渡す
 * @property {string} kind PAGE_SYNC_KINDS のどれか
 * @property {string} id フォローならユーザー ID、ブックマークなら作品 ID
 * @property {boolean} [following] フォロー中になったか
 * @property {string|null} [bookmarkId] 入れたブックマークの ID。外したなら null
 * @property {boolean} [isPrivate] 非公開で入れたか
 */

/**
 * @typedef {object} PageSync
 * @property {(userId: string, following: boolean) => void} follow フォロー状態を写す
 * @property {(workId: string, bookmarkId: string|null, isPrivate: boolean) => void} bookmark ブックマーク状態を写す
 */

/**
 * ページへ写す口を作る。
 * @param {Document} doc 対象のドキュメント
 * @returns {PageSync}
 */
export function createPageSync(doc) {
	/**
	 * @param {PageSyncMessage} message 知らせの中身
	 * @returns {void}
	 */
	function send(message) {
		doc.defaultView?.dispatchEvent?.(new CustomEvent(NAV_EVENTS.SYNC_PAGE, { detail: JSON.stringify(message) }));
	}

	return {
		follow(userId, following) {
			send({ kind: PAGE_SYNC_KINDS.FOLLOW, id: String(userId), following });
		},
		bookmark(workId, bookmarkId, isPrivate) {
			const id = String(workId);
			for (const card of doc.querySelectorAll(`[${XV_CARD_ATTR}="${id}"]`)) setCardBookmark(card, bookmarkId);
			send({
				kind: PAGE_SYNC_KINDS.BOOKMARK,
				id,
				bookmarkId: bookmarkId === null ? null : String(bookmarkId),
				isPrivate,
			});
		},
	};
}
