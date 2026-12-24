/**
 * page world で、拡張が済ませたフォローとブックマークを pixiv 本体の表示へ写す。
 *
 * 本体のフォローボタンとカードのハートは、本体の Redux の状態だけを見て描かれる。
 * 拡張の更新は自前の通信なので、本体が成功時に投げるのと同じ action を代わりに投げる。
 * どちらの action も状態を書き換えるだけで、通信は起きない。
 */
import { PAGE_SYNC_KINDS } from '../common/page-events.js';
import { PIXIV_SYNC_ACTIONS as ACTIONS, PIXIV_WORK_KIND } from './markers.js';
import { findStore } from './page-store.js';

/** ID として受け付ける形。 */
const ID_PATTERN = /^\d+$/;

/**
 * @param {unknown} value 調べる値
 * @returns {boolean} 数字だけの文字列か
 */
function isId(value) {
	return typeof value === 'string' && ID_PATTERN.test(value);
}

/**
 * 知らせの中身から、本体の store へ投げる action を組む。
 * @param {import('../content/page-sync.js').PageSyncMessage} message 知らせの中身
 * @returns {object|null} action。形が合わなければ null
 */
function toAction(message) {
	if (!isId(message?.id)) return null;
	if (message.kind === PAGE_SYNC_KINDS.FOLLOW) {
		return { type: message.following === true ? ACTIONS.FOLLOW : ACTIONS.UNFOLLOW, payload: message.id };
	}
	if (message.kind === PAGE_SYNC_KINDS.BOOKMARK) {
		const target = { type: PIXIV_WORK_KIND, id: message.id };
		if (message.bookmarkId === null) return { type: ACTIONS.UNBOOKMARK, payload: target };
		if (!isId(message.bookmarkId)) return null;
		const bookmarkData = { id: message.bookmarkId, private: message.isPrivate === true, type: PIXIV_WORK_KIND };
		return { type: ACTIONS.BOOKMARK, payload: { ...target, bookmarkData } };
	}
	return null;
}

/**
 * 知らせを本体の表示へ写す。失敗してもページ側の表示が古いまま残るだけで、例外は外へ出さない。
 * @param {object} win page world の window
 * @param {unknown} detail 知らせの中身の JSON 文字列
 * @returns {boolean} 本体の store へ投げられたら true
 */
export function syncPage(win, detail) {
	if (typeof detail !== 'string') return false;
	try {
		const action = toAction(JSON.parse(detail));
		const store = action && findStore(win);
		if (!store) return false;
		store.dispatch(action);
		return true;
	} catch {
		return false;
	}
}
