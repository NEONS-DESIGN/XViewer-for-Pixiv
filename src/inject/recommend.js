/**
 * page world で、pixiv 本体の「おすすめユーザー」欄を開かせる。
 *
 * 欄は本体の Redux の状態で開閉し、開く処理 (thunk) は本体の webpack のモジュールの中にある。
 * webpack の require と react-redux の store をページから探し出し、本体が人をフォローしたときと同じ thunk を dispatch する。
 * 本体の内部の名前に頼るので、見つからなければ黙って何もしない。例外は外へ出さない。
 */
import { FIBER_SEARCH_LIMIT, PIXIV_RECOMMEND_MARKERS as MARKERS } from '../common/constants.js';

/** ユーザー ID として受け付ける形。 */
const USER_ID_PATTERN = /^\d+$/;

/**
 * @typedef {object} RecommendParts 欄を開くのに使う本体の部品
 * @property {{dispatch: (action: unknown) => unknown, getState: () => object}} store react-redux の store
 * @property {(userId: string) => unknown} open 欄を開く thunk を作る関数
 * @property {(userId: string) => unknown} replace 開いている欄の 1 人を差し替える thunk を作る関数
 */

/** window ごとに見つけた部品。モジュールの走査は重いので 2 回目からは使い回す */
const found = new WeakMap();

/**
 * 関数の本文の文字列を返す。読めなければ空文字。
 * @param {unknown} fn 調べる値
 * @returns {string} 本文
 */
function sourceOf(fn) {
	try {
		return typeof fn === 'function' ? Function.prototype.toString.call(fn) : '';
	} catch {
		return '';
	}
}

/**
 * webpack の require を取り出す。chunk の配列へ空の chunk を積むと、runtime が require を渡してくれる。
 * @param {object} win page world の window
 * @returns {Function|null} require。取れなければ null
 */
function webpackRequire(win) {
	const chunks = win[MARKERS.CHUNK_KEY];
	if (!chunks || typeof chunks.push !== 'function') return null;
	let req = null;
	chunks.push([[Symbol('xviewer-recommend')], {}, (r) => { req = r; }]);
	return typeof req === 'function' && req.m ? req : null;
}

/**
 * おすすめのモジュールから、欄を開く関数と差し替える関数を探す。
 * 関数の本文に入っている action 名で見分ける。(reducer は全部を含むので switch で外す)
 * @param {Function} req webpack の require
 * @returns {{open: Function, replace: Function}|null} 見つからなければ null
 */
function findThunks(req) {
	for (const id of Object.keys(req.m)) {
		if (!sourceOf(req.m[id]).includes(MARKERS.CLOSE)) continue;
		const exported = req(id);
		if (!exported || typeof exported !== 'object') continue;
		let open = null;
		let replace = null;
		for (const value of Object.values(exported)) {
			const source = sourceOf(value);
			if (source === '' || source.includes('switch') || source.includes(MARKERS.CLOSE)) continue;
			if (source.includes(MARKERS.OPEN)) open = value;
			else if (source.includes(MARKERS.REPLACE)) replace = value;
		}
		if (open && replace) return { open, replace };
	}
	return null;
}

/**
 * React の根から fiber を辿り、react-redux の Provider が持つ store を探す。
 * @param {object} win page world の window
 * @returns {RecommendParts['store']|null} 見つからなければ null
 */
function findStore(win) {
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
 * 欄を開くのに使う部品を揃える。揃わなければ覚えずに null を返す。(本体の読み込みが進めば後で揃う)
 * @param {object} win page world の window
 * @returns {RecommendParts|null} 揃った部品
 */
function findParts(win) {
	const cached = found.get(win);
	if (cached) return cached;
	const req = webpackRequire(win);
	if (!req) return null;
	const thunks = findThunks(req);
	if (!thunks) return null;
	const store = findStore(win);
	if (!store) return null;
	const parts = { store, ...thunks };
	found.set(win, parts);
	return parts;
}

/**
 * pixiv 本体の「おすすめユーザー」欄を、フォローしたユーザーを種にして開かせる。
 * 本体が人をフォローしたときと同じく、欄が閉じていれば開き、開いていればその人の枠を差し替える。
 * @param {object} win page world の window
 * @param {unknown} userId フォローしたユーザー ID (数字だけの文字列)
 * @returns {boolean} dispatch まで進めたら true。ID が不正・部品が無い・失敗したら false
 */
export function showRecommend(win, userId) {
	if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) return false;
	try {
		const parts = findParts(win);
		if (!parts) return false;
		const opened = parts.store.getState()?.recommendUsers?.analizedUserId != null;
		const result = parts.store.dispatch(opened ? parts.replace(userId) : parts.open(userId));
		// 本体の thunk の通信が失敗しても、ページへ unhandled rejection を漏らさない
		if (result && typeof result.catch === 'function') result.catch(() => {});
		return true;
	} catch {
		// 本体の作りが変わって部品が使えなくなった。次は探し直す
		found.delete(win);
		return false;
	}
}
