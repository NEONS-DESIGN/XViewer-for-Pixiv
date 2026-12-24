/**
 * page world で、pixiv 本体の Redux の store を探す。
 *
 * store は React の木の中 (react-redux の Provider の props) にしか無いので、根から fiber を辿る。
 * 本体の内部の作りに頼るので、見つからなければ null を返すだけにする。
 */
import { FIBER_SEARCH_LIMIT, PIXIV_STORE_MARKERS as MARKERS } from './markers.js';

/**
 * @typedef {object} PageStore pixiv 本体の store
 * @property {(action: unknown) => unknown} dispatch action を投げる
 * @property {() => object} getState 今の状態を返す
 */

/** window ごとに見つけた store。ページを読み込み直すまで同じものが使われる */
const found = new WeakMap();

/**
 * React の根から fiber を辿り、react-redux の Provider が持つ store を探す。
 * @param {object} win page world の window
 * @returns {PageStore|null} 見つからなければ null
 */
function searchStore(win) {
	const root = win.document?.getElementById(MARKERS.ROOT_ID);
	if (!root) return null;
	const key = Object.keys(root).find((name) => name.startsWith(MARKERS.FIBER_KEY_PREFIX));
	if (!key) return null;
	const stack = [root[key]];
	let visited = 0;
	while (stack.length > 0 && visited < FIBER_SEARCH_LIMIT) {
		const fiber = stack.pop();
		visited += 1;
		if (!fiber) continue;
		const store = fiber.memoizedProps?.store;
		if (store && typeof store.dispatch === 'function' && typeof store.getState === 'function') return store;
		if (fiber.sibling) stack.push(fiber.sibling);
		if (fiber.child) stack.push(fiber.child);
	}
	return null;
}

/**
 * pixiv 本体の store を返す。見つからなかったことは覚えない。(本体の描画が進めば後で見つかる)
 * @param {object} win page world の window
 * @returns {PageStore|null} 見つからなければ null
 */
export function findStore(win) {
	const cached = found.get(win);
	if (cached) return cached;
	const store = searchStore(win);
	if (store) found.set(win, store);
	return store;
}
