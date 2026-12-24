/**
 * 自動送りの操作の帯。前へ・再生 / 停止・次へ・ループ・送る間隔を、ステージの下端に並べる。
 *
 * 計時や送りの判断は slideshow.js が持つ。ここは描画と入力の受け渡しだけで、
 * 押されたことをコールバックで伝え、setState / setSettings で状態を受け取る。
 *
 * 送る間隔のパネルは role="dialog" の中に radiogroup を置く。radio の慣例どおり、
 * 矢印キーで選び直すとその場で確定する。キーは consumeKey() で受ける。
 * ビュワー本体が document の捕捉フェーズで矢印キーと Escape を作品の移動と閉じるのに使っているため。
 */
import { createIcon } from '../../common/icons.js';
import {
	KEYS,
	SLIDESHOW_INTERVAL_CHOICES,
	SLIDESHOW_INTERVAL_CUSTOM,
	SLIDESHOW_INTERVAL_CUSTOM_RANGE,
} from '../../common/constants.js';
import { slideshowControlsIdleMs, slideshowIntervalSeconds, snapToRange } from '../../common/storage.js';
import { activeElementIn, hasFocusWithin, isFocused, isFocusVisible } from './focus.js';
import { hasModifier } from './navigation.js';
import { PLAY_TOGGLE_LOOKS, createPopupToggle, setButtonLook, setPlayToggleLook } from './control-parts.js';

/** 送る間隔の項目に並べる値。秒数の選択肢の後ろにカスタムを置く。 */
const INTERVAL_OPTIONS = Object.freeze([...SLIDESHOW_INTERVAL_CHOICES, SLIDESHOW_INTERVAL_CUSTOM]);

/** 送る間隔の項目の中で使うキー。選択を次 / 前へ動かすキーと、端へ動かすキー。 */
const RADIO_KEYS = Object.freeze({
	NEXT: Object.freeze(['ArrowDown', 'ArrowRight']),
	PREV: Object.freeze(['ArrowUp', 'ArrowLeft']),
	FIRST: 'Home',
	LAST: 'End',
});

/** スライダーの上で食い止めるキー。(通すと作品が移る。つまみを上下で動かす操作は諦める) */
const RANGE_BLOCKED_KEYS = Object.freeze([KEYS.PREV_WORK, KEYS.NEXT_WORK]);

/** 変わったら帯を出し直す設定。(帯の見た目と隠し方) 隠れたままだと、変えた結果が見えない */
const APPEARANCE_SETTING_KEYS = Object.freeze([
	'slideshowControlsTransparency',
	'slideshowControlsBlur',
	'slideshowButtonsTransparency',
	'slideshowButtonsBlur',
	'slideshowControlsHide',
	'slideshowControlsHideSeconds',
]);

/** 動きを減らす設定の問い合わせ */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** 進捗の線が伸びきるまでの時間を渡す CSS 変数 */
const DURATION_VAR = '--slideshow-duration';

/** カスタムのスライダーの軌道を、つまみの手前まで塗る割合を渡す CSS 変数。 */
const RANGE_FILL_VAR = '--slideshow-range-fill';

/**
 * つまみを離してから、つかんでいる扱いを終えるまでの待ち (ミリ秒)。
 * change は pointerup より後に届くので、その処理が済むまで待つ。
 */
const RANGE_RELEASE_MS = 0;

/** 割合を % へ直すときの掛け数。 */
const PERCENT = 100;

/**
 * 速度のボタンに出しうる秒数のうち、表示が一番長くなるもの。
 * 数字は等幅で描くので、整数 2 桁に小数を足した「上限の 1 刻み手前」(29.5) が最も長い。
 */
const WIDEST_SECONDS = SLIDESHOW_INTERVAL_CUSTOM_RANGE.max - SLIDESHOW_INTERVAL_CUSTOM_RANGE.step;

/**
 * @typedef {object} SlideshowControlsDeps
 * @property {Document} doc 対象のドキュメント
 * @property {HTMLElement} container 帯を差し込む先 (ステージ)
 * @property {HTMLElement} activityTarget ポインタの動きを見る要素 (overlay)。動いたら帯を出す
 * @property {object} strings 文言のカタログ (src/i18n)
 * @property {{slideshowInterval: number|string, slideshowIntervalCustom: number, slideshowLoop: boolean, slideshowControlsTransparency?: number, slideshowControlsBlur?: number, slideshowButtonsTransparency?: number, slideshowButtonsBlur?: number, slideshowControlsHide?: string, slideshowControlsHideSeconds?: number}} settings 正規化済みの設定
 * @property {() => void} onToggle 再生ボタンが押された
 * @property {(direction: 1|-1) => void} onStep 前へ (-1)・次へ (1) が押された
 * @property {(loop: boolean) => void} onLoopChange ループが切り替えられた
 * @property {(change: {slideshowInterval?: number|string, slideshowIntervalCustom?: number}) => void} onIntervalChange 送る間隔が選ばれた
 * @property {(open: boolean) => void} onPanelChange 送る間隔のパネルが開いた・閉じた
 * @property {(callback: () => void, ms: number) => unknown} setTimeout タイマーを張る
 * @property {(handle: unknown) => void} clearTimeout タイマーを外す
 * @property {(query: string) => {matches: boolean}} [matchMedia] メディアクエリの判定。無ければ動きを減らさない扱い
 */

/**
 * @typedef {object} SlideshowControls
 * @property {HTMLElement} element 帯の要素
 * @property {(settings: SlideshowControlsDeps['settings']) => void} setSettings ループと送る間隔の表示、隠すまでの時間を設定に合わせる
 * @property {(state: import('./slideshow.js').SlideshowState) => void} setState 再生状態と進捗の線を合わせる
 * @property {() => void} wake 帯を出し、隠すまでの計時をやり直す
 * @property {(event: KeyboardEvent) => boolean} consumeKey パネルが使ったキーなら true
 * @property {() => void} dispose 要素とリスナとタイマーを片付ける
 */

/**
 * 自動送りの操作の帯を作り、container の末尾へ差し込む。フォーカスは動かさない。
 * @param {SlideshowControlsDeps} deps 依存
 * @returns {SlideshowControls} 操作口
 */
export function createSlideshowControls(deps) {
	const { doc, strings } = deps;
	const text = strings.slideshow;
	/** 付けたリスナ。dispose でまとめて外す */
	const listeners = [];
	/** 送る間隔の設定値 (秒数かカスタム) */
	let interval = deps.settings.slideshowInterval;
	/** カスタムの秒数 */
	let customSeconds = deps.settings.slideshowIntervalCustom;
	/** スライダーのつまみをマウス・指でつかんでいるか */
	let grabbing = false;
	/** つかんでいる扱いを終えるタイマー。張っていなければ null */
	let releaseTimer = null;
	/** 入力の途中に届いた秒数を、欄とスライダーへまだ写していないか */
	let customStale = false;
	/** ループするか */
	let loop = deps.settings.slideshowLoop === true;
	/** 最後に受け取った設定。帯の見た目と隠し方が変わったかを比べる */
	let applied = deps.settings;
	/** 操作が無いまま隠すまでの待ち (ミリ秒)。隠さないなら null、0 ならカーソルが帯の位置にある間だけ出す */
	let idleMs = slideshowControlsIdleMs(deps.settings);
	/** カーソルが帯の上にあるか */
	let hovering = false;
	/** 隠すまでのタイマー。張っていなければ null */
	let idleTimer = null;
	/** 片付け済みか */
	let disposed = false;

	/**
	 * リスナを付け、dispose で外せるように覚える。
	 * @param {EventTarget} target 付ける先
	 * @param {string} type イベント名
	 * @param {(event: Event) => void} handler 受け手
	 * @param {boolean} [capture] 捕捉フェーズで受けるか
	 * @returns {void}
	 */
	function listen(target, type, handler, capture = false) {
		target.addEventListener(type, handler, capture);
		listeners.push({ target, type, handler, capture });
	}

	/**
	 * アイコンだけのボタンを作る。読み上げ名とマウスで見る名前の両方を付ける。
	 * @param {string} className クラス名
	 * @param {string} icon アイコンの名前
	 * @param {string} label 名前
	 * @returns {HTMLButtonElement} ボタン
	 */
	function iconButton(className, icon, label) {
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = className;
		setButtonLook(doc, button, icon, label);
		return button;
	}

	const element = doc.createElement('div');
	element.className = 'slideshow-controls';
	element.setAttribute('role', 'group');
	element.setAttribute('aria-label', text.CONTROLS);

	/* --- 進捗の線 -------------------------------------------------------- */
	const progress = doc.createElement('div');
	progress.className = 'slideshow-progress';
	progress.setAttribute('aria-hidden', 'true');

	/* --- 前へ・再生 / 停止・次へ・ループ --------------------------------- */
	const prev = iconButton('slideshow-prev', 'skipPrevious', text.PREV);
	listen(prev, 'click', () => deps.onStep(-1));

	const toggle = iconButton('slideshow-toggle', PLAY_TOGGLE_LOOKS.PAUSED.icon, text[PLAY_TOGGLE_LOOKS.PAUSED.labelKey]);
	listen(toggle, 'click', () => deps.onToggle());

	const next = iconButton('slideshow-next', 'skipNext', text.NEXT);
	listen(next, 'click', () => deps.onStep(1));

	const loopButton = iconButton('slideshow-loop', 'repeat', text.LOOP);
	listen(loopButton, 'click', () => {
		setLoop(!loop);
		deps.onLoopChange(loop);
	});

	/* --- 送る間隔 -------------------------------------------------------- */
	const speedWrap = doc.createElement('div');
	speedWrap.className = 'slideshow-speed-wrap';

	const speedButton = doc.createElement('button');
	speedButton.type = 'button';
	speedButton.className = 'slideshow-speed';
	speedButton.setAttribute('aria-haspopup', 'dialog');
	speedButton.setAttribute('aria-expanded', 'false');
	// 今の秒数と、一番長い表示を隠した文字を同じ箱に重ね、箱の幅を一番長い表示に揃える。
	// 整数 (3 秒) と小数 (12.5 秒) で文字幅が変わると、中央に置いた帯ごと左右へ揺れるため
	const speedText = doc.createElement('span');
	speedText.className = 'slideshow-speed-text';
	const speedLabel = doc.createElement('span');
	speedLabel.className = 'slideshow-speed-label';
	const speedSizer = doc.createElement('span');
	speedSizer.className = 'slideshow-speed-sizer';
	speedSizer.setAttribute('aria-hidden', 'true');
	speedSizer.textContent = text.seconds(WIDEST_SECONDS);
	speedText.append(speedLabel, speedSizer);
	speedButton.append(createIcon(doc, 'timer'), speedText);

	const panel = doc.createElement('div');
	panel.className = 'slideshow-speed-panel';
	panel.setAttribute('role', 'dialog');
	panel.setAttribute('aria-label', text.INTERVAL);
	panel.hidden = true;

	const radiogroup = doc.createElement('div');
	radiogroup.className = 'slideshow-speed-options';
	radiogroup.setAttribute('role', 'radiogroup');
	radiogroup.setAttribute('aria-label', text.INTERVAL);

	/** @type {HTMLButtonElement[]} 送る間隔の項目。INTERVAL_OPTIONS の並び */
	const options = INTERVAL_OPTIONS.map((value) => {
		const item = doc.createElement('button');
		item.type = 'button';
		item.className = 'slideshow-speed-option';
		item.setAttribute('role', 'radio');
		item.dataset.interval = String(value);
		item.textContent = value === SLIDESHOW_INTERVAL_CUSTOM ? text.CUSTOM : text.seconds(value);
		listen(item, 'click', () => choose(value));
		radiogroup.append(item);
		return item;
	});

	// スライダーと秒数の欄の 2 つの入力を持つので、見出しは label で包まず、それぞれに aria-label を付ける
	const custom = doc.createElement('div');
	custom.className = 'slideshow-custom';
	const customLabel = doc.createElement('span');
	customLabel.className = 'slideshow-custom-label';
	customLabel.setAttribute('aria-hidden', 'true');
	customLabel.textContent = text.CUSTOM_RANGE;
	const { min: customMin, max: customMax, step: customStep } = SLIDESHOW_INTERVAL_CUSTOM_RANGE;
	const range = doc.createElement('input');
	range.type = 'range';
	range.className = 'slideshow-custom-range';
	range.min = String(customMin);
	range.max = String(customMax);
	range.step = String(customStep);
	range.setAttribute('aria-label', text.CUSTOM_RANGE);
	// 秒数の欄。押すと数字を打て、上下キーと欄の矢印で刻みずつ増減できる
	const field = doc.createElement('input');
	field.type = 'number';
	field.className = 'slideshow-custom-value';
	field.min = String(customMin);
	field.max = String(customMax);
	field.step = String(customStep);
	field.setAttribute('inputmode', 'decimal');
	field.setAttribute('aria-label', text.CUSTOM_RANGE);
	custom.append(customLabel, range, field);

	/**
	 * スライダーの位置と読み上げを秒数に合わせる。軌道の塗りの割合も CSS 変数へ写す。
	 * @param {number} seconds 秒数
	 * @returns {void}
	 */
	function showRangeValue(seconds) {
		range.value = String(seconds);
		range.setAttribute('aria-valuetext', text.seconds(seconds));
		const ratio = (seconds - customMin) / (customMax - customMin);
		range.style.setProperty(RANGE_FILL_VAR, `${Math.round(ratio * PERCENT)}%`);
	}

	/**
	 * 欄とスライダーの両方を、今のカスタムの秒数に合わせる。
	 * @returns {void}
	 */
	function showCustomSeconds() {
		customStale = false;
		showRangeValue(customSeconds);
		field.value = String(customSeconds);
	}

	/**
	 * 欄とスライダーを今のカスタムの秒数に合わせる。入力の途中なら書き換えず、終わってから合わせる。
	 * 途中とみなすのは、つまみをつかんでいる間と、欄にフォーカスがある間。隠れているときは途中とみなさない。
	 * @returns {void}
	 */
	function syncCustomSeconds() {
		if (!custom.hidden && (grabbing || isFocused(doc, field))) {
			customStale = true;
			return;
		}
		showCustomSeconds();
	}

	/**
	 * つかんでいる扱いを終える。
	 * @returns {void}
	 */
	function endGrab() {
		cancelRelease();
		grabbing = false;
	}

	/**
	 * つかんでいる扱いを終えるタイマーを外す。
	 * @returns {void}
	 */
	function cancelRelease() {
		if (releaseTimer === null) return;
		deps.clearTimeout(releaseTimer);
		releaseTimer = null;
	}

	/**
	 * つまみが離された。動かしていれば続けて change が届くので、それを待ってから、写していない秒数へ合わせる。
	 * @returns {void}
	 */
	function onRangeRelease() {
		if (!grabbing || releaseTimer !== null) return;
		releaseTimer = deps.setTimeout(() => {
			endGrab();
			if (customStale) syncCustomSeconds();
		}, RANGE_RELEASE_MS);
	}

	/**
	 * 秒数の欄に打たれた値を数として読む。空・数でなければ null。
	 * @returns {number|null} 秒数
	 */
	function readField() {
		const raw = String(field.value ?? '').trim();
		if (raw === '') return null;
		const seconds = Number(raw);
		return Number.isFinite(seconds) ? seconds : null;
	}

	/**
	 * カスタムの秒数を確定する。今の値と同じなら表示を整えるだけで知らせない。
	 * @param {number} seconds 秒数 (範囲と刻みへ寄せ済み)
	 * @returns {void}
	 */
	function commitCustom(seconds) {
		const changed = seconds !== customSeconds;
		customSeconds = seconds;
		renderInterval();
		showCustomSeconds();
		if (changed) deps.onIntervalChange({ slideshowIntervalCustom: seconds });
	}

	// スライダーは動かしている間は表示だけ。離したとき (change) に確定する
	listen(range, 'input', () => {
		const seconds = Number(range.value);
		showRangeValue(seconds);
		field.value = String(seconds);
	});
	listen(range, 'pointerdown', () => {
		cancelRelease();
		grabbing = true;
	});
	// 動かさずに離した・指が外へ出て取り消されたときは change が来ないので、離したことも別に受ける
	listen(range, 'pointerup', onRangeRelease);
	listen(range, 'pointercancel', onRangeRelease);
	listen(range, 'blur', onRangeRelease);
	listen(range, 'change', () => {
		endGrab();
		const seconds = Number(range.value);
		if (!Number.isFinite(seconds)) return;
		commitCustom(seconds);
	});
	// 秒数の欄は、打っている間は範囲の中の値だけつまみへ写し、確定 (change) で範囲と刻みへ寄せる
	listen(field, 'input', () => {
		const seconds = readField();
		if (seconds === null || seconds < customMin || seconds > customMax) return;
		showRangeValue(seconds);
	});
	listen(field, 'change', () => {
		const seconds = readField();
		if (seconds === null) {
			showCustomSeconds();
			return;
		}
		commitCustom(snapToRange(seconds, SLIDESHOW_INTERVAL_CUSTOM_RANGE, customSeconds));
	});
	listen(field, 'blur', () => {
		if (customStale) syncCustomSeconds();
	});

	panel.append(radiogroup, custom);
	speedWrap.append(speedButton, panel);
	element.append(progress, prev, toggle, next, loopButton, speedWrap);

	/**
	 * 選んでいる項目の位置。設定が選択肢に無ければ先頭を返す。
	 * @returns {number} INTERVAL_OPTIONS の位置
	 */
	function selectedIndex() {
		return Math.max(0, INTERVAL_OPTIONS.indexOf(interval));
	}

	/**
	 * 送る間隔の表示 (ボタン・項目の印・欄とスライダー) を今の値に合わせる。
	 * 選んでいる項目だけを Tab で止まる位置にする。欄とスライダーは、入力の途中なら終わってから合わせる。
	 * @returns {void}
	 */
	function renderInterval() {
		const seconds = slideshowIntervalSeconds({ slideshowInterval: interval, slideshowIntervalCustom: customSeconds });
		const label = text.seconds(seconds);
		speedLabel.textContent = label;
		const name = `${text.INTERVAL}: ${label}`;
		speedButton.setAttribute('aria-label', name);
		speedButton.title = name;
		const selected = selectedIndex();
		options.forEach((item, at) => {
			const checked = INTERVAL_OPTIONS[at] === interval;
			item.setAttribute('aria-checked', String(checked));
			item.setAttribute('tabindex', at === selected ? '0' : '-1');
		});
		custom.hidden = interval !== SLIDESHOW_INTERVAL_CUSTOM;
		syncCustomSeconds();
	}

	/**
	 * 送る間隔の項目を選ぶ。選び直したときだけ知らせる。
	 * @param {number|string} value INTERVAL_OPTIONS の値
	 * @returns {void}
	 */
	function choose(value) {
		if (value === interval) return;
		interval = value;
		renderInterval();
		deps.onIntervalChange({ slideshowInterval: value });
	}

	/**
	 * ループの表示を合わせる。
	 * @param {boolean} next ループするか
	 * @returns {void}
	 */
	function setLoop(next) {
		loop = next;
		loopButton.setAttribute('aria-pressed', String(next));
	}

	// 開いている間は帯を隠さず、閉じたら隠すまでの計時をやり直す。開いたら選んでいる項目へ。そのまま矢印で選び直せる
	const speedPanel = createPopupToggle({
		doc,
		wrap: speedWrap,
		button: speedButton,
		popup: panel,
		focusOnOpen: () => options[selectedIndex()],
		onChange: (open) => {
			if (open) showControls();
			else scheduleIdle();
			deps.onPanelChange(open);
		},
	});

	/* --- 自動で隠す ------------------------------------------------------ */

	/**
	 * 隠すまでのタイマーを外す。
	 * @returns {void}
	 */
	function cancelIdle() {
		if (idleTimer === null) return;
		deps.clearTimeout(idleTimer);
		idleTimer = null;
	}

	/**
	 * 隠すまでの計時をやり直す。隠さない設定なら計時を止めるだけにする。
	 * @returns {void}
	 */
	function scheduleIdle() {
		if (disposed) return;
		cancelIdle();
		if (idleMs === null) return;
		idleTimer = deps.setTimeout(onIdle, idleMs);
	}

	/**
	 * 帯の中に、キーボードで操作しているフォーカス (輪郭が出ている状態) があるか。
	 * マウスや指で押したボタンに残るフォーカスは数えない。判定できないときも数えない。
	 * @returns {boolean} キーボードのフォーカスがあれば true
	 */
	function hasKeyboardFocusWithin() {
		return hasFocusWithin(doc, element) && isFocusVisible(activeElementIn(doc, element));
	}

	/**
	 * 待ち終えたら隠す。カーソルが乗っている・キーボードのフォーカスがある・パネルが開いている間は隠さない。
	 * (それぞれが終わったときに計時をやり直す)
	 * @returns {void}
	 */
	function onIdle() {
		idleTimer = null;
		if (hovering || speedPanel.isOpen() || hasKeyboardFocusWithin()) return;
		element.dataset.idle = '';
	}

	/**
	 * 帯を見える状態へ戻す。
	 * @returns {void}
	 */
	function showControls() {
		delete element.dataset.idle;
	}

	/**
	 * 帯を出し、隠すまでの計時をやり直す。
	 * @returns {void}
	 */
	function wake() {
		if (disposed) return;
		showControls();
		scheduleIdle();
	}

	/**
	 * ポインタが帯の位置にあるか。隠れている帯は pointerenter を受け取れないので、座標で見る。
	 * @param {PointerEvent} event ポインタの操作
	 * @returns {boolean} 帯の位置にあれば true
	 */
	function isOverControls(event) {
		const rect = element.getBoundingClientRect();
		return event.clientX >= rect.left && event.clientX <= rect.right
			&& event.clientY >= rect.top && event.clientY <= rect.bottom;
	}

	/**
	 * ビュワーの上でポインタが動いた・押されたときに帯を出す。
	 * 待ちが 0 なら出した直後に隠れて押せないので、帯の位置にある間だけ出す。
	 * @param {PointerEvent} event ポインタの操作
	 * @returns {void}
	 */
	function onPointerActivity(event) {
		if (idleMs !== 0) {
			wake();
			return;
		}
		const over = isOverControls(event);
		if (!over && !hovering) return;
		hovering = over;
		if (over) wake();
		else scheduleIdle();
	}

	listen(deps.activityTarget, 'pointermove', onPointerActivity);
	listen(deps.activityTarget, 'pointerdown', onPointerActivity);
	listen(element, 'pointerenter', () => {
		hovering = true;
		showControls();
	});
	listen(element, 'pointerleave', () => {
		hovering = false;
		scheduleIdle();
	});
	listen(element, 'focusin', wake);
	listen(element, 'focusout', (event) => {
		const target = event.relatedTarget;
		if (target && element.contains(target)) return;
		scheduleIdle();
	});

	/* --- 進捗の線 -------------------------------------------------------- */

	/**
	 * 動きを減らす設定になっているか。判定の口が無ければ減らさない。
	 * @returns {boolean} 減らすなら true
	 */
	function prefersReducedMotion() {
		return deps.matchMedia?.(REDUCED_MOTION_QUERY)?.matches === true;
	}

	/**
	 * 進捗の線を 0 から描き直す。走っている印を外して幅を読み直し、
	 * 縮んだ状態を一度描かせてから、伸びる時間を入れて印を付け直す。
	 * @param {number} durationMs 伸びきるまでの時間 (ミリ秒)
	 * @returns {void}
	 */
	function restartProgress(durationMs) {
		delete progress.dataset.running;
		if (prefersReducedMotion()) return;
		// 読むだけで描き直しが起きる。印の付け外しが 1 回の描画にまとまると線が 0 へ戻らない
		void progress.offsetWidth;
		progress.style.setProperty(DURATION_VAR, `${durationMs}ms`);
		progress.dataset.running = '';
	}

	/**
	 * 再生ボタンの見た目を再生状態に合わせる。ボタンは「押すと何になるか」を示す。
	 * @param {boolean} playing 再生中か
	 * @returns {void}
	 */
	function setPlaying(playing) {
		setPlayToggleLook(doc, toggle, playing, text);
	}

	/**
	 * 押されたキーで選ぶ項目の位置を決める。端から先は反対の端へ回る。
	 * @param {string} key 押されたキー
	 * @returns {number|null} 選ぶ項目の位置。選択を動かすキーでなければ null
	 */
	function radioTargetIndex(key) {
		const current = selectedIndex();
		const last = INTERVAL_OPTIONS.length - 1;
		if (key === RADIO_KEYS.FIRST) return 0;
		if (key === RADIO_KEYS.LAST) return last;
		if (RADIO_KEYS.NEXT.includes(key)) return current === last ? 0 : current + 1;
		if (RADIO_KEYS.PREV.includes(key)) return current === 0 ? last : current - 1;
		return null;
	}

	setLoop(loop);
	renderInterval();
	deps.container.append(element);
	wake();

	return {
		element,

		/**
		 * ループと送る間隔の表示、隠すまでの時間を設定に合わせる。コールバックは呼ばない。
		 * 送る間隔が今の値と同じなら、間隔の表示には触らない。(打ちかけの値や動かしている途中のつまみを戻さない)
		 * 帯の見た目か隠し方が変わったときは、帯を出して計時をやり直す。
		 * @param {SlideshowControlsDeps['settings']} settings 正規化済みの設定
		 * @returns {void}
		 */
		setSettings(settings) {
			setLoop(settings.slideshowLoop === true);
			if (settings.slideshowInterval !== interval || settings.slideshowIntervalCustom !== customSeconds) {
				interval = settings.slideshowInterval;
				customSeconds = settings.slideshowIntervalCustom;
				renderInterval();
			}
			const changed = APPEARANCE_SETTING_KEYS.some((key) => applied[key] !== settings[key]);
			applied = settings;
			if (!changed) return;
			idleMs = slideshowControlsIdleMs(settings);
			wake();
		},

		/**
		 * 再生状態と進捗の線を合わせる。計時の長さが届くたびに線を 0 から描き直し、null なら消す。
		 * @param {import('./slideshow.js').SlideshowState} state 自動送りの状態
		 * @returns {void}
		 */
		setState(state) {
			setPlaying(state.playing === true);
			if (typeof state.durationMs === 'number') restartProgress(state.durationMs);
			else delete progress.dataset.running;
		},

		wake,

		/**
		 * キーを食い止める。ビュワー本体のキー操作 (Escape で閉じる・矢印で送る) より先に呼ばれ、
		 * true を返したときは本体が反応してはいけない。パネルを開いているときだけ食い止める。
		 * 矢印と端のキーで選び直すのは項目の上だけで、押し続けて繰り返し届く分は食い止めるだけにする。
		 * スライダーの上の上下は作品を送らせないよう食い止め、
		 * 左右と端のキーは、つまみを動かす既定の動作に任せるので false を返す。
		 * 秒数の欄の上のキーは、上下で値を増減する既定の動作に任せるので、Escape 以外は false を返す。
		 * Alt / Ctrl / Meta 付きのキーは、ブラウザと OS の操作なので、Escape 以外は false を返す。
		 * @param {KeyboardEvent} event キー
		 * @returns {boolean} 食い止めたなら true
		 */
		consumeKey(event) {
			if (!speedPanel.isOpen()) return false;
			if (event.key === KEYS.CLOSE) {
				event.preventDefault?.();
				speedPanel.close(true);
				return true;
			}
			if (hasModifier(event)) return false;
			const target = event.composedPath?.()[0];
			if (target === range) {
				if (!RANGE_BLOCKED_KEYS.includes(event.key)) return false;
				event.preventDefault?.();
				return true;
			}
			// 選び直すのは項目の上で押されたときだけ。速度のボタンなどの上では本体へ渡す
			if (!options.includes(target)) return false;
			const targetIndex = radioTargetIndex(event.key);
			if (targetIndex === null) return false;
			event.preventDefault?.();
			// 押し続けて繰り返し届く分では選び直さない。(作品も送らせない)
			if (event.repeat === true) return true;
			choose(INTERVAL_OPTIONS[targetIndex]);
			options[targetIndex].focus();
			return true;
		},

		/**
		 * 要素を外し、付けたリスナとタイマーを片付ける。パネルが開いていても onPanelChange は呼ばない。
		 * @returns {void}
		 */
		dispose() {
			if (disposed) return;
			disposed = true;
			cancelIdle();
			endGrab();
			speedPanel.dispose();
			for (const { target, type, handler, capture } of listeners) target.removeEventListener(type, handler, capture);
			listeners.length = 0;
			element.remove();
		},
	};
}
