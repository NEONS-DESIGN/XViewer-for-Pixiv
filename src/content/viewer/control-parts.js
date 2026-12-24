/**
 * 操作の帯 (うごイラ・自動送り) とシェアメニューが共有する部品。
 * 再生ボタンの見た目の差し替え、ボタンで開くポップアップの開閉、メニューの項目のキー移動を持つ。
 */
import { KEYS } from '../../common/constants.js';
import { createIcon } from '../../common/icons.js';
import { activeElementIn } from './focus.js';
import { hasModifier } from './navigation.js';

/** メニューの中で使うキー。項目の移動と端への移動。 */
const MENU_KEYS = Object.freeze({
	NEXT: 'ArrowDown',
	PREV: 'ArrowUp',
	FIRST: 'Home',
	LAST: 'End',
});

/** 再生ボタンの表示。キーは今の再生状態、値は「押すと何になるか」。アイコンは言語に依らない。 */
export const PLAY_TOGGLE_LOOKS = Object.freeze({
	PLAYING: Object.freeze({ icon: 'pause', labelKey: 'PAUSE' }),
	PAUSED: Object.freeze({ icon: 'play', labelKey: 'PLAY' }),
});

/**
 * ボタンのアイコンと名前を差し替える。読み上げ名とマウスで見る名前の両方に入れる。
 * @param {Document} doc 対象のドキュメント
 * @param {HTMLButtonElement} button ボタン
 * @param {string} icon アイコンの名前
 * @param {string} label 名前
 * @returns {void}
 */
export function setButtonLook(doc, button, icon, label) {
	button.setAttribute('aria-label', label);
	button.title = label;
	button.replaceChildren(createIcon(doc, icon));
}

/**
 * 再生ボタンの見た目を再生状態に合わせる。ボタンは「押すと何になるか」を示す。
 * @param {Document} doc 対象のドキュメント
 * @param {HTMLButtonElement} button 再生ボタン
 * @param {boolean} playing 再生中か
 * @param {Record<string, string>} text 文言 (PLAY / PAUSE を持つ名前空間)
 * @returns {void}
 */
export function setPlayToggleLook(doc, button, playing, text) {
	const look = playing ? PLAY_TOGGLE_LOOKS.PLAYING : PLAY_TOGGLE_LOOKS.PAUSED;
	setButtonLook(doc, button, look.icon, text[look.labelKey]);
}

/**
 * @typedef {object} PopupToggleDeps
 * @property {Document} doc 対象のドキュメント。外の押下を捕捉フェーズで受ける先
 * @property {HTMLElement} wrap ボタンとポップアップを包む要素。この中の押下とフォーカスの移動では閉じない
 * @property {HTMLElement} button 開閉するボタン。aria-expanded を合わせる
 * @property {HTMLElement} popup 開閉するポップアップ。hidden を合わせる
 * @property {() => (HTMLElement|null|undefined)} [focusOnOpen] ボタンで開いたときにフォーカスを移す先
 * @property {(open: boolean) => void} [onChange] 開閉が変わったときに呼ぶ。dispose では呼ばない
 */

/**
 * @typedef {object} PopupToggle
 * @property {() => boolean} isOpen 開いているか
 * @property {(refocus: boolean) => void} close 閉じる。refocus ならボタンへフォーカスを戻す
 * @property {() => void} dispose 張ったリスナを外して閉じる。onChange は呼ばない
 */

/**
 * ボタンで開くポップアップの開閉を作る。ボタンを押すと開閉し、外を押したとき・Tab で外へ出たときに閉じる。
 * 外の押下は Shadow DOM の中でも分かるよう composedPath() で見る。document へは開いている間だけ張る。
 * @param {PopupToggleDeps} deps 依存
 * @returns {PopupToggle} 操作口
 */
export function createPopupToggle(deps) {
	const { doc, wrap, button, popup } = deps;
	let open = false;

	/**
	 * 開閉を画面に反映する。
	 * @param {boolean} next 開くなら true
	 * @param {boolean} notify onChange を呼ぶか
	 * @returns {void}
	 */
	function setOpen(next, notify) {
		if (next === open) return;
		open = next;
		popup.hidden = !next;
		button.setAttribute('aria-expanded', String(next));
		// 捕捉フェーズで受ける。pixiv 側やビュワーが途中で止めても届くようにする
		if (next) doc.addEventListener('pointerdown', onPointerDown, true);
		else doc.removeEventListener('pointerdown', onPointerDown, true);
		if (notify) deps.onChange?.(next);
	}

	/**
	 * 閉じる。キーや項目で閉じたときはボタンへフォーカスを戻す。
	 * (戻さないと、隠れた項目にフォーカスが残ってモーダルのキー操作が効かなくなる)
	 * @param {boolean} refocus ボタンへフォーカスを戻すか
	 * @returns {void}
	 */
	function close(refocus) {
		if (!open) return;
		setOpen(false, true);
		if (refocus) button.focus();
	}

	/**
	 * ポップアップの外が押されたら閉じる。
	 * @param {PointerEvent} event 押された位置
	 * @returns {void}
	 */
	function onPointerDown(event) {
		const path = event.composedPath?.() ?? [];
		if (!path.includes(wrap)) close(false);
	}

	/**
	 * フォーカスが外へ出たら閉じる。(Tab で抜けたとき)
	 * 行き先が無いとき (窓が非アクティブになった等) は閉じない。外側のクリックは pointerdown が受け持つ
	 * @param {FocusEvent} event フォーカスの移動
	 * @returns {void}
	 */
	function onFocusOut(event) {
		const target = event.relatedTarget;
		if (!open || !target || wrap.contains?.(target)) return;
		close(false);
	}

	/**
	 * ボタンが押されたら開閉する。開いたら選んでいる項目へフォーカスを移す。
	 * @returns {void}
	 */
	function onButtonClick() {
		if (open) {
			close(false);
			return;
		}
		setOpen(true, true);
		deps.focusOnOpen?.()?.focus();
	}

	button.addEventListener('click', onButtonClick);
	wrap.addEventListener('focusout', onFocusOut);

	return {
		isOpen: () => open,
		close,
		dispose() {
			button.removeEventListener('click', onButtonClick);
			wrap.removeEventListener('focusout', onFocusOut);
			setOpen(false, false);
		},
	};
}

/**
 * @typedef {PopupToggleDeps & {items: HTMLElement[]}} PopupMenuDeps
 * items はメニューの項目を上から並べた配列。キーが届くたびに読むので、作った後に足してもよい
 */

/**
 * @typedef {PopupToggle & {consumeKey: (event: KeyboardEvent) => boolean}} PopupMenu
 * consumeKey はメニューが使ったキーなら true を返す
 */

/**
 * role="menu" のポップアップを作る。開閉は createPopupToggle と同じで、項目の間のキー操作を足す。
 * 上下キーで項目を巡り (端で折り返す)、Home / End で端へ、Escape で閉じてボタンへ戻す。
 * @param {PopupMenuDeps} deps 依存
 * @returns {PopupMenu} 操作口
 */
export function createPopupMenu(deps) {
	const { doc, wrap, items } = deps;
	const toggle = createPopupToggle(deps);

	/**
	 * 押されたキーで移る項目を決める。項目にフォーカスが無ければ、次は先頭、前は末尾から始める。
	 * @param {string} key 押されたキー
	 * @returns {HTMLElement|null} 移る先の項目。移動のキーでない・項目が無いなら null
	 */
	function targetItem(key) {
		const last = items.length - 1;
		const current = items.indexOf(activeElementIn(doc, wrap));
		if (key === MENU_KEYS.FIRST) return items[0] ?? null;
		if (key === MENU_KEYS.LAST) return items[last] ?? null;
		if (key === MENU_KEYS.NEXT) return items[current === last ? 0 : current + 1] ?? null;
		if (key === MENU_KEYS.PREV) return items[current <= 0 ? last : current - 1] ?? null;
		return null;
	}

	return {
		...toggle,

		/**
		 * キーを食い止める。ビュワー本体のキー操作 (Escape で閉じる・上下で作品を移動) より先に呼ばれ、
		 * true を返したときは本体が反応してはいけない。メニューを開いているときだけ食い止める。
		 * Alt / Ctrl / Meta 付きの移動のキーは、ブラウザと OS の操作なので奪わない。
		 * @param {KeyboardEvent} event キー
		 * @returns {boolean} 食い止めたなら true
		 */
		consumeKey(event) {
			if (!toggle.isOpen()) return false;
			if (event.key === KEYS.CLOSE) {
				event.preventDefault?.();
				toggle.close(true);
				return true;
			}
			if (hasModifier(event)) return false;
			const item = targetItem(event.key);
			if (item === null) return false;
			event.preventDefault?.();
			item.focus();
			return true;
		},
	};
}
