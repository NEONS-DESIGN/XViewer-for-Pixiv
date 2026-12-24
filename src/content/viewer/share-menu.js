/**
 * 作品のシェアメニュー。pixiv 本体のシェアボタンと同じ形にする。
 *
 * 中身 (どこへ何を渡すか) は pixiv/share.js が決める。ここは描画とコピーの結果の表示を持ち、
 * 開閉とキー操作は createPopupMenu() に任せる。
 *
 * role="menu" を名乗るので WAI-ARIA の menu パターンに従う: 開いたら最初の項目へフォーカスし、
 * 上下キーで項目を移動、Home / End で端へ、Escape で閉じてボタンへ戻す。
 * Tab で項目の外へ出たら閉じる。(focusout)
 * キーは consumeKey() で受ける。ビュワー本体が document の捕捉フェーズで
 * 上下キーを作品の移動に使っているため、要素側のリスナでは間に合わない。
 */
import { createIcon } from '../../common/icons.js';
import { buildShareTargets } from '../../pixiv/share.js';
import { el, btn, externalLink } from './dom.js';
import { createPopupMenu } from './control-parts.js';
import { warn } from '../../common/log.js';

/**
 * @typedef {object} ShareMenuDeps
 * @property {Document} doc 対象のドキュメント
 * @property {object} detail 正規化した作品詳細
 * @property {object} strings 文言のカタログ (src/i18n)
 * @property {(text: string) => Promise<void>} [writeText] クリップボードへ書く。既定は navigator.clipboard
 */

/**
 * シェアメニューを作る。
 * 呼んだ時点では element を返すだけで、どこへも差し込まない。
 * @param {ShareMenuDeps} deps 依存
 * @returns {{element: HTMLElement, isOpen: () => boolean, consumeKey: (event: KeyboardEvent) => boolean, dispose: () => void}}
 */
export function createShareMenu(deps) {
	const { doc, detail, strings } = deps;
	const writeText = deps.writeText
		?? ((text) => navigator.clipboard.writeText(text));
	/** @type {HTMLElement[]} メニューの項目。矢印キーの移動先 */
	const items = [];

	const element = el(doc, 'div', 'share-wrap');

	const button = btn(doc, 'share-button');
	button.setAttribute('aria-haspopup', 'true');
	button.setAttribute('aria-expanded', 'false');
	// 文言が見えているので title は付けない (同じ文字が重なるだけ)
	button.append(createIcon(doc, 'share'), el(doc, 'span', '', strings.shareMenu.SHARE));

	/** 開閉する枠。見出し・項目・コピーの結果をまとめて出し入れする */
	const list = el(doc, 'div', 'share-menu');
	list.hidden = true;

	const heading = list.appendChild(el(doc, 'p', 'share-menu-heading', strings.shareMenu.SHARE));
	// 同じ文字を menu の aria-label が持っているので、読み上げでは二重にしない
	heading.setAttribute('aria-hidden', 'true');

	// role="menu" の子に置けるのは menuitem だけ。見出しとコピーの結果は外に置き、項目だけをここへ入れる
	const menu = list.appendChild(el(doc, 'div', 'share-menu-items'));
	menu.setAttribute('role', 'menu');
	menu.setAttribute('aria-label', strings.shareMenu.SHARE);

	/** コピーの結果を伝える場所。読み上げにも渡す */
	const status = el(doc, 'p', 'share-status');
	status.setAttribute('role', 'status');

	// menu パターンでは開いたら最初の項目にフォーカスを置く。キーボードで開いた人が
	// そのまま矢印で選べるようにする (マウスでも focus-visible は出ないので邪魔にならない)
	const popupMenu = createPopupMenu({
		doc,
		wrap: element,
		button,
		popup: list,
		items,
		focusOnOpen: () => items[0],
		onChange: (open) => {
			// 開き直したときに前回の結果が残らないようにする
			if (!open) status.textContent = '';
		},
	});

	/**
	 * 項目 1 つの中身 (アイコンと文言) を入れる。
	 * @param {HTMLElement} item 項目
	 * @param {{icon: string, label: string}} target シェア先
	 * @returns {void}
	 */
	function fillItem(item, target) {
		item.className = 'share-item';
		item.setAttribute('role', 'menuitem');
		item.append(createIcon(doc, target.icon), el(doc, 'span', '', target.label));
		items.push(item);
	}

	for (const target of buildShareTargets(detail, strings)) {
		if (target.href) {
			// 外部サイトへ渡すので opener を持たせない
			const link = externalLink(doc, target.href);
			fillItem(link, target);
			// 押した a は hidden の中に入るので、ボタンへ戻さないとフォーカスが body へ落ちる
			link.addEventListener('click', () => popupMenu.close(true));
			menu.appendChild(link);
			continue;
		}
		const copy = btn(doc);
		fillItem(copy, target);
		copy.addEventListener('click', () => {
			// クリップボードは権限や実行文脈で失敗しうる。落とさずに結果だけ伝える。
			// navigator.clipboard が無い環境では同期で TypeError が出るので、Promise の中で呼んで reject 側へ流す
			Promise.resolve().then(() => writeText(target.copyText)).then(
				() => { status.textContent = strings.shareMenu.COPY_DONE; },
				(error) => {
					status.textContent = strings.shareMenu.COPY_FAILED;
					warn('failed to copy share url', error);
				},
			);
		});
		menu.appendChild(copy);
	}
	list.appendChild(status);

	element.append(button, list);

	return {
		element,
		isOpen: popupMenu.isOpen,
		consumeKey: popupMenu.consumeKey,
		dispose: popupMenu.dispose,
	};
}
