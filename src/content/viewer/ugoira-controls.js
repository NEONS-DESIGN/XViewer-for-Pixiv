/**
 * うごイラの操作の帯。再生 / 一時停止・シークバー・コマ数・再生速度を下端に並べる。
 *
 * 再生そのもの (コマ送り・時刻の計算) は ugoira.js が持つ。ここは描画と入力の受け渡しだけで、
 * 押された・動かされたことをコールバックで伝え、ugoira.js から set* で状態を受け取る。
 *
 * 再生速度のメニューは role="menu" を名乗るので WAI-ARIA の menu パターンに従う:
 * 開いたら選んでいる項目へフォーカスし、上下キーで移動、Home / End で端へ、Escape で閉じてボタンへ戻す。
 * キーは consumeKey() で受ける。ビュワー本体が document の捕捉フェーズで上下キーを作品の移動に使っているため。
 */
import { UGOIRA_PLAYBACK_RATES, DEFAULT_UGOIRA_RATE } from '../../common/constants.js';
import { createPopupMenu, setPlayToggleLook } from './control-parts.js';

/** シークバーの塗り分けを渡す CSS 変数。(再生済み / 読み込み済み の位置を % で持つ) */
const SEEK_VARS = Object.freeze({
	PLAYED: '--seek-played',
	LOADED: '--seek-loaded',
});

/** 割合を % にするときの分母。 */
const PERCENT = 100;

/**
 * 0 始まりの位置を、シークバーの塗り分けに使う % にする。コマが 1 つなら端まで塗る。
 * @param {number} index 位置 (0 始まり)
 * @param {number} total 全体の数
 * @returns {number} 0-100 の %
 */
export function seekPercent(index, total) {
	if (total <= 1) return PERCENT;
	return Math.min(PERCENT, Math.max(0, (index / (total - 1)) * PERCENT));
}

/**
 * @typedef {object} UgoiraControlsDeps
 * @property {Document} doc 対象のドキュメント
 * @property {object} strings 文言のカタログ (src/i18n)
 * @property {number} [rate] 最初の再生速度。無ければ等速
 * @property {() => void} onToggle 再生ボタンが押された
 * @property {() => void} onSeekStart マウス・指でシークバーをつかんだ (離すまで再生を止める)
 * @property {(index: number) => void} onSeek シークバーで位置が選ばれた (0 始まりのコマ番号)
 * @property {() => void} onSeekEnd シークバーを離した
 * @property {(rate: number) => void} onRate 再生速度が選ばれた
 */

/**
 * うごイラの操作の帯を作る。呼んだ時点では element を返すだけで、どこへも差し込まない。
 * @param {UgoiraControlsDeps} deps 依存
 * @returns {{
 *   element: HTMLElement,
 *   setPlaying: (playing: boolean) => void,
 *   setFrame: (index: number, total: number) => void,
 *   setLoaded: (count: number, total: number) => void,
 *   consumeKey: (event: KeyboardEvent) => boolean,
 *   dispose: () => void,
 * }}
 */
export function createUgoiraControls(deps) {
	const { doc, strings } = deps;
	const text = strings.ugoira;
	/** 今の再生速度 */
	let rate = UGOIRA_PLAYBACK_RATES.includes(deps.rate) ? deps.rate : DEFAULT_UGOIRA_RATE;
	/** シークバーをマウス・指でつかんでいるか */
	let grabbing = false;
	/** 再生中か。再生中は読み上げ用の値 (aria-valuetext) をコマごとには書かない */
	let playing = false;
	/** 最後に受け取った今のコマ番号 (0 始まり) */
	let lastIndex = 0;
	/** 最後に受け取った全体のコマ数。-1 はまだ受け取っていない */
	let lastTotal = -1;

	const element = doc.createElement('div');
	element.className = 'ugoira-controls';
	element.setAttribute('role', 'group');
	element.setAttribute('aria-label', text.CONTROLS);

	/* --- 再生 / 一時停止 ------------------------------------------------- */
	const toggle = doc.createElement('button');
	toggle.type = 'button';
	toggle.className = 'ugoira-toggle';
	toggle.addEventListener('click', () => deps.onToggle());

	/* --- シークバー ------------------------------------------------------ */
	const seek = doc.createElement('input');
	seek.type = 'range';
	seek.className = 'ugoira-seek';
	seek.min = '0';
	seek.max = '0';
	seek.step = '1';
	seek.value = '0';
	seek.setAttribute('aria-label', text.SEEK);

	/**
	 * 今のコマを読み上げ用の値へ写す。
	 * @returns {void}
	 */
	function writeValueText() {
		seek.setAttribute('aria-valuetext', text.frame(lastIndex + 1, Math.max(0, lastTotal)));
	}

	/**
	 * つかんでいた状態を終える。離した・取り消された・フォーカスが外れたのどれでも 1 回だけ伝える。
	 * つかんでいる間は動かさなかったつまみを、今のコマへ合わせ直す。(読めていない位置で離されたとき)
	 * @returns {void}
	 */
	function release() {
		if (!grabbing) return;
		grabbing = false;
		seek.value = String(lastIndex);
		deps.onSeekEnd();
	}

	seek.addEventListener('pointerdown', () => {
		grabbing = true;
		deps.onSeekStart();
	});
	seek.addEventListener('input', () => {
		deps.onSeek(Number(seek.value));
		// キーで動かしたときも、移った先を読み上げる
		writeValueText();
	});
	// フォーカスが来たときに再生中の古い値を読ませない
	seek.addEventListener('focus', writeValueText);
	// 離したときは change が来る。指が外へ出て取り消されたときは change が来ないので両方で終える
	seek.addEventListener('change', release);
	seek.addEventListener('pointerup', release);
	seek.addEventListener('pointercancel', release);
	seek.addEventListener('blur', release);

	/* --- コマ数 ---------------------------------------------------------- */
	// 読み上げはシークバーの aria-valuetext が同じことを伝えるので、ここは目で見る用
	const counter = doc.createElement('span');
	counter.className = 'ugoira-frame';
	counter.setAttribute('aria-hidden', 'true');

	/* --- 再生速度 -------------------------------------------------------- */
	const rateWrap = doc.createElement('div');
	rateWrap.className = 'ugoira-rate-wrap';

	const rateButton = doc.createElement('button');
	rateButton.type = 'button';
	rateButton.className = 'ugoira-rate';
	rateButton.setAttribute('aria-haspopup', 'menu');
	rateButton.setAttribute('aria-expanded', 'false');

	const menu = doc.createElement('div');
	menu.className = 'ugoira-rate-menu';
	menu.setAttribute('role', 'menu');
	menu.setAttribute('aria-label', text.RATE);
	menu.hidden = true;

	/** @type {HTMLButtonElement[]} 速度の項目。UGOIRA_PLAYBACK_RATES の並び */
	const items = UGOIRA_PLAYBACK_RATES.map((value) => {
		const item = doc.createElement('button');
		item.type = 'button';
		item.className = 'ugoira-rate-item';
		item.setAttribute('role', 'menuitemradio');
		item.dataset.rate = String(value);
		const label = doc.createElement('span');
		label.textContent = text.rate(value);
		item.append(label);
		if (value === DEFAULT_UGOIRA_RATE) {
			// 等速がどれかを文字でも示す。倍率の数字だけでは迷う
			const normal = doc.createElement('span');
			normal.className = 'ugoira-rate-normal';
			normal.textContent = text.NORMAL;
			item.append(normal);
		}
		item.addEventListener('click', () => {
			setRate(value);
			deps.onRate(value);
			rateMenu.close(true);
		});
		menu.append(item);
		return item;
	});

	// 開いたら選んでいる項目へ。そのまま上下で選び直せる
	const rateMenu = createPopupMenu({
		doc,
		wrap: rateWrap,
		button: rateButton,
		popup: menu,
		items,
		focusOnOpen: () => items[UGOIRA_PLAYBACK_RATES.indexOf(rate)],
	});

	rateWrap.append(rateButton, menu);
	element.append(toggle, seek, counter, rateWrap);

	/**
	 * 再生ボタンの見た目を再生状態に合わせる。ボタンは「押すと何になるか」を示す。
	 * @param {boolean} next 再生中か
	 * @returns {void}
	 */
	function setPlaying(next) {
		playing = next;
		setPlayToggleLook(doc, toggle, next, text);
		// 止まったら今のコマを読み上げ用の値へ入れる。(再生中はコマごとに書かない)
		if (!next) writeValueText();
	}

	/**
	 * 今のコマをシークバーとコマ数へ写す。つかんでいる間はつまみを動かさない。(指の下から逃げる)
	 * 読み上げ用の値は、止まっているときとつかんでいるときだけ書く。再生中に書くと読み上げが鳴り続ける
	 * @param {number} index 今のコマ番号 (0 始まり)
	 * @param {number} total 全体のコマ数
	 * @returns {void}
	 */
	function setFrame(index, total) {
		if (total !== lastTotal) seek.max = String(Math.max(0, total - 1));
		lastIndex = index;
		lastTotal = total;
		if (!grabbing) seek.value = String(index);
		seek.style.setProperty(SEEK_VARS.PLAYED, `${seekPercent(index, total)}%`);
		if (!playing || grabbing) writeValueText();
		counter.textContent = `${index + 1} / ${total}`;
	}

	/**
	 * 読み込み済みの範囲をシークバーの塗りへ写す。読み込み済みより先へは飛べない。
	 * @param {number} count 再生できるコマの数
	 * @param {number} total 全体のコマ数
	 * @returns {void}
	 */
	function setLoaded(count, total) {
		seek.style.setProperty(SEEK_VARS.LOADED, `${seekPercent(count - 1, total)}%`);
	}

	/**
	 * 速度の表示を合わせる。ボタンには今の倍率を、項目には選んでいる印を出す。
	 * @param {number} next 再生速度
	 * @returns {void}
	 */
	function setRate(next) {
		rate = next;
		rateButton.textContent = text.rate(next);
		const label = `${text.RATE}: ${text.rate(next)}`;
		rateButton.setAttribute('aria-label', label);
		rateButton.title = label;
		items.forEach((item, at) => item.setAttribute('aria-checked', String(UGOIRA_PLAYBACK_RATES[at] === next)));
	}

	setPlaying(true);
	setFrame(0, 0);
	setRate(rate);

	return {
		element,
		setPlaying,
		setFrame,
		setLoaded,

		/** 速度のメニューが使うキーを食い止める。開いているときだけ true を返しうる */
		consumeKey: rateMenu.consumeKey,

		/**
		 * 外へ張ったリスナを外す。要素は持ち主 (ugoira.js) が外す。
		 * @returns {void}
		 */
		dispose() {
			rateMenu.dispose();
			grabbing = false;
		},
	};
}
