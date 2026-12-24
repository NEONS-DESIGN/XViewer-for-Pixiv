/**
 * フォーカスの所在を調べる・控えて戻す小物と、要素が描画されているかの判定。
 *
 * ビュワーは Shadow DOM の中にいるので `document.activeElement` はホスト要素を返す。
 * 「どこにフォーカスがあるか」は必ず**その要素の属する木** (`getRootNode()`) から引く。
 *
 * **フォーカスを真偽値で覚えないこと** —
 * `disabled` にするとブラウザがフォーカスを外すので、覚えた値はその場で嘘になる。
 * 押している間だけ無効にする操作では holdFocus() を使う。
 */

/** フォーカスの輪郭が出ている (キーボードで操作している) 要素に合うセレクタ */
const FOCUS_VISIBLE_SELECTOR = ':focus-visible';

/**
 * 要素の属する木で今フォーカスのある要素。
 * @param {Document} doc document (木から引けないときの控え)
 * @param {HTMLElement} el 基準にする要素
 * @returns {Element|null} フォーカスのある要素。無ければ null
 */
export function activeElementIn(doc, el) {
	const tree = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
	return tree?.activeElement ?? doc.activeElement ?? null;
}

/**
 * その要素自身にフォーカスがあるか。
 * @param {Document} doc document
 * @param {HTMLElement} el 調べる要素
 * @returns {boolean} フォーカスがあれば true
 */
export function isFocused(doc, el) {
	return activeElementIn(doc, el) === el;
}

/**
 * その要素か中のどれかにフォーカスがあるか。
 * @param {Document} doc document
 * @param {HTMLElement} el 調べる入れ物
 * @returns {boolean} 中にフォーカスがあれば true
 */
export function hasFocusWithin(doc, el) {
	const active = activeElementIn(doc, el);
	if (active === null) return false;
	return active === el || (typeof el.contains === 'function' && el.contains(active));
}

/**
 * 要素が描画されているか。display: none の祖先の下では false。
 * display: none の要素には focus() が無言で効かず、位置も測れない。
 * 測る口が無い相手 (テスト用の DOM) は描画されているものとして扱う。
 * @param {Element} el 調べる要素
 * @returns {boolean} 描画されていれば true
 */
export function isRendered(el) {
	if (typeof el.getClientRects !== 'function') return true;
	return el.getClientRects().length > 0;
}

/**
 * その要素にフォーカスの輪郭が出ているか。(キーボードで操作しているか)
 * マウスや指で押したボタンにもフォーカスは当たるが、輪郭は出ない。判定できない環境では false。
 * @param {Element} el 調べる要素
 * @returns {boolean} 輪郭が出ていれば true
 */
export function isFocusVisible(el) {
	try {
		return el.matches(FOCUS_VISIBLE_SELECTOR) === true;
	} catch {
		return false;
	}
}

/**
 * @typedef {object} FocusHold
 * @property {(target?: HTMLElement) => void} restore 控えた場所へ戻す。target は戻す先で、省くと holdFocus() に渡した要素
 * @property {(target: HTMLElement|null) => void} moveTo 戻す先が使えなくなったときに、代わりの部品へ移す。キーボードで操作していたときだけ動く
 */

/**
 * フォーカスの所在を控える。押している間だけ無効にする操作で、無効にする前に呼ぶ。
 *
 * restore() と moveTo() は、控えた時点で el か中の部品にフォーカスがあり、
 * 呼んだ時点でほかの部品へ移っていないときだけ動く。待つ間に利用者が選んだ場所は奪わない。
 * 無効な要素にはフォーカスを置けないので、どちらも有効に戻した後に呼ぶ。
 * @param {Document} doc document
 * @param {HTMLElement} el これから無効にする部品か、その入れ物
 * @returns {FocusHold} 控え
 */
export function holdFocus(doc, el) {
	const held = hasFocusWithin(doc, el) ? activeElementIn(doc, el) : null;
	const byKeyboard = held !== null && isFocusVisible(held);

	/**
	 * target へフォーカスを置いてよいか。
	 * 無効にした直後は、次の描画まで控えた部品がフォーカスを持ったままのことがある。
	 * target を包む入れ物 (ダイアログ本体) にあるのは、部品を選んでいないのと同じに扱う。
	 * @param {HTMLElement} target 置く先
	 * @returns {boolean} 置いてよければ true
	 */
	function isFree(target) {
		const active = activeElementIn(doc, target);
		return active === null || active === held || active === doc.body || active.contains?.(target) === true;
	}

	return {
		restore(target = el) {
			// 待つ間に読み進めた位置を動かさない
			if (held !== null && isFree(target)) target.focus({ preventScroll: true });
		},
		moveTo(target) {
			if (byKeyboard && target && isFree(target)) target.focus();
		},
	};
}
