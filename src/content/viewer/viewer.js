/**
 * モーダルビュワー本体。
 *
 * pixiv の CSS と相互に干渉しないよう Shadow DOM の中に閉じ込める。
 * 開く・閉じるとキーボード操作だけを持ち、中身の描画は各ペインに任せる。
 */
// 配色トークン (common/tokens.css) は設定画面と共通。viewer.css より前に置き、変数を先に定義する
import tokensCss from '../../common/tokens.css';
import viewerCss from './viewer.css';
import noticeCss from '../../common/notice.css';
import {
	HOST_ELEMENT_ID,
	FOCUSABLE_SELECTOR,
	HIDDEN_SELECTOR,
	INERT_ATTRIBUTE,
	IMAGE_QUALITY,
	KEYS,
	LOADING_STATUS_DELAY_MS,
	NEIGHBOR_PREFETCH_TTL_MS,
	POPUP_THEMES,
	PRESS_PREFETCH_TTL_MS,
	SIDEBAR_SCROLL,
	STATUS_KINDS,
	INERT_SELECTOR,
	VIEWER_CSS_SETTINGS,
	DEFAULT_UGOIRA_RATE,
	SLIDESHOW_MODES,
	SLIDESHOW_SAVE_DELAY_MS,
} from '../../common/constants.js';
import { NAV_EVENTS } from '../../common/page-events.js';
import { createIcon } from '../../common/icons.js';
import { currentLocalePrefix } from '../../common/locale.js';
import { warn } from '../../common/log.js';
import { navZoneSizesOf, saveSetting } from '../../common/storage.js';
import { getJson, FRESH_FETCH_INIT } from '../../pixiv/client.js';
import { clearUserCache } from '../../pixiv/user.js';
import { PIXIV_ERROR_KINDS } from '../../pixiv/errors.js';
import { artworkPath, illustUrl, regularUrlFromThumbnail } from '../../pixiv/endpoints.js';
import { fetchIllustPages, fetchUgoiraMeta } from '../../pixiv/illust-assets.js';
import { normalizeDetail, ILLUST_TYPES } from '../../pixiv/normalize.js';
import { createPageSync } from '../page-sync.js';
import { readSession } from '../session.js';
import { el, btn, createAlert, externalLink } from './dom.js';
import { isRendered } from './focus.js';
import {
	renderWork,
	rerenderMain,
	disposeAll,
	movePage,
	canMovePage,
	currentPage,
	consumeKey,
	showPage,
	pageCount,
	hasCommentDraft,
} from './panes.js';
import { blockReason } from './blocked.js';
import { createZoomLayer } from './zoom.js';
import { createNavigation } from './navigation.js';
import { createNavZones, eventPathMatches } from './nav-zones.js';
import { createImageWarmer } from './image-warmer.js';
import { createPrefetchSlot } from './prefetch-slot.js';
import { createSlideshow } from './slideshow.js';
import { createSlideshowControls } from './slideshow-controls.js';

/** ホストページのスクロールを止めるために body へ付ける style。 */
const BODY_LOCK_STYLE = 'overflow:hidden';

/** サイドバーの id。引き出すボタンの aria-controls から指す。Shadow DOM の中なのでページの id とは衝突しない */
const SIDEBAR_ELEMENT_ID = 'xviewer-sidebar';

/** キーをそのまま入力に使う要素。ここにフォーカスがある間はビュワーの割り当てを効かせない。 */
const TEXT_ENTRY_TAGS = Object.freeze(['TEXTAREA', 'INPUT']);

/**
 * 入力欄の中でも素通しするキー。
 * Tab を止めるとフォーカスが Shadow DOM の外 (背後の pixiv) へ抜ける。
 * Escape を止めると空の入力欄でビュワーが閉じなくなる。
 * 割り込みたい側 (ピッカー・書きかけの文章) は consumeKey() が手前で食い止める。
 */
const TEXT_ENTRY_PASSTHROUGH_KEYS = Object.freeze([KEYS.FOCUS_NEXT, KEYS.CLOSE]);

/**
 * レンジ (うごイラのシークバー) にフォーカスがあっても、本体の割り当てへ通すキー。
 * 左右はレンジが 1 コマずつ動かすのに使い、上下は今までどおり作品の移動にする。
 * (上下までレンジに取られると、シークバーを触った後に作品を送れなくなる)
 */
const RANGE_PASSTHROUGH_KEYS = Object.freeze([KEYS.PREV_WORK, KEYS.NEXT_WORK]);

/**
 * 設定のうち、変わったら今開いている作品を描き直す必要があるもの。
 * closeOnBackdrop は押されたときに読むので入れない。popupTheme はビュワーに関係ない
 */
const RERENDER_SETTING_KEYS = Object.freeze(['imageQuality', 'prefetch', 'prefetchCustom', 'showSidebar', 'clickZoom']);

/**
 * 変わったらサイドバーごと組み直す設定。(それ以外は主役のペインだけ作り直す)
 * 覚えている作品詳細のいいね・ブックマークは、開いてから押した分が反映されていないので、
 * 組み直すときは作品詳細から取り直す
 */
const SIDEBAR_RERENDER_SETTING_KEYS = Object.freeze(['showSidebar']);

/**
 * 変わったら自動送りの計時をやり直す設定。(モードと送る間隔)
 * ループは次の送りで読むだけなので入れない。入れると切り替えるたびに進捗の線が 0 へ戻る
 */
const SLIDESHOW_TIMING_SETTING_KEYS = Object.freeze(['slideshow', 'slideshowInterval', 'slideshowIntervalCustom']);

/** 自動送りの計時を止める理由。 */
const SLIDESHOW_SUSPEND = Object.freeze({
	ZOOM: 'zoom',
	HIDDEN: 'hidden',
	TYPING: 'typing',
	PANEL: 'panel',
});

/** タブが隠れているときの document.visibilityState */
const HIDDEN_VISIBILITY_STATE = 'hidden';

/** INPUT のうち、文字を打たないレンジ (シークバー・スライダー) の type */
const RANGE_INPUT_TYPE = 'range';

/** % で持つ設定 (画面端のクリック領域の幅) を 0-1 の割合へ直すときの分母。 */
const PERCENT = 100;

/**
 * 作品詳細を取得するときの fetch の init。
 * 開いた直後の取得は他の通信より先に進めたいので、優先度を上げる。
 */
const DETAIL_FETCH_INIT = Object.freeze({ ...FRESH_FETCH_INIT, priority: 'high' });

/** 隣の作品の詳細を先読みするときの fetch の init。今見ている作品の読み込みより後に回す。 */
const NEIGHBOR_DETAIL_FETCH_INIT = Object.freeze({ ...FRESH_FETCH_INIT, priority: 'low' });

/** 隣の作品の 1 枚目を読んでおく Image の fetchPriority。今見ている作品の読み込みより後に回す。 */
const NEIGHBOR_IMAGE_PRIORITY = 'low';

/** 押された作品の 1 枚目を先に読む Image の fetchPriority。このあと画面に出す画像なので優先度を上げる。 */
const PRESSED_IMAGE_PRIORITY = 'high';

/**
 * ステージの中で押しても閉じない要素。
 *
 * ステージの余白を押すと閉じるが、主役のペイン (.frame / .ugoira / .blocked) は
 * ステージ一杯に広がっているので「押された要素がステージ自身か」では判定できない。
 * 代わりに「画像そのものと操作部品と文言の上でなければ余白」とみなす。
 * `.blocked-backdrop` は見られない作品の背後に敷くぼかしで、画像本体ではないので除く。
 * `.counter` (1/32) と `.pane-error` / `.status` (文言) は p なので、入れておかないと
 * 読もうとして押しただけで閉じる。
 */
const KEEP_OPEN_SELECTOR = [
	'img:not(.blocked-backdrop)',
	'canvas',
	'video',
	'button',
	'a',
	'.blocked-panel',
	'.ugoira-controls',
	'.slideshow-controls',
	'.counter',
	'.pane-error',
	'.status',
].join(', ');

/**
 * @typedef {object} ViewerDeps
 * @property {Document} doc 対象のドキュメント
 * @property {object} settings 設定
 * @property {object} strings 文言のカタログ (src/i18n)
 * @property {() => void} onRequestClose 閉じたいときに呼ばれる (履歴を戻す役は呼び出し側)
 * @property {(workId: string) => void} onNavigate 上下キーで作品が切り替わったときに呼ばれる (URL の差し替えは呼び出し側)
 * @property {() => boolean} canExtendSequence グリッドの端で全作品の並びへ広げてよいか (タグ絞り込み中は false)
 * @property {(current: import('../sequence.js').Sequence) => Promise<import('../sequence.js').Sequence>} extendSequence 端で全作品の並びへ広げる
 * @property {(url: string, deps?: object, init?: RequestInit) => Promise<object>} [getJsonImpl] 作品詳細の取得。テストから通信させないために使う
 * @property {(userId: string, lang: string) => Promise<object>} [fetchUser] 作者情報の取得。テストから通信させないために使う
 * @property {() => void} [clearUserCache] 覚えた作者情報を捨てる。既定は pixiv/user.js の clearUserCache
 * @property {(fn: Function, ms: number) => number} [setTimeout] 遅延実行の差し替え。既定は window.setTimeout
 * @property {(id: number) => void} [clearTimeout] 上の取り消し。既定は window.clearTimeout
 * @property {() => HTMLImageElement} [createImage] 隣の作品の画像を読んでおく Image の工場。Node には Image が無い
 * @property {(key: string, value: unknown) => Promise<boolean>} [saveSetting] 設定の保存。既定は common/storage.js の saveSetting
 * @property {(userId: string) => void} [requestRecommend] pixiv 本体の「おすすめユーザー」欄を頼む。既定は注入スクリプトへのイベント
 * @property {(workId: string) => string|null} [thumbnailOf] 後ろの一覧に出ている作品のサムネイルの URL を返す。上下キーで送ったときに 1 枚目を先に読み始めるのに使う
 * @property {import('../page-sync.js').PageSync} [pageSync] フォローとブックマークを後ろのページの表示へ写す口
 */

/**
 * イベントが「押しても閉じない要素」の上で起きたか。
 * ボタンの click 処理が中のアイコンを差し替えると、ステージへ届いた時点の event.target は
 * 文書から外れていて closest() ではボタンを辿れないので、発火した時点の道筋で見る。
 * @param {Event} event click / pointerdown
 * @param {EventTarget} boundary ここより外側 (ステージ自身と祖先) は見ない
 * @returns {boolean} 閉じない要素の上なら true
 */
function eventKeepsOpen(event, boundary) {
	return eventPathMatches(event, boundary, KEEP_OPEN_SELECTOR);
}

/**
 * イベントが最初に届いた要素。
 * Shadow DOM の中の要素は document で受けると event.target がホストになるため composedPath() で見る。
 * @param {Event} event イベント
 * @returns {EventTarget|null} 最初に届いた要素。道筋が引けなければ null
 */
function originalTarget(event) {
	return (typeof event.composedPath === 'function' ? event.composedPath()[0] : null) ?? null;
}

/**
 * キーがレンジ (うごイラのシークバー) の上で押されたか。
 * @param {KeyboardEvent} event キー
 * @returns {boolean} レンジの上なら true
 */
export function isRangeInput(event) {
	const target = originalTarget(event);
	return target?.tagName === 'INPUT' && target.type === RANGE_INPUT_TYPE;
}

/**
 * キーが入力欄の中で押されたか。レンジ (シークバー) も含む。
 *
 * ビュワーは document の捕捉フェーズで全キーを取るので、この判定が無いと
 * コメントを書いている最中の左右キーで作品が送られる。
 * @param {KeyboardEvent} event キー
 * @returns {boolean} 入力欄の中なら true
 */
export function isTextEntry(event) {
	const target = originalTarget(event);
	if (!target) return false;
	if (TEXT_ENTRY_TAGS.includes(target.tagName)) return true;
	return target.isContentEditable === true;
}

/**
 * 要素が文字を打つ入力欄か。(textarea・編集できる要素・レンジ以外の input)
 * isTextEntry と違い、レンジ (うごイラのシークバー・自動送りのスライダー) は含めない。
 * @param {Element|null|undefined} element 対象
 * @returns {boolean} 文字を打つ入力欄なら true
 */
export function isTypingTarget(element) {
	if (!element) return false;
	if (element.isContentEditable === true) return true;
	if (!TEXT_ENTRY_TAGS.includes(element.tagName)) return false;
	return !(element.tagName === 'INPUT' && element.type === RANGE_INPUT_TYPE);
}

/**
 * 自動送りが使われる設定か。(モードが off 以外)
 * @param {object} settings 設定
 * @returns {boolean} 使われるなら true
 */
function slideshowEnabled(settings) {
	return settings.slideshow === SLIDESHOW_MODES.WORK || settings.slideshow === SLIDESHOW_MODES.SEQUENCE;
}

/**
 * 自動送りの計時に効く設定が変わったか。
 * @param {object} previous 前の設定
 * @param {object} next 新しい設定
 * @returns {boolean} 変わったなら true
 */
function slideshowTimingChanged(previous, next) {
	return SLIDESHOW_TIMING_SETTING_KEYS.some((key) => previous[key] !== next[key]);
}

/**
 * フォローが成功したときの処理を作る。設定 recommendOnFollow が真なら、おすすめユーザー欄を頼む。
 * 設定は呼ばれた時点のものを読む。(開いたまま popup で切り替えても次のフォローから効く)
 * @param {() => object} getSettings 今の設定を返す
 * @param {(userId: string) => void} requestRecommend 欄を頼む
 * @param {(fn: () => void) => void} [defer] 頼むのを後回しにする。欄を探す処理は重いことがあり、フォローボタンの切り替えを先に描かせるため
 * @returns {(userId: string) => void} フォローした作者の ID を受け取る
 */
export function followedHandler(getSettings, requestRecommend, defer = (fn) => { fn(); }) {
	return (userId) => {
		if (getSettings().recommendOnFollow !== true) return;
		defer(() => { requestRecommend(userId); });
	};
}

/**
 * 作品詳細を取れなかった理由を、利用者向けの文言にする。
 * 見分けるのは「作品が無い (削除・非公開)」と「通信の失敗」だけで、他は共通の文言にする。
 * @param {unknown} error 取得で投げられた例外
 * @param {object} strings 文言のカタログ (src/i18n)
 * @returns {string} 出す文言
 */
export function loadFailedMessage(error, strings) {
	if (error?.kind === PIXIV_ERROR_KINDS.NOT_FOUND) return strings.viewer.NOT_FOUND;
	if (error?.kind === PIXIV_ERROR_KINDS.NETWORK) return strings.viewer.NETWORK_FAILED;
	return strings.viewer.LOAD_FAILED;
}

/**
 * ビュワーを作る。
 * 生成した時点では画面に何も出さない。open() で初めて表示する。
 * @param {ViewerDeps} deps 依存
 * @returns {{open: (workId: string, nextSequence?: import('../sequence.js').Sequence, options?: {startPage?: number, thumbnailUrl?: string|null}) => Promise<void>,
 *   close: () => void, isOpen: () => boolean, dispose: () => void, setSettings: (s: object) => void,
 *   prefetchOnPress: (workId: string, options?: {startPage?: number, thumbnailUrl?: string|null}) => void, cancelPressPrefetch: () => void}}
 */
export function createViewer(deps) {
	const { doc, strings } = deps;
	const fetchJson = deps.getJsonImpl ?? getJson;
	const forgetUsers = deps.clearUserCache ?? clearUserCache;
	const later = deps.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
	const cancelLater = deps.clearTimeout ?? ((id) => clearTimeout(id));
	const createImage = deps.createImage ?? (() => new Image());
	const persistSetting = deps.saveSetting ?? saveSetting;
	// 欄は pixiv 本体の Redux が持つので、page world の注入スクリプトに開かせる
	const requestRecommend = deps.requestRecommend
		?? ((userId) => { doc.defaultView?.dispatchEvent?.(new CustomEvent(NAV_EVENTS.SHOW_RECOMMEND, { detail: userId })); });
	let settings = deps.settings;
	const pageSync = deps.pageSync ?? createPageSync(doc);
	// 本体の描き直しは重いことがあるので、押したボタンの切り替えを先に描かせる
	const afterPaint = (fn) => { later(fn, 0); };
	const onFollowed = followedHandler(() => settings, requestRecommend, afterPaint);

	/** @type {HTMLElement|null} */
	let host = null;
	/** @type {ShadowRoot|null} */
	let shadow = null;
	/** @type {HTMLElement|null} role="dialog" の入れ物。作品名を aria-label に写す */
	let overlay = null;
	/** @type {HTMLElement|null} */
	let stage = null;
	/** @type {HTMLElement|null} */
	let sidebar = null;
	/** @type {HTMLAnchorElement|null} 作品ページへのリンク。サイドバーを出さない設定のときだけ見せる */
	let workLink = null;
	/** @type {HTMLButtonElement|null} 狭い画面で畳んだサイドバーを引き出すボタン。幅による出し分けは CSS が持つ */
	let sidebarToggle = null;
	/** 狭い画面でサイドバーを引き出しているか。作品を送っても保ち、閉じたら畳む */
	let sidebarOpen = false;
	/** @type {ReturnType<typeof createZoomLayer>|null} 原寸表示のレイヤ。ホストと一緒に作る */
	let zoomLayer = null;
	/** @type {ReturnType<typeof createNavZones>|null} 画面端のクリック領域。ホストと一緒に作る */
	let navZones = null;
	/** うごイラの再生速度。選ばれたら覚え、次に開くうごイラへ引き継ぐ。(ページを開いている間だけ) */
	let ugoiraRate = DEFAULT_UGOIRA_RATE;
	/** 開く要求の世代。await をまたいで古い応答を捨てるために使う */
	let requestToken = 0;
	/** @type {object|null} 最後に描いた作品詳細。設定が変わったときに通信なしで描き直すために持つ */
	let lastDetail = null;
	/** @type {Element|null} 開く前にフォーカスがあった要素。閉じたら戻す */
	let previousFocus = null;
	/** @type {Element[]} 自分が inert を付けた要素。元から付いていた分は触らない */
	let inertTargets = [];
	/** 閉じたときに戻す body の style */
	let savedBodyStyle = '';
	/** ステージの中で押し始めた場所が「押しても閉じない要素」の上だったか。click の相手と合わせて余白かどうかを見る */
	let pressKeptOpen = false;
	/** @type {AbortController|null} 作品詳細の取得を中断するためのもの。次の openWork と close() で abort する */
	let openAborter = null;
	/** 読み込み中の文言を出すタイマー ID。0 は動いていない */
	let loadingTimer = 0;
	/**
	 * 作品を開いてから主役のペインを作るまでの間か。(作品詳細の取得待ち)
	 * この間は画面端のページ送りの領域を、押しても閉じない扱いにする
	 */
	let awaitingPanes = false;
	/** 開いている作品で最初に出すと頼まれたページ。描き終える前に設定が変わって開き直すときに引き継ぐ */
	let requestedStartPage = 0;
	/** 押し始めに取った作品詳細。押してから離すまでの間に取得を進める */
	const pressSlot = createPrefetchSlot({ ttlMs: PRESS_PREFETCH_TTL_MS });
	/** 前後の作品の先読み。描き終えた後に、最後に動いた向きの隣の詳細を 1 件だけ持つ */
	const neighborSlot = createPrefetchSlot({ ttlMs: NEIGHBOR_PREFETCH_TTL_MS });
	/** 押された作品の 1 枚目。サムネイルの URL から組み、詳細の応答を待たずに読み始める */
	const pressedImage = createImageWarmer(createImage, PRESSED_IMAGE_PRIORITY);
	/** 隣の作品の 1 枚目 */
	const neighborImage = createImageWarmer(createImage, NEIGHBOR_IMAGE_PRIORITY);
	// 作品間の移動とキー操作の割り振りは navigation.js が持つ。
	// ここに残るのはホストの構築と描画の指揮だけ
	const navigation = createNavigation({
		openWork: (workId) => openWork(workId),
		isOpen: () => host !== null,
		onRequestClose: () => deps.onRequestClose(),
		onNavigate: (workId) => deps.onNavigate(workId),
		canExtendSequence: () => deps.canExtendSequence(),
		extendSequence: (current) => deps.extendSequence(current),
		movePage,
		focusNext: (event) => trapFocus(event),
	});
	/** @type {ReturnType<typeof createSlideshowControls>|null} 自動送りの帯。設定が off 以外の間だけ置く */
	let controls = null;
	/** @type {Map<string, {value: unknown, timer: unknown}>} 帯で変えて保存を待っている設定。キーごとに最後の値とタイマーを持つ */
	const pendingSlideshowSaves = new Map();
	// 自動送りの計時と送りの判断。ビュワーを閉じても作り直さず、reset() で停止状態へ戻す
	const slideshow = createSlideshow({
		getSettings: () => settings,
		canMovePage,
		movePage,
		showPage,
		pageCount,
		moveWork: (direction) => navigation.moveWork(direction),
		moveToFirst: () => navigation.moveToFirst(),
		currentWorkId: () => navigation.currentWorkId(),
		// コメントの書きかけは作品を移ると消えるので、タイマーでは移らない
		canLeaveWork: () => !hasCommentDraft(),
		onChange: (state) => controls?.setState(state),
		setTimeout: later,
		clearTimeout: cancelLater,
	});

	/**
	 * ホストと Shadow DOM を用意する。
	 * @returns {void}
	 */
	function ensureHost() {
		if (host) return;
		host = el(doc, 'div');
		host.id = HOST_ELEMENT_ID;
		// 注入先のページと UI の言語が違うことがある。読み上げを正しい言語にするため明示する
		host.lang = strings.lang;
		shadow = host.attachShadow({ mode: 'open' });

		shadow.appendChild(el(doc, 'style', '', tokensCss + viewerCss + noticeCss));

		overlay = el(doc, 'div', 'overlay');
		overlay.setAttribute('role', 'dialog');
		overlay.setAttribute('aria-modal', 'true');
		overlay.setAttribute('aria-label', strings.viewer.DIALOG_LABEL);
		// 開いたときのフォーカスの受け皿。ダイアログを名乗る以上、開いたら中へフォーカスを
		// 入れないと読み上げが文脈を失う。中のボタンではなく本体で受けるので、
		// 十字キーを押したときにどのボタンにも輪郭が出ない。
		// tabindex="-1" なので FOCUSABLE_SELECTOR には入らず、Tab の巡回先にはならない
		overlay.setAttribute('tabindex', '-1');

		stage = el(doc, 'div', 'stage');

		// 閉じるボタン。開いた直後のフォーカス先ではない。(フォーカスは overlay が受ける)
		const closeButton = btn(doc, 'close');
		// アイコンだけのボタンには aria-label と title を必ず両方付ける
		closeButton.setAttribute('aria-label', strings.viewer.CLOSE);
		closeButton.title = strings.viewer.CLOSE_TITLE;
		closeButton.appendChild(createIcon(doc, 'close'));
		closeButton.addEventListener('click', () => deps.onRequestClose());

		// サイドバーを出さないと、サイドバーにある作品ページへのリンクも出ない。代わりに閉じるボタンの右へ置く。
		// href と表示するかどうかは作品を開くたびに applyWorkLink() が決める
		workLink = externalLink(doc, '', 'work-link');
		workLink.title = strings.viewer.WORK_PAGE_TITLE;
		workLink.hidden = true;
		workLink.append(el(doc, 'span', '', strings.viewer.WORK_PAGE), createIcon(doc, 'openInNew'));

		// 狭い画面ではサイドバーを CSS で畳む。このボタンで引き出して、画像を押しのけて並べる。
		// 広い画面では CSS で消えるので、押しても見た目は変わらない
		sidebarToggle = btn(doc, 'sidebar-toggle');
		sidebarToggle.hidden = true;
		sidebarToggle.addEventListener('click', () => {
			sidebarOpen = !sidebarOpen;
			applySidebarToggle();
		});

		sidebar = el(doc, 'div', 'sidebar');
		sidebar.id = SIDEBAR_ELEMENT_ID;
		sidebarToggle.setAttribute('aria-controls', SIDEBAR_ELEMENT_ID);

		stage.appendChild(closeButton);
		stage.appendChild(workLink);
		stage.appendChild(sidebarToggle);
		overlay.appendChild(stage);
		overlay.appendChild(sidebar);
		shadow.appendChild(overlay);

		// 背景 (画像とサイドバーの間の余白) を押すと閉じる。画像そのものでは閉じない。
		// click は押し始めと離した先が違うと両者の共通祖先で発火するので、
		// 画像の上で押して余白で離した (つまもうとした・誤ドラッグ) だけでは閉じないよう、
		// 押し始めの判定も覚えておいて両方が余白のときだけ閉じる。
		// 押し始めは押した時点で判定する。click までの間に押した要素が差し替えで外れることがある
		stage.addEventListener('pointerdown', (event) => { pressKeptOpen = eventKeepsOpen(event, stage); });
		stage.addEventListener('click', (event) => {
			const pressed = pressKeptOpen;
			pressKeptOpen = false;
			if (!settings.closeOnBackdrop) return;
			if (pressed || eventKeepsOpen(event, stage)) return;
			deps.onRequestClose();
		});

		// 画面端のクリック領域。捕捉フェーズで受けるので、上の余白で閉じる処理より先に動く
		navZones = createNavZones({
			stage,
			getMode: () => settings.navZones,
			getRatios: () => {
				const { horizontal, vertical } = navZoneSizesOf(settings);
				return { horizontal: horizontal / PERCENT, vertical: vertical / PERCENT };
			},
			canMovePage,
			canMoveWork: (direction) => navigation.canMove(direction),
			movePage,
			moveWork: (direction) => navigation.moveWork(direction),
			isPending: () => awaitingPanes,
		});

		// 入力欄に文字を打っている間は自動送りを止める。
		// 入力欄から入力欄へ移るときは、外れた時点で行き先を見て止めたままにする
		// overlay は Shadow DOM の中にあるので、ここで受ける event.target は付け替えられていない
		overlay.addEventListener('focusin', (event) => {
			slideshow.setSuspended(SLIDESHOW_SUSPEND.TYPING, isTypingTarget(event.target));
		});
		overlay.addEventListener('focusout', (event) => {
			slideshow.setSuspended(SLIDESHOW_SUSPEND.TYPING, isTypingTarget(event.relatedTarget));
		});

		// 原寸表示は overlay の直下に敷く。ステージの中に入れるとサイドバーが上に残る。
		// 閉じたらフォーカスはダイアログ本体へ戻す (レイヤの中の部品ごと消えるため)
		zoomLayer = createZoomLayer({
			doc,
			container: overlay,
			restoreFocus: () => overlay?.focus({ preventScroll: true }),
			strings,
			onOpenChange: (open) => slideshow.setSuspended(SLIDESHOW_SUSPEND.ZOOM, open),
		});

		doc.body.appendChild(host);
	}

	/**
	 * ホストページのテーマをモーダルへ写す。
	 * 開いたままでもホスト側は切り替わるので、作品を開くたびに読み直す。
	 * @returns {void}
	 */
	function applyTheme() {
		if (!host) return;
		// 値の語彙は popup と同じ (light / dark)。light 以外はすべてダークに倒す
		host.dataset.theme = doc.documentElement.dataset.theme === POPUP_THEMES.LIGHT
			? POPUP_THEMES.LIGHT
			: POPUP_THEMES.DARK;
	}

	/**
	 * サイドバーの送り方を属性へ写す。中身は CSS が切り替える。
	 * 描き直しは要らないので、設定が変わったらその場で書き換える。
	 * @returns {void}
	 */
	function applySidebarScroll() {
		if (!host) return;
		// 値の語彙は設定と同じ。既定 (comments) 以外はすべて whole に倒す
		host.dataset.sidebarScroll = settings.sidebarScroll === SIDEBAR_SCROLL.WHOLE
			? SIDEBAR_SCROLL.WHOLE
			: SIDEBAR_SCROLL.COMMENTS;
	}

	/**
	 * 見た目の数値の設定 (サイドバーの幅・幕の濃さなど) をホストの CSS 変数へ写す。
	 * モードを持つ項目がカスタムでないときは上書きを外し、CSS 側の既定 (テーマごとの値など) に任せる。
	 * 描き直しは要らないので、設定が変わったらその場で書き換える。
	 * @returns {void}
	 */
	function applyCssSettings() {
		if (!host?.style?.setProperty) return;
		for (const [key, { property, unit = '', divisor = 1, mode }] of Object.entries(VIEWER_CSS_SETTINGS)) {
			const value = settings[key];
			if (!Number.isFinite(value) || (mode && settings[mode.key] !== mode.custom)) {
				host.style.removeProperty(property);
				continue;
			}
			host.style.setProperty(property, `${value / divisor}${unit}`);
		}
	}

	/**
	 * 作品ページへのリンクを今の作品と設定に合わせる。
	 * サイドバーを出す設定ならサイドバー側に同じリンクがあるので隠す。
	 * サイドバーを組む判定と揃えて、`=== true` のときだけ隠す。
	 * @param {string} workId 作品 ID
	 * @returns {void}
	 */
	function applyWorkLink(workId) {
		if (!workLink) return;
		workLink.href = artworkPath(workId, currentLocalePrefix(doc));
		workLink.hidden = settings.showSidebar === true;
	}

	/**
	 * サイドバーを引き出すボタンと、引き出しているかどうかの属性を今の状態に合わせる。
	 * サイドバーを出さない設定ではボタンを隠し、引き出す状態も画面へ出さない。(状態そのものは保つ)
	 * ボタンの名前とアイコンは「押すと何になるか」を示す。
	 * @returns {void}
	 */
	function applySidebarToggle() {
		if (!sidebarToggle || !overlay) return;
		const available = settings.showSidebar === true;
		sidebarToggle.hidden = !available;
		const open = available && sidebarOpen;
		const label = open ? strings.viewer.SIDEBAR_CLOSE : strings.viewer.SIDEBAR_OPEN;
		sidebarToggle.setAttribute('aria-label', label);
		sidebarToggle.title = label;
		sidebarToggle.setAttribute('aria-expanded', String(open));
		sidebarToggle.replaceChildren(createIcon(doc, open ? 'sidebarClose' : 'sidebarOpen'));
		if (open) overlay.dataset.sidebarOpen = '';
		else delete overlay.dataset.sidebarOpen;
	}

	/**
	 * 自動送りの帯を設定に合わせて出し入れする。
	 * off 以外なら帯を (無ければ) 作ってステージへ足し、ステージにモードを写す。
	 * off なら帯を外して属性も外す。再生を止めるのは呼び出し側の slideshow.refresh()。
	 * @returns {void}
	 */
	function applySlideshow() {
		if (!stage || !overlay) return;
		if (!slideshowEnabled(settings)) {
			disposeControls();
			delete stage.dataset.slideshow;
			return;
		}
		stage.dataset.slideshow = settings.slideshow;
		if (controls) return;
		controls = createSlideshowControls({
			doc,
			container: stage,
			activityTarget: overlay,
			strings,
			settings,
			onToggle: () => slideshow.toggle(),
			onStep: (direction) => { void slideshow.step(direction); },
			onLoopChange: (loop) => changeSlideshowSettings({ slideshowLoop: loop }),
			onIntervalChange: (change) => changeSlideshowSettings(change),
			onPanelChange: (open) => slideshow.setSuspended(SLIDESHOW_SUSPEND.PANEL, open),
			setTimeout: later,
			clearTimeout: cancelLater,
			matchMedia: (query) => doc.defaultView?.matchMedia?.(query),
		});
	}

	/**
	 * 自動送りの帯を外す。
	 * 帯は外すときにパネルの開閉を知らせないので、パネルによる一時停止はここで下ろす。
	 * 外した帯へキーや wake が届かないよう、先に参照を捨てる
	 * @returns {void}
	 */
	function disposeControls() {
		if (!controls) return;
		const disposing = controls;
		controls = null;
		disposing.dispose();
		slideshow.setSuspended(SLIDESHOW_SUSPEND.PANEL, false);
		flushSlideshowSaves();
	}

	/**
	 * 帯で変えられた自動送りの設定を、手元へ反映してから保存を予約する。
	 * 保存は設定キーごとに、最後の変更から少し待ってまとめて 1 回にする。
	 * 保存の結果は待たない。失敗しても再生は続け、warn に残すだけにする。
	 * @param {object} change 変わった設定 (キーと値)
	 * @returns {void}
	 */
	function changeSlideshowSettings(change) {
		const previous = settings;
		settings = { ...settings, ...change };
		controls?.setSettings(settings);
		if (slideshowTimingChanged(previous, settings)) slideshow.refresh();
		for (const [key, value] of Object.entries(change)) scheduleSlideshowSave(key, value);
	}

	/**
	 * 設定 1 つの保存を予約する。同じキーの予約が残っていれば、待ちをやり直して値を差し替える。
	 * @param {string} key 設定キー
	 * @param {unknown} value 値
	 * @returns {void}
	 */
	function scheduleSlideshowSave(key, value) {
		const pending = pendingSlideshowSaves.get(key);
		if (pending) cancelLater(pending.timer);
		const timer = later(() => {
			pendingSlideshowSaves.delete(key);
			void saveSlideshowSetting(key, value);
		}, SLIDESHOW_SAVE_DELAY_MS);
		pendingSlideshowSaves.set(key, { value, timer });
	}

	/**
	 * 予約してある保存を、待たずにすべて済ませる。
	 * @returns {void}
	 */
	function flushSlideshowSaves() {
		for (const [key, { value, timer }] of pendingSlideshowSaves) {
			cancelLater(timer);
			void saveSlideshowSetting(key, value);
		}
		pendingSlideshowSaves.clear();
	}

	/**
	 * 届いた設定に、まだ保存していない帯の変更を重ねる。
	 * 保存を待っている間に前の値の通知が届いても、選んだばかりの値へ戻さないため。
	 * @param {object} next 届いた設定
	 * @returns {object} 重ねた設定。予約が無ければ next そのもの
	 */
	function withPendingSlideshowSaves(next) {
		if (pendingSlideshowSaves.size === 0) return next;
		const merged = { ...next };
		for (const [key, { value }] of pendingSlideshowSaves) merged[key] = value;
		return merged;
	}

	/**
	 * 設定を 1 つ保存する。保存できなかったら warn に残す。(投げない)
	 * @param {string} key 設定キー
	 * @param {unknown} value 値
	 * @returns {Promise<void>}
	 */
	async function saveSlideshowSetting(key, value) {
		try {
			if (await persistSetting(key, value) !== true) warn('failed to save setting', key);
		} catch (error) {
			warn('failed to save setting', key, error);
		}
	}

	/**
	 * タブの表示状態を自動送りへ伝える。隠れている間は数えない。
	 * @returns {void}
	 */
	function onVisibilityChange() {
		slideshow.setSuspended(SLIDESHOW_SUSPEND.HIDDEN, doc.visibilityState === HIDDEN_VISIBILITY_STATE);
	}

	/**
	 * ホストページのスクロールを止める。
	 *
	 * overflow: hidden でスクロールバーが消えると、背後のページがその幅だけ広がって見える。
	 * 消える前のスクロールバーの幅を測り、同じだけ padding-right を足して横幅を動かさない。
	 * 測れない環境 (偽の DOM) では 0 として扱う。
	 * @returns {void}
	 */
	function lockBody() {
		savedBodyStyle = doc.body.getAttribute('style') ?? '';
		const viewportWidth = doc.defaultView?.innerWidth ?? 0;
		const contentWidth = doc.documentElement?.clientWidth ?? 0;
		const gutter = Math.max(0, viewportWidth - contentWidth);
		const compensation = gutter > 0 ? `;padding-right:${gutter}px` : '';
		doc.body.setAttribute('style', `${savedBodyStyle};${BODY_LOCK_STYLE}${compensation}`);
	}

	/**
	 * lockBody() で変えた body の style を戻す。
	 * @returns {void}
	 */
	function unlockBody() {
		if (savedBodyStyle) doc.body.setAttribute('style', savedBodyStyle);
		else doc.body.removeAttribute('style');
		// 次に開くときへ持ち越さない。持ち越すと 2 回目に古い値を書き戻す
		savedBodyStyle = '';
	}

	/**
	 * モーダルの背後を Tab と読み上げから外す。
	 * 自分が付けた要素だけを覚え、元から inert だった要素は閉じるときに剥がさない。
	 * 対象は開いた時点で body の直下にある要素だけ。後から足されたもの (トースト等) は見ない。
	 * @returns {void}
	 */
	function lockBackground() {
		inertTargets = [];
		for (const element of Array.from(doc.body.children)) {
			if (element === host) continue;
			if (element.hasAttribute(INERT_ATTRIBUTE)) continue;
			element.setAttribute(INERT_ATTRIBUTE, '');
			inertTargets.push(element);
		}
	}

	/**
	 * lockBackground() で付けた inert を外す。
	 * @returns {void}
	 */
	function unlockBackground() {
		for (const element of inertTargets) element.removeAttribute(INERT_ATTRIBUTE);
		inertTargets = [];
	}

	/**
	 * Tab のフォーカスを Shadow DOM の中だけで巡回させる。
	 * FOCUSABLE_SELECTOR が disabled を除いているので、ここでは
	 * 隠れているものと inert の中のもの (原寸表示中の背後) だけを外す。
	 * 巡回先が無くても (原寸表示で 1 枚の作品はクリック領域が hidden) Tab は素通しさせない。
	 * 背後は inert でページ内に行き先が無く、素通しすると文書の外 (アドレスバー) へ抜ける
	 * @param {KeyboardEvent} event キー
	 * @returns {void}
	 */
	function trapFocus(event) {
		if (!shadow) return;
		event.preventDefault();
		const focusable = Array.from(shadow.querySelectorAll(FOCUSABLE_SELECTOR))
			.filter((element) => !element.closest(HIDDEN_SELECTOR)
				&& !element.closest(INERT_SELECTOR)
				&& isRendered(element));
		if (focusable.length === 0) return;
		const step = event.shiftKey ? -1 : 1;
		const current = focusable.indexOf(shadow.activeElement);
		// 中にフォーカスが無ければ端から入れる。端まで来たら折り返して外へ出さない
		const next = current < 0
			? (step > 0 ? 0 : focusable.length - 1)
			: (current + step + focusable.length) % focusable.length;
		focusable[next].focus();
	}

	/**
	 * ステージの状態表示を消す。
	 * ペインは自分の DOM を自分で片付けるので、ビュワーが出した文言はビュワーが消す。
	 * @returns {void}
	 */
	function clearStatus() {
		stage?.querySelectorAll('.status').forEach((node) => node.remove());
	}

	/**
	 * ステージに文言を出す。読み込み中と失敗の表示に使う。
	 * @param {string} message 文言
	 * @param {string} kind 種別 (STATUS_KINDS)
	 * @returns {void}
	 */
	function showStatus(message, kind) {
		const status = kind === STATUS_KINDS.ERROR ? createAlert(doc, 'status', message) : el(doc, 'p', 'status', message);
		status.dataset.kind = kind;
		clearStatus();
		stage.appendChild(status);
	}

	/**
	 * 作品詳細を取得する。
	 * @param {string} workId 作品 ID
	 * @param {AbortSignal} signal 中断の合図
	 * @param {RequestInit} [init] fetch の init。既定は開いた直後向けの DETAIL_FETCH_INIT
	 * @returns {Promise<object>} 取得結果 (正規化前)
	 */
	function startDetailFetch(workId, signal, init = DETAIL_FETCH_INIT) {
		return fetchJson(illustUrl(workId, strings.lang), { signal }, init);
	}

	/**
	 * 先読み済みの取得を取り出す。押し始めの枠を先に見る。
	 * 両方の枠を必ず空にする。(外れた枠の取得は止まり、当たった分は一度しか使わない)
	 * @param {string} workId 作品 ID
	 * @returns {{promise: Promise<object>, controller: AbortController}|null} 先読みの取得と、それを止める AbortController。無ければ null
	 */
	function takePrefetched(workId) {
		const pressed = pressSlot.takeEntry(workId);
		const warmed = neighborSlot.takeEntry(workId);
		if (!pressed) return warmed;
		warmed?.controller.abort();
		return pressed;
	}

	/**
	 * 隣の作品の先読み (詳細と画像) を止める。
	 * /pages と ugoira_meta は作品単位で覚えて共有する取得なので止めない。(小さい JSON で、届けば次に使える)
	 * @returns {void}
	 */
	function stopNeighborWarm() {
		neighborSlot.drop();
		neighborImage.stop();
	}

	/**
	 * サムネイルの URL から同じページの標準画質の URL を組み、詳細を待たずに読み始める。
	 * 標準画質を出す設定のときだけ。(原寸は拡張子が作品ごとに違い、URL を組めない)
	 * @param {string} workId 作品 ID
	 * @param {string|null|undefined} thumbnailUrl サムネイルの URL
	 * @returns {void}
	 */
	function warmFromThumbnail(workId, thumbnailUrl) {
		pressedImage.keepOnly(workId);
		if (!thumbnailUrl || pressedImage.isWarming(workId)) return;
		if (settings.imageQuality !== IMAGE_QUALITY.REGULAR) return;
		pressedImage.warm(workId, regularUrlFromThumbnail(thumbnailUrl, workId));
	}

	/**
	 * 2 枚目以降から開く作品の /pages を、詳細を待たずに取り始める。
	 * 作品単位で覚える取得へ入れるだけで、画像ペインが同じものを使う。
	 * @param {string} workId 作品 ID
	 * @param {number} startPage 最初に出すページ (0 始まり)。0 なら複数枚とは限らないので何もしない
	 * @returns {void}
	 */
	function warmPages(workId, startPage) {
		if (startPage <= 0) return;
		// 失敗は覚えないので、画像ペインが取り直して伝える。ここでは未処理の拒否だけを止める
		fetchIllustPages(workId, strings.lang, { getJsonImpl: fetchJson }).catch(() => {});
	}

	/**
	 * 隣の作品の、開いたときに要る小さな JSON (複数枚の /pages、うごイラの ugoira_meta) を取っておく。
	 * 作品単位で覚える取得 (pixiv/illust-assets.js) へ入れるだけで、開いたときのペインが同じものを使う。
	 * 失敗は覚えないので、開いたときに取り直す
	 * @param {object} detail 隣の作品の正規化した詳細
	 * @returns {void}
	 */
	function warmAssets(detail) {
		const assetDeps = { getJsonImpl: fetchJson };
		const pending = detail.illustType === ILLUST_TYPES.UGOIRA
			? fetchUgoiraMeta(detail.id, strings.lang, assetDeps)
			: detail.pageCount > 1 ? fetchIllustPages(detail.id, strings.lang, assetDeps) : null;
		// 使われないまま失敗しても未処理の拒否を出さない
		pending?.catch(() => {});
	}

	/**
	 * 隣の作品を温める。設定が有効で、隣があるときだけ。
	 * 詳細を取り、見られる作品なら 1 枚目の画像 (うごイラは poster) と、
	 * 複数枚の /pages・うごイラの ugoira_meta まで取る。zip は読まない。
	 * 見られない作品は詳細だけで、画像は読まない。
	 * @returns {void}
	 */
	function warmNeighbor() {
		if (!settings.prefetchNeighbor) return;
		const id = navigation.peek();
		if (!id || id === neighborSlot.peekId()) return;
		neighborSlot.put(id, (signal) => startDetailFetch(id, signal, NEIGHBOR_DETAIL_FETCH_INIT));
		const promise = neighborSlot.peekPromise();
		promise.then((raw) => {
			// 待っている間に開かれた・捨てられた・差し替えられた分は温めない
			if (neighborSlot.peekPromise() !== promise) return;
			const detail = normalizeDetail(raw);
			if (blockReason(detail, readSession(doc))) return;
			// 1 枚目は開いたときと同じ URL を選ぶ。(うごイラの poster は画質の設定に依らず標準画質)
			neighborImage.warm(id, detail.illustType === ILLUST_TYPES.UGOIRA
				? detail.urls[IMAGE_QUALITY.REGULAR]
				: detail.urls[settings.imageQuality] ?? detail.urls[IMAGE_QUALITY.REGULAR]);
			warmAssets(detail);
		}).catch(() => {
			// 取得の失敗は枠が自分で捨てる。ここに来るのは届いた詳細を読めなかったとき (正規化の失敗など)。
			// 読めない応答を開くときに使わせない。開いたときに取り直させる
			if (neighborSlot.peekPromise() === promise) neighborSlot.drop();
		});
	}

	/**
	 * 読み込み中の文言を LOADING_STATUS_DELAY_MS 経ってから出す。
	 * 応答がすぐ届いたときに文言をちらつかせないための遅延。
	 * @returns {void}
	 */
	function scheduleLoadingStatus() {
		cancelLoadingStatus();
		loadingTimer = later(() => {
			loadingTimer = 0;
			showStatus(strings.viewer.LOADING, STATUS_KINDS.INFO);
		}, LOADING_STATUS_DELAY_MS);
	}

	/**
	 * scheduleLoadingStatus() で仕込んだタイマーを止める。
	 * @returns {void}
	 */
	function cancelLoadingStatus() {
		if (!loadingTimer) return;
		cancelLater(loadingTimer);
		loadingTimer = 0;
	}

	/**
	 * キーボード操作。
	 *
	 * キーは手前に出ているものから順に使わせる。
	 * 原寸表示 (画面全体を覆う) が最優先で、次が自動送りの速度のパネル、その次がペインの部品。(シェアメニュー・コメント欄)
	 * 開いているメニューを閉じたつもりでモーダルごと閉じる、メニューの項目を
	 * 下キーで送ったつもりで次の作品へ移る、を防ぐ。
	 * どのキーでも、隠れた自動送りの帯は出し直す。
	 * @param {KeyboardEvent} event キー
	 * @returns {void}
	 */
	function onKeyDown(event) {
		controls?.wake();
		if (zoomLayer?.consumeKey(event) || controls?.consumeKey(event) || consumeKey(event)) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		// 入力欄の中では移動系の割り当て (矢印キー等) を効かせない。
		// Tab と Escape だけは TEXT_ENTRY_PASSTHROUGH_KEYS で通す
		if (isTextEntry(event) && !TEXT_ENTRY_PASSTHROUGH_KEYS.includes(event.key)) {
			// シークバーでも上下は作品の移動に使う。navigation がレンジの既定動作 (値の変更) を止める
			if (!(isRangeInput(event) && RANGE_PASSTHROUGH_KEYS.includes(event.key))) return;
		}
		navigation.onKeyDown(event);
	}

	/**
	 * ペインへ渡す描画先と差し替え口を組む。
	 * @param {number} startPage 最初に出すページ (0 始まり)
	 * @returns {import('./panes.js').RenderTargets} 描画先
	 */
	function renderTargets(startPage) {
		return {
			doc,
			stage,
			sidebar,
			zoom: zoomLayer,
			fetchUser: deps.fetchUser,
			onFollowChange: (userId, following) => {
				afterPaint(() => { pageSync.follow(userId, following); });
				if (following) onFollowed(userId);
			},
			onBookmarkChange: (workId, bookmarkId, isPrivate) => {
				afterPaint(() => { pageSync.bookmark(workId, bookmarkId, isPrivate); });
			},
			strings,
			startPage,
			ugoiraRate,
			onUgoiraRateChange: (rate) => { ugoiraRate = rate; },
			onPageShown: (index) => {
				slideshow.pageShown();
				// 長く見ている間に隣の先読みの寿命が切れていたら、次の作品へ送る前に取り直す
				if (index === pageCount() - 1) warmNeighbor();
			},
			onPageLoading: () => slideshow.pageLoading(),
		};
	}

	/**
	 * 描画の失敗を出す。描きかけのペインを捨ててから文言を出す。
	 * 捨てないと、主役の描画で落ちたときに .frame や .ugoira の横に文言が並ぶ。
	 * 覚えている作品詳細も捨てる。設定が変わったときに主役だけを描き足さず、取得から組み直させるため。
	 * 自動送りには表示し終えたと伝え、失敗した作品で止まり続けないようにする
	 * @param {string} workId 作品 ID (warn に残す)
	 * @param {unknown} error 失敗の理由
	 * @returns {void}
	 */
	function showRenderFailure(workId, error) {
		lastDetail = null;
		zoomLayer?.close();
		disposeAll();
		showStatus(strings.viewer.LOAD_FAILED, STATUS_KINDS.ERROR);
		warn('failed to render', workId, error);
		slideshow.pageShown();
	}

	/**
	 * 作品詳細を描く。取得済みの detail からペインを組み立てる部分だけを持つ。
	 * 失敗したら描きかけのペインを捨ててから文言を出す。
	 * 捨てないと、主役の描画で落ちたときに .frame や .ugoira の横に文言が並ぶ。
	 * @param {object} detail 正規化した作品詳細
	 * @param {number} token 呼び出し時点の世代。違っていれば失敗も報告しない
	 * @param {number} [startPage] 最初に出すページ (0 始まり)。複数枚の画像の作品だけに効く
	 * @returns {Promise<void>}
	 */
	async function renderDetail(detail, token, startPage = 0) {
		cancelLoadingStatus();
		// ここから主役のペインを作るので、ページ送りの領域を読み込み中の扱いから戻す
		awaitingPanes = false;
		try {
			clearStatus();
			overlay.setAttribute('aria-label', `${detail.title} - ${strings.viewer.DIALOG_LABEL}`);
			await renderWork(detail, readSession(doc), settings, renderTargets(startPage));
		} catch (error) {
			if (token !== requestToken) return;
			showRenderFailure(detail.id, error);
			return;
		}
		if (token === requestToken) afterMainRendered();
	}

	/**
	 * 主役を描き終えた (描き直し終えた) あとの後始末。
	 * @returns {void}
	 */
	function afterMainRendered() {
		// 画像の無い主役 (うごイラ・ブロック表示) は、描き終えた時点で表示し終えたとみなす
		if (currentPage() === null) slideshow.pageShown();
		// 枚数が決まったので、ポインタの下の領域のカーソルを合わせ直す
		navZones?.refresh();
		// 主役を組み終えてから、低い優先度で隣を温める
		warmNeighbor();
	}

	/**
	 * 設定が変わったときに、主役 (画像 / うごイラ) だけを描き直す。
	 * サイドバー・コメント・アクションは作り直さないので、通信も読んでいた位置もそのまま。
	 * 画像は今見ているページから開き直す。主役が変わった設定を読んでいなければ何もしない
	 * @param {string[]} changedKeys 変わった設定のキー
	 * @returns {Promise<void>}
	 */
	async function redrawMain(changedKeys) {
		const startPage = currentPage() ?? 0;
		// 原寸表示を開けるのは画像だけで、画像は主役の設定のどれが変わっても作り直す
		zoomLayer?.close();
		/** 描き直しの世代。組み立てが同期で落ちたときはまだ取っていない (null) */
		let token = null;
		try {
			const result = rerenderMain(lastDetail, readSession(doc), settings, renderTargets(startPage), changedKeys);
			if (!result.rebuilt) return;
			token = ++requestToken;
			await result.done;
		} catch (error) {
			// 待っている間に次の要求が来ていたら、その失敗は伝えない
			if (token !== null && token !== requestToken) return;
			showRenderFailure(lastDetail?.id, error);
			return;
		}
		if (token === requestToken) afterMainRendered();
	}

	/**
	 * 作品を開く。(内部)
	 * @param {string} workId 作品 ID
	 * @param {number} [startPage] 最初に出すページ (0 始まり)。作品を送ったときは渡さない (1 枚目から)
	 * @param {string|null} [thumbnailUrl] 押されたカードのサムネイルの URL。作品を送ったときは渡さない
	 * @returns {Promise<void>}
	 */
	async function openWork(workId, startPage = 0, thumbnailUrl = null) {
		const token = ++requestToken;
		// 表示し終えるまで自動送りは数えない
		slideshow.workLoading();
		navigation.setCurrentWorkId(workId);
		requestedStartPage = startPage;
		awaitingPanes = true;
		// 前の作品の取得は止める。世代で捨てるだけだと応答を最後まで受信してしまう
		openAborter?.abort();
		const hit = takePrefetched(workId);
		// 温めていた画像と meta が別の作品のものなら止める。これから開く作品の分は、そのまま読み込みに使わせる
		if (!neighborImage.isWarming(workId)) stopNeighborWarm();
		// 詳細の応答を待たずに 1 枚目を読み始める。出すかどうかは、届いた詳細の可視判定が決める
		warmFromThumbnail(workId, thumbnailUrl ?? deps.thumbnailOf?.(workId));
		warmPages(workId, startPage);
		// 先読みが当たったときは、その取得の AbortController を引き継ぐ。次の openWork と close() で止まる
		const aborter = hit?.controller ?? new AbortController();
		openAborter = aborter;
		// 取得を最初に出す。ホストの組み立て・背景のロック・フォーカスの確定の間も通信を進める
		const pending = hit?.promise ?? startDetailFetch(workId, aborter.signal);
		// 未処理の拒否を出さない。結果は下の await で受ける
		pending.catch(() => {});

		// 既に開いている状態で body を再ロックすると、ロック済みの style を
		// 「元の値」として保存してしまい、閉じたあとスクロールが戻らなくなる。
		// 作品間を移動するときは open() が close() を挟まずに呼ばれる
		const wasOpen = host !== null;
		if (!wasOpen) previousFocus = doc.activeElement;
		ensureHost();
		// テーマは毎回読み直す。開いたままホスト側で切り替えられても追従させる
		applyTheme();
		applySidebarScroll();
		applyCssSettings();
		applySlideshow();
		if (!wasOpen) {
			lockBody();
			doc.addEventListener('keydown', onKeyDown, true);
			doc.addEventListener('visibilitychange', onVisibilityChange);
			// 隠れたタブで開かれることもあるので、張った時点の状態も伝える
			onVisibilityChange();
			// 閉じている間にページ側でフォローを切り替えられていても、開いたときは最新を出す。
			// 開いている間はページのボタンに触れないので、作品を送るたびには捨てない
			forgetUsers();
		}

		// 古いペインは取得を待つ前に必ず捨てる。
		// 読み込み中のサイドバーの見え方も設定どおりにしておく。(renderWork でも改めて設定する)
		// 原寸表示も一緒に閉じる。開いたまま作品を移ると、次の作品の原寸画像を毎回読むことになる
		zoomLayer?.close();
		disposeAll();
		// 主役のペインが無くなったので、ポインタの下の領域を読み込み中の扱いに描き直す
		navZones?.refresh();
		// 開いた直後のキー操作がモーダルへ届くようにする。
		// 作品を送ったときは押していたボタンがペインごと消えてフォーカスが body へ落ちるので、
		// 中に無くなっていたらダイアログ本体へ戻す。(読み上げが文脈を失わないように)
		// 閉じるボタンなど中の部品へ当てないこと。次にキーを押した瞬間に :focus-visible が立ち、
		// 十字キーでフォーカスが動いたように見える
		if (!shadow.activeElement) overlay?.focus({ preventScroll: true });
		// フォーカスを中へ移してから背後を外す。先に inert を付けると、focus() が背後の全カードの
		// スタイル計算をその場で走らせ、1 枚目の画像の要求が遅れる
		if (!wasOpen) lockBackground();
		sidebar.hidden = !settings.showSidebar;
		// 取得を待たずに差し替える。読み込みに失敗しても作品ページへは行ける
		applyWorkLink(workId);
		applySidebarToggle();
		clearStatus();
		// 応答がすぐ届く場合に文言をちらつかせないよう、遅らせて出す
		scheduleLoadingStatus();

		let detail;
		try {
			const raw = await pending;
			// 待っている間に新しい要求が来ていたら捨てる。
			// 同じ作品を開き直したときも古い応答を捨てられるよう、ID ではなく世代で見る
			if (token !== requestToken) return;
			detail = normalizeDetail(raw);
		} catch (error) {
			// 中断による失敗は次の要求が引き継ぐので、画面にも warn にも出さない
			if (token !== requestToken || error?.kind === PIXIV_ERROR_KINDS.ABORTED) return;
			cancelLoadingStatus();
			// 描けないことが決まったので、ページ送りの領域は今までどおり余白として扱う
			awaitingPanes = false;
			// 同じ作品の開き直しに失敗したときも、前の詳細から主役だけを描き足させない
			lastDetail = null;
			navZones?.refresh();
			showStatus(loadFailedMessage(error, strings), STATUS_KINDS.ERROR);
			warn('failed to open', workId, error);
			// 取得できなかった作品で自動送りを止め続けない
			slideshow.pageShown();
			return;
		}
		cancelLoadingStatus();
		lastDetail = detail;
		// 見られない作品と分かったら、見込みで読み始めた画像を最後まで読まない
		if (blockReason(detail, readSession(doc))) pressedImage.stop();
		await renderDetail(detail, token, startPage);
	}

	/**
	 * 閉じる。DOM は捨てて資源を残さない。
	 * @returns {void}
	 */
	function close() {
		// 押し始めの先読みは、開いていない間も走っていることがあるので必ず止める
		pressSlot.drop();
		pressedImage.stop();
		stopNeighborWarm();
		// 開いていないのに body の style を触ると、ビュワーを開かずに
		// ブラウザバックしただけで pixiv 本体のインラインスタイルを消してしまう
		if (host === null) return;
		openAborter?.abort();
		openAborter = null;
		cancelLoadingStatus();
		navigation.reset();
		// 取得の途中で閉じたときに、応答が返ってから描き直さないようにする
		requestToken += 1;
		lastDetail = null;
		awaitingPanes = false;
		requestedStartPage = 0;
		pressKeptOpen = false;
		doc.removeEventListener('keydown', onKeyDown, true);
		doc.removeEventListener('visibilitychange', onVisibilityChange);
		// 帯を先に外してから止める。次に開いたときは停止状態から始まる
		disposeControls();
		slideshow.reset();
		unlockBody();
		unlockBackground();
		zoomLayer?.dispose();
		zoomLayer = null;
		navZones?.reset();
		navZones = null;
		disposeAll();
		host.remove();
		host = null;
		shadow = null;
		overlay = null;
		stage = null;
		sidebar = null;
		workLink = null;
		sidebarToggle = null;
		sidebarOpen = false;
		// 元いたサムネイルへ戻す。差し替えで消えていることがあるので繋がりを確かめる
		if (previousFocus && doc.contains(previousFocus)) previousFocus.focus?.();
		previousFocus = null;
	}

	return {
		/**
		 * 作品を開く。
		 * @param {string} workId 作品 ID
		 * @param {import('../sequence.js').Sequence} [nextSequence] 新しい並び。渡されたときだけ差し替える
		 * @param {{startPage?: number, thumbnailUrl?: string|null}} [options] 最初に出すページ (0 始まり。ホームのフィードで押した画像から開くのに使う) と、
		 *   押されたカードのサムネイルの URL (1 枚目を詳細より先に読み始めるのに使う)
		 * @returns {Promise<void>}
		 */
		async open(workId, nextSequence, options = {}) {
			if (nextSequence) {
				navigation.setSequence(nextSequence);
				// 前の並びで決めた隣は、新しい並びの隣とは限らない
				stopNeighborWarm();
			}
			await openWork(workId, options.startPage ?? 0, options.thumbnailUrl ?? null);
		},

		close,

		isOpen() {
			return host !== null;
		},

		/**
		 * 設定を差し替える。popup で変えた値を即座に反映するため。
		 * 描画に効く項目が変わっていて作品を開いていれば、その作品を描き直す。
		 * ペインは生成時の設定を掴んでいるので、差し替えるだけでは今の作品に効かない。
		 * 主役の設定だけなら主役のペインだけを覚えている作品詳細から作り直す。(作品詳細もコメントも取り直さない)
		 * サイドバーの設定が変わったときと、取得の途中 (主役のペインをまだ作っていない) なら取得からやり直す。
		 * どちらも今見ているページ (取得の途中なら頼まれていたページ) から開く
		 * 帯で変えてまだ保存していない自動送りの設定は、届いた値より手元の値を優先する
		 * @param {object} incoming 新しい設定
		 * @returns {void}
		 */
		setSettings(incoming) {
			const previous = settings;
			const next = withPendingSlideshowSaves(incoming);
			settings = next;
			if (!next.prefetchNeighbor) stopNeighborWarm();
			const workId = navigation.currentWorkId();
			if (!host || !workId) return;
			// 送り方は CSS だけで切り替わる。描き直すと読んでいた位置が飛ぶので属性だけ差し替える
			applySidebarScroll();
			applyCssSettings();
			applyWorkLink(workId);
			applySidebarToggle();
			navZones?.refresh();
			// 自動送りの設定は描き直しに含めない。帯の出し入れと表示だけ合わせ、計時に効くときだけ数え直す
			applySlideshow();
			controls?.setSettings(next);
			if (slideshowTimingChanged(previous, next)) slideshow.refresh();
			const changed = RERENDER_SETTING_KEYS.filter((key) => previous[key] !== next[key]);
			if (changed.length === 0) return;
			const midFetch = awaitingPanes || !lastDetail || String(lastDetail.id) !== String(workId);
			if (midFetch || changed.some((key) => SIDEBAR_RERENDER_SETTING_KEYS.includes(key))) {
				void openWork(workId, midFetch ? requestedStartPage : (currentPage() ?? requestedStartPage));
				return;
			}
			// 隣の 1 枚目は前の画質で読んでいるので、描き直した後に新しい画質で温め直させる
			if (changed.includes('imageQuality')) stopNeighborWarm();
			void redrawMain(changed);
		},

		// close と同じ。呼び出し側 (main.js) の撤去の作法に合わせた別名
		dispose: close,

		/**
		 * 押し始めた時点で、作品詳細と 1 枚目の画像の取得を並行して進める。
		 * 離した先が同じ作品なら openWork がこの結果をそのまま使う。
		 * @param {string} workId 押された作品 ID
		 * @param {{startPage?: number, thumbnailUrl?: string|null}} [options] open() の options と同じ
		 * @returns {void}
		 */
		prefetchOnPress(workId, options = {}) {
			pressSlot.put(workId, (signal) => startDetailFetch(workId, signal));
			warmFromThumbnail(workId, options.thumbnailUrl);
			warmPages(workId, options.startPage ?? 0);
		},

		/**
		 * prefetchOnPress() で始めた取得を止める。
		 * @returns {void}
		 */
		cancelPressPrefetch() {
			pressSlot.drop();
			pressedImage.stop();
		},
	};
}
