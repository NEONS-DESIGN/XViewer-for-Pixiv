import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { clearSessionCache } from '../../../src/content/session.js';
import {
	KEYS,
	LOADING_STATUS_DELAY_MS,
	BACKDROP_MODES,
	SETTING_MODES,
	SLIDESHOW_MODES,
	SLIDESHOW_CONTROLS_IDLE_MS,
	SLIDESHOW_SAVE_DELAY_MS,
} from '../../../src/common/constants.js';
import { createStrings } from '../../../src/i18n/index.js';
import { PixivError, PIXIV_ERROR_KINDS } from '../../../src/pixiv/errors.js';
import { fakeElement, fakeDoc as fakeDocBase, find, findAll, flush, iconName } from '../../helpers/dom.js';
import { fakeSequence } from '../../helpers/sequence.js';
import { buildNextData } from '../../helpers/pixiv.js';
import { clearIllustAssetCache, fetchIllustPages, fetchUgoiraMeta } from '../../../src/pixiv/illust-assets.js';

// 隣の先読みは /pages と ugoira_meta を作品単位で覚える取得へ入れる。テストの間で持ち越さない
beforeEach(() => { clearIllustAssetCache(); });

// viewer.js は viewer.css と common/tokens.css を import する。(esbuild が文字列にする)
// node はそのままでは .css を読めないので、空文字を返す読み込みフックを先に登録してから
// 動的 import で読む (静的 import は巻き上げられてフックより先に走る)
register(`data:text/javascript,${encodeURIComponent(`
export async function load(url, context, next) {
	if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: 'export default "";' };
	return next(url, context);
}
`)}`);
const { createViewer, followedHandler, isTextEntry, isRangeInput, isTypingTarget } = await import('../../../src/content/viewer/viewer.js');

/** 実際の CDN と同じ形の URL。safeCdnUrl の関門を通す必要がある。 */
const REGULAR_URL = 'https://i.pximg.net/img-master/img/2026/09/10/00/00/00/x_p0_master1200.jpg';

/**
 * /ajax/illust/{id} の body の代わり。normalizeDetail が読むキーだけを持つ。
 * @param {string} id 作品 ID
 * @param {object} [overrides] 上書きする値
 * @returns {object} raw の代わり
 */
function rawDetail(id, overrides = {}) {
	return {
		illustId: id,
		illustTitle: `作品 ${id}`,
		illustType: 0,
		pageCount: 1,
		xRestrict: 0,
		aiType: 1,
		userId: '54734418',
		userName: '作者',
		createDate: '2026-09-08T17:45:00+09:00',
		illustComment: '',
		tags: { tags: [] },
		likeCount: 0,
		bookmarkCount: 0,
		viewCount: 0,
		commentCount: 0,
		commentOff: 0,
		likeData: false,
		bookmarkData: null,
		urls: { regular: REGULAR_URL },
		...overrides,
	};
}

/**
 * ビュワーの設定の代わり。サイドバーは出さない。(作者情報の取得で通信させないため)
 * @param {object} [overrides] 上書きする値
 * @returns {object} settings の代わり
 */
function settings(overrides = {}) {
	return {
		imageQuality: 'regular',
		prefetch: 0,
		showSidebar: false,
		sidebarScroll: 'comments',
		closeOnBackdrop: true,
		...overrides,
	};
}

/**
 * 要素の代わりに、ビュワーが使う口 (closest / hasAttribute / attachShadow) を足す。
 * @param {object} element 要素の代わり
 * @returns {object} 同じ要素
 */
function enrich(element) {
	element.hasAttribute = (name) => name in element.attributes;
	element.closest = (selector) => {
		for (let node = element; node; node = node.parent) {
			if (typeof node.matchesSelector === 'function' && node.matchesSelector(selector)) return node;
		}
		return null;
	};
	element.attachShadow = () => {
		const shadow = fakeElement('#shadow');
		shadow.activeElement = null;
		element.shadowRoot = shadow;
		return shadow;
	};
	return element;
}

/**
 * ビュワー用の document の代わり。body / documentElement / activeElement を持つ。
 * @param {{nextData?: string}} [options] __NEXT_DATA__ の中身。渡さなければ未ログイン
 * @returns {object} doc の代わり
 */
function fakeDoc(options = {}) {
	const doc = fakeDocBase(options);
	const createElement = doc.createElement;
	doc.createElement = (tag) => enrich(createElement(tag));
	doc.body = enrich(fakeElement('body'));
	doc.documentElement = enrich(fakeElement('html'));
	doc.documentElement.dataset.theme = 'dark';
	doc.documentElement.clientWidth = 1000;
	doc.defaultView = { innerWidth: 1017 };
	doc.activeElement = null;
	doc.contains = (element) => {
		for (let node = element; node; node = node.parent) if (node === doc.body) return true;
		return false;
	};
	return doc;
}

/**
 * ビュワーと依存の記録を用意する。
 * @param {object} [options] getJsonImpl と settings、setTimeout / clearTimeout (省略時は偽のタイマ) / createImage / saveSetting の差し替え、__NEXT_DATA__ の中身 (nextData)
 * @returns {{viewer: object, doc: object, fetched: string[], navigated: string[], closed: () => number, shadow: () => object, stage: () => object}} 一式
 */
function setup(options = {}) {
	clearSessionCache();
	const doc = fakeDoc({ nextData: options.nextData });
	const fetched = [];
	const navigated = [];
	let closeRequests = 0;
	// 渡されなければ偽のタイマにする。本物だと帯を隠す待ちや保存の待ちが残り、テストが終わってもプロセスが抜けない
	const timers = options.setTimeout ? { setTimeout: options.setTimeout, clearTimeout: options.clearTimeout } : fakeTimers();
	const viewer = createViewer({
		doc,
		settings: options.settings ?? settings(),
		strings: options.strings ?? createStrings('ja'),
		onRequestClose: () => { closeRequests += 1; },
		onNavigate: (workId) => { navigated.push(workId); },
		canExtendSequence: () => false,
		extendSequence: async (current) => current,
		getJsonImpl: options.getJsonImpl ?? (async (url) => {
			fetched.push(url);
			return rawDetail(url.match(/illust\/(\d+)/)[1]);
		}),
		// サイドバーを出すテストだけが渡す。作者情報の取得で通信させない
		fetchUser: options.fetchUser,
		clearUserCache: options.clearUserCache ?? (() => {}),
		setTimeout: timers.setTimeout,
		clearTimeout: timers.clearTimeout,
		createImage: options.createImage,
		pageSync: options.pageSync,
		thumbnailOf: options.thumbnailOf,
		saveSetting: options.saveSetting ?? (async () => true),
	});
	const shadow = () => doc.body.children[0]?.shadowRoot ?? null;
	return {
		viewer,
		doc,
		fetched,
		navigated,
		closed: () => closeRequests,
		shadow,
		stage: () => find(shadow(), '.stage'),
	};
}

/**
 * ステージの click を組み立てる。押し始めと離した先を別々に指定できる。
 * @param {object} stage .stage の代わり
 * @param {object} pressed 押し始めた要素
 * @param {object} released 離した先 (click の target)
 * @returns {Promise<unknown[]>} リスナの完了
 */
async function pressAndRelease(stage, pressed, released) {
	await stage.dispatch('pointerdown', { target: pressed });
	return stage.dispatch('click', { target: released });
}

/**
 * 「押しても閉じない要素」の代わり。closest がセレクタに当たったと答える。
 * @param {object} stage 親にするステージ
 * @param {string} tag タグ名
 * @returns {object} 要素の代わり
 */
function keepOpenElement(stage, tag) {
	const element = enrich(fakeElement(tag));
	element.matchesSelector = () => true;
	stage.appendChild(element);
	return element;
}

/**
 * 余白の代わり。closest は何にも当たらない。
 * @param {object} stage 親にするステージ
 * @returns {object} 要素の代わり
 */
function backdropElement(stage) {
	const element = enrich(fakeElement('div'));
	element.matchesSelector = () => false;
	stage.appendChild(element);
	return element;
}

test('開くと作品を取得して描き、閉じると DOM ごと捨てる', async () => {
	const { viewer, doc, fetched, stage } = setup();
	await viewer.open('1');
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja']);
	assert.equal(viewer.isOpen(), true);
	assert.equal(findAll(stage(), '.frame').length, 1);
	// 読み込み中の文言は描く前に消す
	assert.equal(findAll(stage(), '.status').length, 0);
	viewer.close();
	assert.equal(viewer.isOpen(), false);
	assert.equal(doc.body.children.length, 0);
});

test('作品詳細は HTTP キャッシュを確かめ直し、優先度を上げて取る', async () => {
	// ページ側でいいね・ブックマークした直後に開いたとき、ブラウザに残った古い応答を使わせない
	const inits = [];
	const { viewer } = setup({
		getJsonImpl: async (url, deps, init) => {
			inits.push(init);
			return rawDetail(url.match(/illust\/(\d+)/)[1]);
		},
	});
	await viewer.open('1');
	assert.deepEqual(inits, [{ cache: 'no-cache', priority: 'high' }]);
});

test('openWork は DOM を組む前に作品詳細の取得を始め、priority high を付ける', async () => {
	const calls = [];
	const { viewer, doc } = setup({
		getJsonImpl: (url, jsonDeps, init) => {
			calls.push({ url, deps: jsonDeps, init, hostExists: doc.body.children.length > 0 });
			return new Promise(() => {});
		},
	});
	void viewer.open('1');
	assert.equal(calls.length, 1);
	assert.equal(calls[0].init.priority, 'high');
	assert.equal(calls[0].init.cache, 'no-cache');
	assert.ok(calls[0].deps.signal);
	// 取得の発行はホストを作るより前
	assert.equal(calls[0].hostExists, false);
});

test('作品を送ると前の作品の取得を中断する', async () => {
	const signals = [];
	const { viewer } = setup({
		getJsonImpl: (url, jsonDeps) => {
			signals.push(jsonDeps.signal);
			return new Promise(() => {});
		},
	});
	void viewer.open('1');
	void viewer.open('2');
	assert.equal(signals[0].aborted, true);
	assert.equal(signals[1].aborted, false);
	viewer.close();
	assert.equal(signals[1].aborted, true);
});

test('押し始めに取った詳細を、同じ作品を開いたときに使う', async () => {
	const { viewer, fetched } = setup();
	viewer.prefetchOnPress('1');
	await viewer.open('1');
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja']);
});

test('押し始めと違う作品を開くと、押し始めの取得は止めて取り直す', async () => {
	const signals = [];
	const { viewer } = setup({
		getJsonImpl: (url, jsonDeps) => {
			signals.push(jsonDeps.signal);
			return new Promise(() => {});
		},
	});
	viewer.prefetchOnPress('1');
	void viewer.open('2');
	assert.equal(signals.length, 2);
	assert.equal(signals[0].aborted, true);
});

test('cancelPressPrefetch で押し始めの取得を止める', () => {
	const signals = [];
	const { viewer } = setup({
		getJsonImpl: (url, jsonDeps) => {
			signals.push(jsonDeps.signal);
			return new Promise(() => {});
		},
	});
	viewer.prefetchOnPress('1');
	viewer.cancelPressPrefetch();
	assert.equal(signals.length, 1);
	assert.equal(signals[0].aborted, true);
});

test('close は開いていなくても押し始めの先読みを止める', () => {
	const signals = [];
	const { viewer } = setup({
		getJsonImpl: (url, jsonDeps) => {
			signals.push(jsonDeps.signal);
			return new Promise(() => {});
		},
	});
	viewer.prefetchOnPress('1');
	viewer.close();
	assert.equal(signals[0].aborted, true);
});

test('読み込み中の文言は LOADING_STATUS_DELAY_MS 経ってから出る', async () => {
	const timers = [];
	const { viewer, stage } = setup({
		getJsonImpl: () => new Promise(() => {}),
		setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
		clearTimeout: () => {},
	});
	void viewer.open('1');
	assert.equal(findAll(stage(), '.status').length, 0);
	assert.equal(timers.at(-1).ms, LOADING_STATUS_DELAY_MS);
	timers.at(-1).fn();
	assert.equal(findAll(stage(), '.status').length, 1);
});

test('新しく開いたときだけユーザー情報の覚えを捨て、作品を送る間は保つ', async () => {
	// ページ側でフォローしてから開き直すと、覚えていた isFollowed が古いまま出てしまう。
	// 開いている間はページのボタンを押せないので、送るたびに捨てる必要は無い
	let cleared = 0;
	const { viewer } = setup({ clearUserCache: () => { cleared += 1; } });
	await viewer.open('1', fakeSequence(['1', '2']));
	assert.equal(cleared, 1);
	await viewer.open('2');
	assert.equal(cleared, 1);
	viewer.close();
	await viewer.open('1');
	assert.equal(cleared, 2);
});

test('開いている間は body のスクロールを止め、スクロールバーの幅だけ padding で補う', async () => {
	// overflow: hidden でスクロールバーが消えると背後のページが広がって見える (X.com と同じ補正)
	const { viewer, doc } = setup();
	doc.body.setAttribute('style', 'color:red');
	await viewer.open('1');
	assert.equal(doc.body.getAttribute('style'), 'color:red;overflow:hidden;padding-right:17px');
	viewer.close();
	assert.equal(doc.body.getAttribute('style'), 'color:red');
});

test('開いている間だけ背後を inert にし、元から inert の要素は剥がさない', async () => {
	const { viewer, doc } = setup();
	const plain = enrich(fakeElement('div'));
	const already = enrich(fakeElement('div'));
	already.setAttribute('inert', '');
	doc.body.append(plain, already);
	await viewer.open('1');
	assert.equal(plain.getAttribute('inert'), '');
	assert.equal(already.getAttribute('inert'), '');
	assert.equal(doc.body.children[2].getAttribute('inert'), null, 'ホスト自身には付けない');
	viewer.close();
	assert.equal(plain.getAttribute('inert'), null, '自分が付けた分は外す');
	assert.equal(already.getAttribute('inert'), '', '元から付いていた分は剥がさない');
});

test('閉じたら keydown を document から外す', async () => {
	// 外し忘れると、閉じた後も pixiv 側の全キーを捕捉フェーズで奪い続ける
	const { viewer, doc } = setup();
	await viewer.open('1');
	assert.equal(doc.listeners.keydown.length, 1);
	viewer.close();
	assert.equal(doc.listeners.keydown.length, 0);
});

test('取得を待っている間に閉じたら、届いた応答で描かない', async () => {
	// 閉じた後は stage が無い。応答で描きに行くと例外になる
	let release;
	const { viewer, doc } = setup({
		getJsonImpl: () => new Promise((resolve) => { release = () => resolve(rawDetail('1')); }),
	});
	const opening = viewer.open('1');
	viewer.close();
	release();
	await opening;
	assert.equal(viewer.isOpen(), false);
	assert.equal(doc.body.children.length, 0);
});

test('余白で押して余白で離すと閉じる', async () => {
	const { viewer, stage, closed } = setup();
	await viewer.open('1');
	const backdrop = backdropElement(stage());
	await pressAndRelease(stage(), backdrop, backdrop);
	assert.equal(closed(), 1);
});

test('画像の上で押して余白で離しても閉じない', async () => {
	// click は押し始めと離した先が違うと共通祖先で発火する。
	// 画像をつまもうとした・誤ってドラッグしただけでモーダルが閉じてはいけない
	const { viewer, stage, closed } = setup();
	await viewer.open('1');
	const image = keepOpenElement(stage(), 'img');
	const backdrop = backdropElement(stage());
	await pressAndRelease(stage(), image, backdrop);
	assert.equal(closed(), 0);
	// 余白で押して画像の上で離しても同じ
	await pressAndRelease(stage(), backdrop, image);
	assert.equal(closed(), 0);
});

test('ページカウンタや文言の上で押しても閉じない', async () => {
	// .counter / .pane-error / .status は p だが、余白扱いにして閉じてはいけない
	const { viewer, stage, closed } = setup();
	await viewer.open('1');
	for (const className of ['counter', 'pane-error', 'status']) {
		const text = keepOpenElement(stage(), 'p');
		text.className = className;
		await pressAndRelease(stage(), text, text);
	}
	assert.equal(closed(), 0);
});

/**
 * 押された要素から根までの道筋を持つ click / pointerdown を組み立てる。
 * 道筋は本物と同じく発火した時点のもので、途中で要素が外されても変わらない。
 * @param {object} target 押された要素
 * @param {object[]} ancestors target から根までの祖先 (近い順)
 * @returns {object} イベントの代わり
 */
function pathEvent(target, ancestors) {
	return { target, composedPath: () => [target, ...ancestors] };
}

test('押したボタンの中のアイコンが差し替えで外れていても閉じない', async () => {
	// 引き出すボタンとうごイラの再生ボタンは、押すとアイコンを差し替える。
	// click がステージへ届いた時点で押されたアイコン (svg) は文書から外れていて、
	// closest() ではボタンを辿れない。発火した時点の道筋で見ないと余白扱いで閉じる
	const { viewer, stage, closed } = setup({ settings: settings({ showSidebar: true }), fetchUser: async () => ({}) });
	await viewer.open('1');
	const button = find(stage(), '.sidebar-toggle');
	const detachedIcon = enrich(fakeElement('svg'));
	const event = pathEvent(detachedIcon, [button, stage()]);
	await stage().dispatch('pointerdown', event);
	await stage().dispatch('click', event);
	assert.equal(closed(), 0);
});

test('道筋で見るときも、ステージより外側の祖先では判定しない', async () => {
	// ステージの余白の祖先 (overlay やホスト) が閉じない要素に当たっても、余白は余白として閉じる
	const { viewer, stage, closed } = setup();
	await viewer.open('1');
	const backdrop = backdropElement(stage());
	const outer = enrich(fakeElement('a'));
	const event = pathEvent(backdrop, [stage(), outer]);
	await stage().dispatch('pointerdown', event);
	await stage().dispatch('click', event);
	assert.equal(closed(), 1);
});

test('closeOnBackdrop が偽なら余白を押しても閉じない', async () => {
	const { viewer, stage, closed } = setup({ settings: settings({ closeOnBackdrop: false }) });
	await viewer.open('1');
	const backdrop = backdropElement(stage());
	await pressAndRelease(stage(), backdrop, backdrop);
	assert.equal(closed(), 0);
});

test('開いたときのフォーカスはダイアログ本体に置く', async () => {
	// 中のボタンへ当てると、次にキーを押した瞬間に :focus-visible が立って
	// そのボタンに輪郭が出る。十字キーでフォーカスが動いたように見えてしまう。
	// ダイアログ本体 (tabindex="-1") なら読み上げの起点になり、輪郭も出ない
	const { viewer, shadow } = setup();
	await viewer.open('1');
	const overlay = find(shadow(), '.overlay');
	assert.equal(overlay.getAttribute('tabindex'), '-1');
	assert.equal(overlay.focused, true);
	assert.equal(find(shadow(), '.close').focused, false);
});

test('作品を送ってフォーカスが中から消えたらダイアログ本体へ戻す', async () => {
	// 押していたボタンがペインごと消えると、フォーカスは inert な body へ落ちて読み上げが文脈を失う
	const { viewer, shadow } = setup();
	await viewer.open('1');
	const overlay = find(shadow(), '.overlay');
	// 中の別の部品にフォーカスがある間は動かさない
	overlay.focused = false;
	shadow().activeElement = find(shadow(), '.frame');
	await viewer.open('2');
	assert.equal(overlay.focused, false);
	// 送った先でフォーカスが無くなっていたらダイアログ本体へ
	shadow().activeElement = null;
	await viewer.open('3');
	assert.equal(overlay.focused, true);
});

test('Tab は描画されている要素だけを巡回する', async () => {
	// 幅 900px 以下で display: none になったサイドバーのリンクは hidden 属性が立たない。
	// focus() が無言で失敗して Tab が効かなく見えるので、getClientRects で描画済みかを見る
	const { viewer, doc, shadow } = setup();
	await viewer.open('1');
	const first = enrich(doc.createElement('button'));
	const hidden = enrich(doc.createElement('a'));
	hidden.getClientRects = () => [];
	const last = enrich(doc.createElement('button'));
	last.getClientRects = () => [{}];
	shadow().querySelectorAll = () => [first, hidden, last];
	shadow().activeElement = first;
	const event = { key: KEYS.FOCUS_NEXT, shiftKey: false, preventDefault() {} };
	await doc.dispatch('keydown', event);
	assert.equal(hidden.focused, false);
	assert.equal(last.focused, true);
});

test('取得に失敗したら文言を出す', async () => {
	const { viewer, stage } = setup({ getJsonImpl: async () => { throw new Error('500'); } });
	await viewer.open('1');
	const status = find(stage(), '.status');
	assert.equal(status.textContent, '作品を読み込めませんでした');
	assert.equal(status.getAttribute('role'), 'alert');
	assert.equal(findAll(stage(), '.frame').length, 0);
});

test('作品が見つからない (404) ときは、削除か非公開の可能性を伝える', async () => {
	// 削除済みや存在しない作品の /ajax/illust/{id} は 404 を返す
	const { viewer, stage } = setup({
		getJsonImpl: async () => { throw new PixivError(PIXIV_ERROR_KINDS.NOT_FOUND, 'not found', 404); },
	});
	await viewer.open('1');
	assert.equal(find(stage(), '.status').textContent, '作品が見つかりませんでした。削除されたか、非公開になった可能性があります');
});

test('通信そのものが失敗したときは、接続を確かめるよう伝える', async () => {
	const { viewer, stage } = setup({
		getJsonImpl: async () => { throw new PixivError(PIXIV_ERROR_KINDS.NETWORK, 'network'); },
	});
	await viewer.open('1');
	assert.equal(find(stage(), '.status').textContent, '通信に失敗しました。接続を確かめてから開き直してください');
});

test('描画に失敗したら描きかけのペインを捨ててから文言を出す', async () => {
	// 主役の描画で落ちたときに .frame や .ugoira の横に文言が並ばないように
	// 画像ペインは枠をステージへ足した後に settings.imageQuality を読む。
	// そこで投げさせて「枠を足した後に落ちた」状態を作る
	const broken = settings();
	Object.defineProperty(broken, 'imageQuality', { get() { throw new Error('壊れた設定'); } });
	const { viewer, stage } = setup({ settings: broken });
	await viewer.open('1');
	const status = find(stage(), '.status');
	assert.ok(status, '文言が出る');
	assert.equal(status.textContent, '作品を読み込めませんでした');
	assert.equal(findAll(stage(), '.frame').length, 0);
});

test('描画に失敗した後に主役の設定を変えたら、取得から組み直して文言とサイドバーの欠けを残さない', async () => {
	// 失敗の表示はペインを全部捨てている。主役だけを描き足すと、文言が出たままサイドバーも空になる
	let failing = true;
	const flaky = settings({ showSidebar: true });
	Object.defineProperty(flaky, 'imageQuality', {
		get() {
			if (failing) throw new Error('壊れた設定');
			return 'regular';
		},
	});
	const { viewer, stage, shadow, fetched } = setup({ settings: flaky, fetchUser: async () => ({}) });
	await viewer.open('1');
	assert.ok(find(stage(), '.status'));
	failing = false;
	viewer.setSettings(settings({ showSidebar: true, imageQuality: 'original' }));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/1?lang=ja']);
	assert.equal(find(stage(), '.status'), null);
	assert.equal(findAll(stage(), '.frame').length, 1);
	assert.ok(find(shadow(), '.sidebar').children.length > 0, 'サイドバーも組み直す');
});

test('overlay の aria-label に作品名が乗る', async () => {
	const { viewer, shadow } = setup();
	await viewer.open('1');
	assert.equal(find(shadow(), '.overlay').getAttribute('aria-label'), '作品 1 - 作品ビュワー');
});

test('createViewer は strings を子へ渡す', async () => {
	const strings = createStrings('en');
	const { viewer, doc, shadow } = setup({ strings });
	await viewer.open('1');
	// ダイアログの読み上げ名は英語カタログの値になる。ホストの lang も揃える
	assert.equal(find(shadow(), '.overlay').getAttribute('aria-label'), `作品 1 - ${strings.viewer.DIALOG_LABEL}`);
	assert.equal(doc.body.children[0].lang, strings.lang);
	viewer.dispose();
});

test('描画に効く設定が変わったら通信せずに描き直す', async () => {
	const { viewer, fetched, stage } = setup();
	await viewer.open('1');
	assert.equal(fetched.length, 1);
	viewer.setSettings(settings({ imageQuality: 'original' }));
	await flush();
	assert.equal(fetched.length, 1);
	assert.equal(findAll(stage(), '.frame').length, 1);
});

test('見た目の数値の設定はホストの CSS 変数へ写し、既定に当たる値は上書きを外す', async () => {
	const { viewer, doc } = setup({ settings: settings({ sidebarWidth: 512, sidebarDrawerMax: 70, backdropMode: BACKDROP_MODES.CUSTOM, backdropOpacity: 70, zoomZoneMode: SETTING_MODES.CUSTOM, zoomZoneSize: 35 }) });
	await viewer.open('1');
	const style = doc.body.children[0].style;
	assert.equal(style.getPropertyValue('--sidebar-width'), '512px');
	assert.equal(style.getPropertyValue('--backdrop-alpha'), '0.7');
	assert.equal(style.getPropertyValue('--zoom-zone-width'), '35%');
	assert.equal(style.getPropertyValue('--sidebar-drawer-max'), '70%');
	// テーマに合わせる (0) へ戻したら上書きを外し、テーマごとの既定に任せる。描き直しは要らない
	viewer.setSettings(settings({ sidebarWidth: 384, backdropMode: BACKDROP_MODES.THEME, backdropOpacity: 70, zoomZoneMode: SETTING_MODES.DEFAULT, zoomZoneSize: 35 }));
	assert.equal(style.getPropertyValue('--sidebar-width'), '384px');
	// カスタムでなければ、値が残っていても上書きを外す
	assert.equal(style.getPropertyValue('--backdrop-alpha'), '');
	assert.equal(style.getPropertyValue('--zoom-zone-width'), '');
	viewer.setSettings(settings({ slideshowControlsTransparency: 40, slideshowControlsBlur: 6, slideshowButtonsTransparency: 80, slideshowButtonsBlur: 3 }));
	assert.equal(style.getPropertyValue('--slideshow-controls-transparency'), '40%');
	assert.equal(style.getPropertyValue('--slideshow-controls-blur'), '6px');
	assert.equal(style.getPropertyValue('--slideshow-buttons-transparency'), '80%');
	assert.equal(style.getPropertyValue('--slideshow-buttons-blur'), '3px');
	viewer.dispose();
});

test('描画に効かない設定の変更では描き直さない', async () => {
	const { viewer, stage } = setup();
	await viewer.open('1');
	const frame = find(stage(), '.frame');
	viewer.setSettings(settings({ closeOnBackdrop: false }));
	await flush();
	assert.equal(find(stage(), '.frame'), frame);
});

test('取得を待っている間に設定が変わったら、その作品を取得からやり直す', async () => {
	// 覚えている詳細は前の作品のもの。それを描き直すと別の作品が出てしまう
	let release;
	const { viewer, fetched } = setup({
		getJsonImpl: async (url) => {
			fetched.push(url);
			const id = url.match(/illust\/(\d+)/)[1];
			if (id === '2' && fetched.length === 2) await new Promise((resolve) => { release = resolve; });
			return rawDetail(id);
		},
	});
	await viewer.open('1');
	const opening = viewer.open('2');
	viewer.setSettings(settings({ imageQuality: 'original' }));
	release();
	await opening;
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/2?lang=ja', '/ajax/illust/2?lang=ja']);
});

test('dispose は this に依らず閉じる', async () => {
	const { viewer } = setup();
	await viewer.open('1');
	const { dispose } = viewer;
	dispose();
	assert.equal(viewer.isOpen(), false);
});

test('開いたシェアメニューでは上下キーと Escape をメニューに使わせ、本体は動かない', async () => {
	// これが無いと、メニューの項目を送ろうとした下キーで次の作品へ移る。
	// Escape はメニューを閉じるだけで、モーダルは閉じない
	const { viewer, doc, fetched, shadow, closed } = setup({
		settings: settings({ showSidebar: true }),
		fetchUser: async () => ({}),
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	assert.equal(fetched.length, 1);
	find(shadow(), '.share-button').click();
	const key = (name) => ({ key: name, preventDefault() {}, stopPropagation() {} });
	await doc.dispatch('keydown', key(KEYS.NEXT_WORK));
	await flush();
	assert.equal(fetched.length, 1);
	await doc.dispatch('keydown', key(KEYS.CLOSE));
	assert.equal(closed(), 0);
	// メニューが閉じた後は本体が受ける
	await doc.dispatch('keydown', key(KEYS.NEXT_WORK));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/2?lang=ja']);
	await doc.dispatch('keydown', key(KEYS.CLOSE));
	assert.equal(closed(), 1);
});

test('入力欄の中のキーはビュワーの割り当てに使わない', () => {
	// composedPath の先頭が textarea なら、左右キーで作品が送られてはいけない
	assert.equal(isTextEntry({ composedPath: () => [{ tagName: 'TEXTAREA' }] }), true);
	assert.equal(isTextEntry({ composedPath: () => [{ tagName: 'INPUT' }] }), true);
	assert.equal(isTextEntry({ composedPath: () => [{ tagName: 'BUTTON' }] }), false);
	assert.equal(isTextEntry({ composedPath: () => [] }), false);
	// うごイラのシークバー (レンジ) も入力欄として扱う。左右キーで 1 コマずつ動かすため
	assert.equal(isTextEntry({ composedPath: () => [{ tagName: 'INPUT', type: 'range' }] }), true);
	assert.equal(isTextEntry({}), false);
});

test('編集できる要素の中でも効かせない', () => {
	assert.equal(isTextEntry({ composedPath: () => [{ tagName: 'DIV', isContentEditable: true }] }), true);
});

test('入力欄の中では上下キーで作品が送られない', async () => {
	// document の捕捉フェーズで全キーを取っているので、入力欄を素通しにしないと
	// コメントを書いている最中の上下キーで作品が送られる。composedPath の先頭を入力欄にして確かめる
	const { viewer, doc, fetched } = setup();
	await viewer.open('1', fakeSequence(['1', '2']));
	assert.equal(fetched.length, 1);
	const event = {
		key: KEYS.NEXT_WORK,
		composedPath: () => [{ tagName: 'TEXTAREA' }],
		preventDefault() {},
		stopPropagation() {},
	};
	await doc.dispatch('keydown', event);
	await flush();
	assert.equal(fetched.length, 1, '入力欄の中では作品が送られない');
});

test('入力欄にフォーカスがある状態でも Tab はフォーカストラップに届く', async () => {
	// 入力欄の素通しが Tab まで止めると、フォーカスがモーダルの外 (背後の pixiv) へ抜けてしまう
	const { viewer, doc, shadow } = setup();
	await viewer.open('1');
	const first = enrich(doc.createElement('button'));
	const last = enrich(doc.createElement('button'));
	last.getClientRects = () => [{}];
	shadow().querySelectorAll = () => [first, last];
	shadow().activeElement = first;
	const event = {
		key: KEYS.FOCUS_NEXT,
		shiftKey: false,
		composedPath: () => [{ tagName: 'TEXTAREA' }],
		preventDefault() {},
	};
	await doc.dispatch('keydown', event);
	assert.equal(last.focused, true, 'Tab が navigation.onKeyDown まで届いて次へ巡回する');
});

test('入力欄が空なら Escape でビュワーを閉じる', async () => {
	// 入力欄の素通しが Escape まで止めると、書きかけの文章が無くても閉じなくなってしまう
	const { viewer, doc, closed } = setup();
	await viewer.open('1');
	const event = {
		key: KEYS.CLOSE,
		composedPath: () => [{ tagName: 'TEXTAREA' }],
		preventDefault() {},
		stopPropagation() {},
	};
	await doc.dispatch('keydown', event);
	assert.equal(closed(), 1);
});

test('クリックで原寸表示がオンなら、画像を押すと overlay の直下に原寸レイヤが出る', async () => {
	// ステージの中ではなく overlay の直下。サイドバーの上も覆う
	const { viewer, shadow, stage } = setup({ settings: settings({ clickZoom: true }) });
	await viewer.open('1');
	await find(stage(), 'img').dispatch('click', {});
	const zoom = find(shadow(), '.zoom');
	assert.ok(zoom, '原寸レイヤが出る');
	assert.equal(zoom.parent.className, 'overlay');
	assert.equal(find(zoom, '.zoom-image').src, REGULAR_URL);
});

test('クリックで原寸表示がオフなら、画像を押しても何も出ない', async () => {
	const { viewer, shadow, stage } = setup();
	await viewer.open('1');
	await find(stage(), 'img').dispatch('click', {});
	assert.equal(find(shadow(), '.zoom'), null);
});

test('原寸表示中の Escape はレイヤだけを閉じ、モーダルは閉じない', async () => {
	const { viewer, doc, shadow, stage, closed } = setup({ settings: settings({ clickZoom: true }) });
	await viewer.open('1');
	await find(stage(), 'img').dispatch('click', {});
	await doc.dispatch('keydown', { key: KEYS.CLOSE, preventDefault() {}, stopPropagation() {} });
	assert.equal(find(shadow(), '.zoom'), null);
	assert.equal(closed(), 0, 'モーダルは開いたまま');
});

test('作品を移ると原寸表示は閉じる', async () => {
	// 原寸のまま次の作品へ進むと、開くたびに巨大な画像を読むことになる
	const { viewer, shadow, stage } = setup({ settings: settings({ clickZoom: true }) });
	await viewer.open('1');
	await find(stage(), 'img').dispatch('click', {});
	await viewer.open('2');
	assert.equal(find(shadow(), '.zoom'), null);
});

test('設定を変えて描き直すと原寸表示は閉じる', async () => {
	const { viewer, shadow, stage } = setup({ settings: settings({ clickZoom: true }) });
	await viewer.open('1');
	await find(stage(), 'img').dispatch('click', {});
	viewer.setSettings(settings({ clickZoom: false }));
	await flush();
	assert.equal(find(shadow(), '.zoom'), null);
});

test('Tab は inert を付けた背後の部品を巡回しない', async () => {
	// 原寸表示中はステージとサイドバーに inert が付く。
	// inert の中の要素は focus() が無言で失敗するので、巡回の対象から外す
	const { viewer, doc, shadow } = setup();
	await viewer.open('1');
	const behind = enrich(doc.createElement('button'));
	behind.closest = (selector) => (selector.includes('inert') ? doc.createElement('div') : null);
	const front = enrich(doc.createElement('button'));
	front.closest = () => null;
	shadow().querySelectorAll = () => [behind, front];
	shadow().activeElement = null;
	await doc.dispatch('keydown', { key: KEYS.FOCUS_NEXT, shiftKey: false, preventDefault() {} });
	assert.equal(behind.focused, false);
	assert.equal(front.focused, true);
});

test('巡回先が無くても Tab を素通しさせない', async () => {
	// 原寸表示で 1 枚の作品はクリック領域が hidden で巡回先が空になる。
	// 背後は inert でページ内に行き先が無く、素通しすると文書の外 (アドレスバー) へ抜ける
	const { viewer, doc, shadow } = setup();
	await viewer.open('1');
	shadow().querySelectorAll = () => [];
	let prevented = 0;
	await doc.dispatch('keydown', { key: KEYS.FOCUS_NEXT, shiftKey: false, preventDefault() { prevented += 1; } });
	assert.equal(prevented, 1);
});

/**
 * 隣の画像の温めに使う Image の代わりを作り、作ったものを記録する。
 * @returns {{createImage: () => object, images: object[]}} 工場と記録
 */
function imageRecorder() {
	const images = [];
	return {
		images,
		createImage: () => {
			const image = { src: '', fetchPriority: 'auto' };
			images.push(image);
			return image;
		},
	};
}

/**
 * 取得の URL から作品 ID を読む。
 * @param {string} url 取得の URL
 * @returns {string} 作品 ID
 */
function idOf(url) {
	return url.match(/illust\/(\d+)/)[1];
}

/**
 * 下キー (次の作品) の keydown の代わり。
 * @returns {object} event の代わり
 */
function nextWorkKey() {
	return { key: KEYS.NEXT_WORK, preventDefault() {}, stopPropagation() {} };
}

/**
 * 上キー (前の作品) の keydown の代わり。
 * @returns {object} event の代わり
 */
function prevWorkKey() {
	return { key: KEYS.PREV_WORK, preventDefault() {}, stopPropagation() {} };
}

/**
 * 指定した作品の詳細だけ応答を返さない getJsonImpl を作り、渡された signal を記録する。
 * @param {string} holdId 応答を返さない作品 ID
 * @returns {{getJsonImpl: Function, signals: Object<string, AbortSignal>}} 取得の代わりと記録
 */
function holdingFetch(holdId) {
	const signals = {};
	return {
		signals,
		getJsonImpl: (url, jsonDeps) => {
			const id = idOf(url);
			signals[id] = jsonDeps.signal;
			return id === holdId ? new Promise(() => {}) : Promise.resolve(rawDetail(id));
		},
	};
}

/** 作品 1 のサムネイルと、そこから組める 1 枚目の URL。 */
const THUMBNAIL_URL = 'https://i.pximg.net/c/250x250_80_a2/img-master/img/2026/09/10/00/00/00/1_p0_square1200.jpg';
const THUMBNAIL_REGULAR_URL = 'https://i.pximg.net/img-master/img/2026/09/10/00/00/00/1_p0_master1200.jpg';

test('押し始めた時点で、詳細の応答を待たずに 1 枚目を高い優先度で読み始める', () => {
	const { createImage, images } = imageRecorder();
	const { viewer, fetched } = setup({ createImage, getJsonImpl: undefined });
	viewer.prefetchOnPress('1', { thumbnailUrl: THUMBNAIL_URL });
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja']);
	assert.deepEqual(images.map((image) => [image.src, image.fetchPriority]), [[THUMBNAIL_REGULAR_URL, 'high']]);
});

test('押し始めずに開いたときも、詳細の応答を待たずに 1 枚目を読み始める', () => {
	// キーボードの Enter とタッチは押し始めの合図が無い
	const { createImage, images } = imageRecorder();
	const { viewer } = setup({ createImage, getJsonImpl: () => new Promise(() => {}) });
	void viewer.open('1', undefined, { thumbnailUrl: THUMBNAIL_URL });
	assert.deepEqual(images.map((image) => image.src), [THUMBNAIL_REGULAR_URL]);
	viewer.close();
	assert.equal(images[0].src, '');
});

test('押し始めた作品をそのまま開いたら、読みかけの 1 枚目を入れ直さない', () => {
	let assigned = 0;
	const image = { fetchPriority: 'auto', set src(value) { assigned += 1; } };
	const { viewer } = setup({ createImage: () => image, getJsonImpl: () => new Promise(() => {}) });
	viewer.prefetchOnPress('1', { thumbnailUrl: THUMBNAIL_URL });
	void viewer.open('1', undefined, { thumbnailUrl: THUMBNAIL_URL });
	assert.equal(assigned, 1);
});

test('押し始めを取り消したときと別の作品を開いたときは、読みかけの 1 枚目を止める', () => {
	const { createImage, images } = imageRecorder();
	const { viewer } = setup({ createImage, getJsonImpl: () => new Promise(() => {}) });
	viewer.prefetchOnPress('1', { thumbnailUrl: THUMBNAIL_URL });
	viewer.cancelPressPrefetch();
	assert.equal(images[0].src, '');
	viewer.prefetchOnPress('1', { thumbnailUrl: THUMBNAIL_URL });
	assert.equal(images[0].src, THUMBNAIL_REGULAR_URL);
	void viewer.open('2');
	assert.equal(images[0].src, '');
});

test('上下キーで送った先も、後ろの一覧のサムネイルから読み始める', async () => {
	const { createImage, images } = imageRecorder();
	const { viewer, doc } = setup({
		createImage,
		getJsonImpl: (url) => (idOf(url) === '2' ? Promise.resolve(rawDetail('2')) : new Promise(() => {})),
		thumbnailOf: (id) => (id === '1' ? THUMBNAIL_URL : null),
	});
	await viewer.open('2', fakeSequence(['2', '1']));
	assert.equal(images.length, 0);
	await doc.dispatch('keydown', nextWorkKey());
	assert.deepEqual(images.map((image) => image.src), [THUMBNAIL_REGULAR_URL]);
	viewer.close();
});

test('2 枚目以降から開くときは、/pages を詳細と並べて取る', () => {
	const { viewer, fetched } = setup({ createImage: imageRecorder().createImage });
	viewer.prefetchOnPress('901', { startPage: 2 });
	assert.equal(fetched[0], '/ajax/illust/901?lang=ja');
	return flush().then(() => {
		assert.deepEqual(fetched, ['/ajax/illust/901?lang=ja', '/ajax/illust/901/pages?lang=ja']);
	});
});

test('背後の inert は、フォーカスをダイアログへ移した後に付ける', () => {
	const { viewer, doc } = setup({ getJsonImpl: () => new Promise(() => {}) });
	const order = [];
	const behind = doc.createElement('div');
	doc.body.appendChild(behind);
	const setAttribute = behind.setAttribute;
	behind.setAttribute = (name, ...rest) => { if (name === 'inert') order.push('inert'); return setAttribute.call(behind, name, ...rest); };
	const createElement = doc.createElement;
	doc.createElement = (tag) => {
		const element = createElement(tag);
		const focus = element.focus;
		element.focus = (...args) => { order.push('focus'); return focus?.apply(element, args); };
		return element;
	};
	void viewer.open('1');
	assert.deepEqual(order, ['focus', 'inert']);
	viewer.close();
});

test('見られない作品と分かったら、読みかけの 1 枚目を止める', async () => {
	const { createImage, images } = imageRecorder();
	const { viewer } = setup({ createImage, getJsonImpl: async () => rawDetail('1', { xRestrict: 1 }) });
	const opening = viewer.open('1', undefined, { thumbnailUrl: THUMBNAIL_URL });
	assert.equal(images[0].src, THUMBNAIL_REGULAR_URL);
	await opening;
	assert.equal(images[0].src, '');
	viewer.close();
});

test('原寸を出す設定では、サムネイルから 1 枚目を読み始めない', () => {
	const { createImage, images } = imageRecorder();
	const { viewer } = setup({ settings: settings({ imageQuality: 'original' }), createImage });
	viewer.prefetchOnPress('1', { thumbnailUrl: THUMBNAIL_URL });
	assert.equal(images.length, 0);
});

test('フォローとブックマークの成功を、後回しにしてページ側へ写す', async () => {
	const synced = [];
	const timers = [];
	const { viewer, shadow } = setup({
		settings: settings({ showSidebar: true }),
		nextData: buildNextData({ token: 'csrf-token' }),
		pageSync: { follow: (...args) => { synced.push(['follow', ...args]); }, bookmark: (...args) => { synced.push(['bookmark', ...args]); } },
		fetchUser: async () => ({ isFollowed: false }),
		setTimeout: (fn) => { timers.push(fn); return timers.length; },
		clearTimeout: () => {},
	});
	const originalFetch = globalThis.fetch;
	globalThis.fetch = async (url) => new Response(String(url).includes('bookmark_add.php') ? '[]' : '{"error":false,"body":{"last_bookmark_id":"777"}}', { headers: { 'content-type': 'application/json' } });
	try {
		await viewer.open('1');
		await flush();
		timers.length = 0;
		await find(shadow(), '.action-follow').dispatch('click');
		await find(shadow(), '.count-bookmark').dispatch('click', { shiftKey: false });
		assert.deepEqual(synced, []);
		for (const fn of timers.splice(0)) fn();
		assert.deepEqual(synced, [['follow', '54734418', true], ['bookmark', '1', '777', false]]);
	} finally {
		globalThis.fetch = originalFetch;
		viewer.close();
	}
});

test('prefetchNeighbor が false なら隣を温めない', async () => {
	const { createImage, images } = imageRecorder();
	const { viewer, fetched } = setup({ createImage });
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja']);
	assert.equal(images.length, 0);
});

test('prefetchNeighbor が true なら描き終えた後に隣の詳細を 1 本取り、送ったときに使う', async () => {
	const { createImage, images } = imageRecorder();
	const { viewer, doc, fetched, shadow } = setup({ settings: settings({ prefetchNeighbor: true }), createImage });
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/2?lang=ja']);
	// 1 枚目を優先度を下げて読んでおく
	assert.equal(images.length, 1);
	assert.equal(images[0].src, REGULAR_URL);
	assert.equal(images[0].fetchPriority, 'low');
	await doc.dispatch('keydown', nextWorkKey());
	await flush();
	assert.equal(fetched.filter((url) => url.includes('/illust/2')).length, 1);
	assert.match(find(shadow(), '.overlay').getAttribute('aria-label'), /作品 2/);
});

test('隣の詳細は優先度を下げて取り、開いた作品の詳細は優先度を上げたまま', async () => {
	const inits = {};
	const { viewer } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage: imageRecorder().createImage,
		getJsonImpl: async (url, jsonDeps, init) => {
			inits[idOf(url)] = init;
			return rawDetail(idOf(url));
		},
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.deepEqual(inits['1'], { cache: 'no-cache', priority: 'high' });
	assert.deepEqual(inits['2'], { cache: 'no-cache', priority: 'low' });
});

test('隣の温めは開くときと同じ言語で取る', async () => {
	const { viewer, fetched } = setup({
		settings: settings({ prefetchNeighbor: true }),
		strings: createStrings('en'),
		createImage: imageRecorder().createImage,
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=en', '/ajax/illust/2?lang=en']);
});

test('一度使った隣の先読みは捨て、戻って来たら取り直す', async () => {
	const { viewer, doc, fetched } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage });
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	await doc.dispatch('keydown', nextWorkKey());
	await flush();
	await doc.dispatch('keydown', prevWorkKey());
	await flush();
	await doc.dispatch('keydown', nextWorkKey());
	await flush();
	assert.equal(fetched.filter((url) => url.includes('/illust/2')).length, 2);
});

test('上へ送ったあとは前の向きを温める', async () => {
	const { viewer, doc, fetched } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage });
	await viewer.open('3', fakeSequence(['1', '2', '3', '4']));
	await flush();
	await doc.dispatch('keydown', prevWorkKey());
	await flush();
	// 3 を開いて 4 を温め、上へ送って 2 を開いたら、次は 1 を温める
	assert.deepEqual(fetched.map(idOf), ['3', '4', '2', '1']);
});

test('見られない作品は詳細だけで、画像は読まない', async () => {
	const { createImage, images } = imageRecorder();
	const fetched = [];
	const { viewer } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage,
		// fakeDoc に __NEXT_DATA__ が無いので未ログイン扱い。R-18 は見られない
		getJsonImpl: async (url) => {
			fetched.push(url);
			const id = idOf(url);
			return rawDetail(id, id === '2' ? { xRestrict: 1 } : {});
		},
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.equal(fetched.filter((url) => url.includes('/illust/2')).length, 1);
	assert.equal(images.length, 0);
});

test('隣がうごイラなら poster と meta まで温め、zip は読まない', async (t) => {
	const pageFetched = [];
	t.mock.method(globalThis, 'fetch', async (url) => {
		pageFetched.push(String(url));
		return { ok: false, status: 403 };
	});
	const { createImage, images } = imageRecorder();
	const fetched = [];
	const { viewer, doc } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage,
		getJsonImpl: async (url) => {
			fetched.push(url);
			if (url.includes('ugoira_meta')) {
				return { src: 'https://i.pximg.net/img-zip-ugoira/img/x_ugoira600x600.zip', frames: [] };
			}
			const id = idOf(url);
			return rawDetail(id, id === '2' ? { illustType: 2 } : {});
		},
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/2?lang=ja', '/ajax/illust/2/ugoira_meta?lang=ja']);
	// poster (標準画質) を温める。zip は読まない
	assert.equal(images[0].src, REGULAR_URL);
	assert.deepEqual(pageFetched, []);
	// 温めた meta は作品単位で覚えた取得に入っている。開いたときの再生器はここから引く
	const meta = await fetchUgoiraMeta('2', 'ja', { getJsonImpl: async () => { throw new Error('取り直してはいけない'); } });
	assert.deepEqual(meta.frames, []);
	viewer.close();
	assert.equal(doc.body.children.length, 0);
});

test('隣が複数枚なら /pages も温める。1 枚の作品では取らない', async () => {
	const { createImage } = imageRecorder();
	const fetched = [];
	const { viewer } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage,
		getJsonImpl: async (url) => {
			fetched.push(url);
			if (url.includes('/pages')) return [{ urls: { regular: REGULAR_URL }, width: 1, height: 1 }];
			const id = idOf(url);
			return rawDetail(id, id === '2' ? { pageCount: 3 } : {});
		},
	});
	await viewer.open('1', fakeSequence(['1', '2', '3']));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/2?lang=ja', '/ajax/illust/2/pages?lang=ja']);
	const pages = await fetchIllustPages('2', 'ja', { getJsonImpl: async () => { throw new Error('取り直してはいけない'); } });
	assert.equal(pages.length, 1);
	viewer.close();
});

test('閉じたら隣の先読みを止める', async () => {
	const { getJsonImpl, signals } = holdingFetch('2');
	const { viewer } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage, getJsonImpl });
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	assert.equal(signals['2'].aborted, false);
	viewer.close();
	assert.equal(signals['2'].aborted, true);
});

test('閉じたら温めている画像も止める', async () => {
	const { createImage, images } = imageRecorder();
	const { viewer } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage,
		getJsonImpl: (url) => {
			if (url.includes('ugoira_meta')) return new Promise(() => {});
			const id = idOf(url);
			return Promise.resolve(rawDetail(id, id === '3' ? { illustType: 2 } : {}));
		},
	});
	// 1 を開くと 2 (一枚絵) の画像を温める
	await viewer.open('1', fakeSequence(['1', '2', '3']));
	await flush();
	assert.equal(images[0].src, REGULAR_URL);
	viewer.close();
	assert.equal(images[0].src, '');
	// 2 を開くと 3 (うごイラ) の poster を温める
	await viewer.open('2', fakeSequence(['1', '2', '3']));
	await flush();
	assert.equal(images[0].src, REGULAR_URL);
	viewer.close();
	assert.equal(images[0].src, '');
	// Image は作り直さず 1 つを使い回す
	assert.equal(images.length, 1);
});

test('先読みを使って開いた作品の取得も、閉じたときに止める', async () => {
	const { getJsonImpl, signals } = holdingFetch('2');
	const { viewer, doc } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage, getJsonImpl });
	await viewer.open('1', fakeSequence(['1', '2', '3']));
	await flush();
	await doc.dispatch('keydown', nextWorkKey());
	// 2 は温めた取得をそのまま待っている
	assert.equal(signals['2'].aborted, false);
	viewer.close();
	assert.equal(signals['2'].aborted, true);
});

test('先読みを使って開いた作品の取得も、次に送ったときに止める', async () => {
	const { getJsonImpl, signals } = holdingFetch('2');
	const { viewer } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage, getJsonImpl });
	await viewer.open('1', fakeSequence(['1', '2', '3']));
	await flush();
	void viewer.open('2');
	assert.equal(signals['2'].aborted, false);
	void viewer.open('3');
	assert.equal(signals['2'].aborted, true);
	viewer.close();
});

test('隣の詳細が届く前に別の作品へ移ったら、その画像は読まない', async () => {
	const { createImage, images } = imageRecorder();
	let release = null;
	const { viewer, doc } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage,
		getJsonImpl: (url) => {
			const id = idOf(url);
			if (id === '2') return new Promise((resolve) => { release = () => resolve(rawDetail('2')); });
			return Promise.resolve(rawDetail(id));
		},
	});
	await viewer.open('1', fakeSequence(['0', '1', '2']));
	await flush();
	await doc.dispatch('keydown', prevWorkKey());
	await flush();
	release();
	await flush();
	assert.equal(images.length, 0);
});

test('隣の先読みが失敗していたら、開くときに取り直す', async () => {
	const fetched = [];
	let failNext = true;
	const { viewer, doc, stage } = setup({
		settings: settings({ prefetchNeighbor: true }),
		createImage: imageRecorder().createImage,
		getJsonImpl: async (url) => {
			fetched.push(url);
			const id = idOf(url);
			if (id === '2' && failNext) {
				failNext = false;
				throw new PixivError(PIXIV_ERROR_KINDS.NETWORK, 'offline');
			}
			return rawDetail(id);
		},
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	await doc.dispatch('keydown', nextWorkKey());
	await flush();
	assert.equal(fetched.filter((url) => url.includes('/illust/2')).length, 2);
	assert.equal(findAll(stage(), '.status').length, 0);
	assert.equal(findAll(stage(), '.frame').length, 1);
});

test('prefetchNeighbor を切ったら温めている途中の取得を止める', async () => {
	const { getJsonImpl, signals } = holdingFetch('2');
	const { viewer } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage, getJsonImpl });
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	viewer.setSettings(settings({ prefetchNeighbor: false }));
	assert.equal(signals['2'].aborted, true);
});

test('新しい並びで開き直したら隣の先読みを捨てる', async () => {
	const { getJsonImpl, signals } = holdingFetch('2');
	const { viewer } = setup({ settings: settings({ prefetchNeighbor: true }), createImage: imageRecorder().createImage, getJsonImpl });
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	const warmSignal = signals['2'];
	void viewer.open('2', fakeSequence(['9', '2']));
	assert.equal(warmSignal.aborted, true);
	// 温めた分は使わず取り直す
	assert.notEqual(signals['2'], warmSignal);
	viewer.close();
});

test('サイドバーを出さない設定では閉じるボタンの右に作品ページへのリンクを出す', async () => {
	const { viewer, stage } = setup();
	await viewer.open('1');
	const link = find(stage(), '.work-link');
	assert.equal(link.hidden, false);
	assert.equal(link.href, '/artworks/1');
	assert.equal(link.getAttribute('target'), '_blank');
	assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
	assert.equal(link.textContent, '作品ページへ');
	assert.equal(link.title, '作品ページを新しいタブで開く');
	assert.equal(iconName(link.children[1]), 'openInNew');
	// 閉じるボタンの直後に並ぶ
	const children = stage().children;
	assert.equal(children[children.indexOf(link) - 1].className, 'close');
});

test('サイドバーを出す設定では作品ページへのリンクを隠す', async () => {
	const { viewer, stage } = setup({ settings: settings({ showSidebar: true }), fetchUser: async () => ({}) });
	await viewer.open('1');
	assert.equal(find(stage(), '.work-link').hidden, true);
});

test('作品を送ると作品ページへのリンクも送った先を指す', async () => {
	const { viewer, doc, stage } = setup();
	await viewer.open('1', fakeSequence(['1', '2']));
	await doc.dispatch('keydown', { key: KEYS.NEXT_WORK, preventDefault() {}, stopPropagation() {} });
	await flush();
	assert.equal(find(stage(), '.work-link').href, '/artworks/2');
});

test('作品ページへのリンクには表示言語の接頭辞を付ける', async () => {
	const { viewer, doc, stage } = setup();
	doc.location = { pathname: '/en/users/54734418' };
	await viewer.open('1');
	assert.equal(find(stage(), '.work-link').href, '/en/artworks/1');
});

test('作品の取得に失敗しても作品ページへのリンクは出す', async () => {
	const { viewer, stage } = setup({
		getJsonImpl: async () => { throw new PixivError(PIXIV_ERROR_KINDS.NETWORK, 'offline'); },
	});
	await viewer.open('1');
	const link = find(stage(), '.work-link');
	assert.equal(link.hidden, false);
	assert.equal(link.href, '/artworks/1');
});

test('サイドバーの設定を切り替えると作品ページへのリンクの見え方も追従する', async () => {
	const { viewer, stage } = setup({ fetchUser: async () => ({}) });
	await viewer.open('1');
	viewer.setSettings(settings({ showSidebar: true }));
	await flush();
	assert.equal(find(stage(), '.work-link').hidden, true);
	viewer.setSettings(settings({ showSidebar: false }));
	await flush();
	assert.equal(find(stage(), '.work-link').hidden, false);
});

/**
 * サイドバーを出す設定のビュワーを用意する。作者情報の取得で通信させない。
 * @returns {ReturnType<typeof setup>} 一式
 */
function setupWithSidebar() {
	return setup({ settings: settings({ showSidebar: true }), fetchUser: async () => ({}) });
}

/**
 * ダイアログ本体 (.overlay) が引き出した印を持っているか。
 * @param {object} shadowRoot Shadow DOM の代わり
 * @returns {boolean} 引き出していれば true
 */
function drawerOpen(shadowRoot) {
	return 'sidebarOpen' in find(shadowRoot, '.overlay').dataset;
}

test('サイドバーを出す設定では引き出すボタンを置き、畳んだ状態から始める', async () => {
	const { viewer, stage, shadow } = setupWithSidebar();
	await viewer.open('1');
	const toggle = find(stage(), '.sidebar-toggle');
	assert.equal(toggle.hidden, false);
	assert.equal(toggle.getAttribute('aria-expanded'), 'false');
	assert.equal(toggle.getAttribute('aria-label'), 'サイドバーを開く');
	assert.equal(toggle.title, 'サイドバーを開く');
	assert.equal(toggle.getAttribute('aria-controls'), find(shadow(), '.sidebar').id);
	assert.equal(iconName(toggle.children[0]), 'sidebarOpen');
	assert.equal(drawerOpen(shadow()), false);
});

test('引き出すボタンを押すたびにサイドバーを開け閉めする', async () => {
	const { viewer, stage, shadow } = setupWithSidebar();
	await viewer.open('1');
	const toggle = find(stage(), '.sidebar-toggle');
	toggle.click();
	assert.equal(drawerOpen(shadow()), true);
	assert.equal(toggle.getAttribute('aria-expanded'), 'true');
	assert.equal(toggle.getAttribute('aria-label'), 'サイドバーを閉じる');
	assert.equal(iconName(toggle.children[0]), 'sidebarClose');
	toggle.click();
	assert.equal(drawerOpen(shadow()), false);
	assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('引き出したサイドバーは作品を送っても開いたまま', async () => {
	const { viewer, doc, stage, shadow } = setupWithSidebar();
	await viewer.open('1', fakeSequence(['1', '2']));
	find(stage(), '.sidebar-toggle').click();
	await doc.dispatch('keydown', { key: KEYS.NEXT_WORK, preventDefault() {}, stopPropagation() {} });
	await flush();
	assert.equal(drawerOpen(shadow()), true);
	assert.equal(find(stage(), '.sidebar-toggle').getAttribute('aria-expanded'), 'true');
});

test('ビュワーを閉じて開き直すと、サイドバーは畳んだ状態に戻る', async () => {
	const { viewer, stage, shadow } = setupWithSidebar();
	await viewer.open('1');
	find(stage(), '.sidebar-toggle').click();
	viewer.close();
	await viewer.open('1');
	assert.equal(drawerOpen(shadow()), false);
	assert.equal(find(stage(), '.sidebar-toggle').getAttribute('aria-expanded'), 'false');
});

test('サイドバーを出さない設定では引き出すボタンを隠す', async () => {
	const { viewer, stage, shadow } = setup();
	await viewer.open('1');
	assert.equal(find(stage(), '.sidebar-toggle').hidden, true);
	assert.equal(drawerOpen(shadow()), false);
});

test('引き出したままサイドバーの設定を切ると引き出した印も外し、戻すと開いた状態に戻る', async () => {
	const { viewer, stage, shadow } = setupWithSidebar();
	await viewer.open('1');
	find(stage(), '.sidebar-toggle').click();
	viewer.setSettings(settings({ showSidebar: false }));
	await flush();
	assert.equal(find(stage(), '.sidebar-toggle').hidden, true);
	assert.equal(drawerOpen(shadow()), false);
	viewer.setSettings(settings({ showSidebar: true }));
	await flush();
	assert.equal(drawerOpen(shadow()), true);
});

test('isRangeInput はレンジ (シークバー) の上で押されたキーだけを見分ける', () => {
	// レンジの上でも上下キーは作品の移動へ回す。見分けられないとシークバーを触った後に作品を送れない
	assert.equal(isRangeInput({ composedPath: () => [{ tagName: 'INPUT', type: 'range' }] }), true);
	assert.equal(isRangeInput({ composedPath: () => [{ tagName: 'INPUT', type: 'text' }] }), false);
	assert.equal(isRangeInput({ composedPath: () => [{ tagName: 'TEXTAREA' }] }), false);
	assert.equal(isRangeInput({ composedPath: () => [] }), false);
});

test('作品の読み込み中は画面端のページ送りの領域を、押しても閉じない印にする', async () => {
	const { getJsonImpl } = holdingFetch('2');
	const { viewer, stage } = setup({ settings: settings({ navZones: 'both' }), getJsonImpl });
	await viewer.open('1', fakeSequence(['1', '2']));
	stage().getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
	await stage().dispatch('pointermove', { clientX: 990, clientY: 400 });
	// 1 枚の作品の右端はどちらにも送れないので領域として扱わない
	assert.equal(stage().dataset.navZone, undefined);
	void viewer.open('2');
	// 主役のペインを捨てた直後に描き直す。送れるかが分からない間は閉じない印
	assert.equal(stage().dataset.navZone, 'idle');
	viewer.close();
});

test('読み込みに失敗したら、ページ送りの領域を読み込み中の扱いから戻す', async () => {
	const { viewer, stage } = setup({
		settings: settings({ navZones: 'both' }),
		getJsonImpl: async (url) => {
			if (idOf(url) === '2') throw new PixivError(PIXIV_ERROR_KINDS.NETWORK, 'offline');
			return rawDetail(idOf(url));
		},
	});
	await viewer.open('1');
	stage().getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
	await stage().dispatch('pointermove', { clientX: 990, clientY: 400 });
	await viewer.open('2');
	assert.equal(stage().dataset.navZone, undefined);
});

test('主役の設定だけが変わったら、サイドバーは作り直さず作品詳細も取り直さない', async () => {
	const { viewer, fetched, shadow, stage } = setupWithSidebar();
	await viewer.open('1');
	const sidebarContent = find(shadow(), '.sidebar').children[0];
	const frame = find(stage(), '.frame');
	viewer.setSettings(settings({ showSidebar: true, imageQuality: 'original' }));
	await flush();
	assert.equal(fetched.length, 1);
	assert.equal(find(shadow(), '.sidebar').children[0], sidebarContent, 'コメント欄も読んでいた位置もそのまま');
	assert.notEqual(find(stage(), '.frame'), frame, '画像は新しい設定で作り直す');
	assert.equal(findAll(stage(), '.frame').length, 1);
});

test('サイドバーの設定が変わったら作品詳細から取り直して組み直す', async () => {
	// 覚えている詳細には、開いてから押したいいね・ブックマークが入っていない
	const { viewer, fetched, shadow } = setup({ fetchUser: async () => ({}) });
	await viewer.open('1');
	viewer.setSettings(settings({ showSidebar: true }));
	await flush();
	assert.deepEqual(fetched, ['/ajax/illust/1?lang=ja', '/ajax/illust/1?lang=ja']);
	assert.equal(find(shadow(), '.sidebar').hidden, false);
});

/** 自動送りのテストで選ぶ送る間隔 (秒)。帯を隠すまでの待ち (3000ms) と重ならない長さにする */
const SLIDESHOW_TEST_INTERVAL = 4;

/** 上の間隔で張られるタイマーの長さ (ms) */
const SLIDESHOW_TEST_INTERVAL_MS = SLIDESHOW_TEST_INTERVAL * 1000;

/** 選び直した先の送る間隔 (秒) と、そのタイマーの長さ (ms) */
const SLIDESHOW_SHORT_INTERVAL = 2;
const SLIDESHOW_SHORT_INTERVAL_MS = SLIDESHOW_SHORT_INTERVAL * 1000;

/** 2 枚目の画像の URL。safeCdnUrl の関門を通す形にする */
const PAGE2_URL = 'https://i.pximg.net/img-master/img/2026/09/10/00/00/00/x_p1_master1200.jpg';

/**
 * 自動送りをオンにした設定の代わり。
 * @param {object} [overrides] 上書きする値
 * @returns {object} settings の代わり
 */
function slideshowSettings(overrides = {}) {
	return settings({
		slideshow: SLIDESHOW_MODES.WORK,
		slideshowInterval: SLIDESHOW_TEST_INTERVAL,
		slideshowIntervalCustom: 5,
		slideshowLoop: false,
		...overrides,
	});
}

/**
 * 張られたタイマーを覚えて、指定の長さのものだけを手で発火させる偽のタイマー。
 * @returns {{setTimeout: Function, clearTimeout: Function, ids: (ms: number) => number[], fire: (ms: number) => void, size: () => number}} 一式
 */
function fakeTimers() {
	const pending = new Map();
	let nextId = 1;
	return {
		setTimeout: (fn, ms) => {
			const id = nextId;
			nextId += 1;
			pending.set(id, { fn, ms });
			return id;
		},
		clearTimeout: (id) => { pending.delete(id); },
		ids: (ms) => [...pending].filter(([, timer]) => timer.ms === ms).map(([id]) => id),
		fire: (ms) => {
			for (const [id, timer] of [...pending]) {
				if (timer.ms !== ms) continue;
				pending.delete(id);
				timer.fn();
			}
		},
		size: () => pending.size,
	};
}

/**
 * 作品 1 の /pages を 2 枚で覚えさせる。画像ペインは作品単位で覚えた取得を使う。
 * @returns {Promise<void>}
 */
async function primeTwoPages() {
	await fetchIllustPages('1', 'ja', {
		getJsonImpl: async () => [
			{ urls: { regular: REGULAR_URL }, width: 1, height: 1 },
			{ urls: { regular: PAGE2_URL }, width: 1, height: 1 },
		],
	});
}

/**
 * 2 枚の作品 1 を自動送りの設定で開き、1 枚目の読み込みを終えて再生を始める。
 * @param {object} [options] settings の上書きと setup への追加
 * @returns {Promise<object>} setup の一式と timers
 */
async function openPlaying(options = {}) {
	const timers = fakeTimers();
	await primeTwoPages();
	const env = setup({
		...options,
		settings: slideshowSettings(options.settings),
		setTimeout: timers.setTimeout,
		clearTimeout: timers.clearTimeout,
		getJsonImpl: async (url) => rawDetail(idOf(url), { pageCount: 2 }),
	});
	await env.viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	await find(env.stage(), 'img').dispatch('load', {});
	await find(env.stage(), '.slideshow-toggle').click();
	return { ...env, timers };
}

test('自動送りがオフならステージに帯を置かず、オンなら置いて data-slideshow を立てる', async () => {
	const off = setup();
	await off.viewer.open('1');
	assert.equal(find(off.stage(), '.slideshow-controls'), null);
	assert.equal(off.stage().dataset.slideshow, undefined);

	const on = setup({ settings: slideshowSettings() });
	await on.viewer.open('1');
	const controls = find(on.stage(), '.slideshow-controls');
	assert.ok(controls, '帯がある');
	assert.equal(on.stage().dataset.slideshow, SLIDESHOW_MODES.WORK);
	// 作品を送っても作り直さない (フォーカスを失わない)
	await on.viewer.open('2');
	assert.equal(find(on.stage(), '.slideshow-controls'), controls);
});

test('再生して 1 枚目の読み込みを終えると、間隔が経ったところで 2 枚目へ進む', async () => {
	const { stage, timers } = await openPlaying();
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
	assert.equal(find(stage(), '.counter').textContent, '1/2');
	timers.fire(SLIDESHOW_TEST_INTERVAL_MS);
	await flush();
	assert.equal(find(stage(), '.counter').textContent, '2/2');
	assert.equal(find(stage(), 'img').src, PAGE2_URL);
});

test('手でページを送った先が読み終わるまでは、前の計時で送らない', async () => {
	const { doc, stage, timers } = await openPlaying();
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
	await doc.dispatch('keydown', { key: KEYS.NEXT_PAGE, preventDefault() {}, stopPropagation() {} });
	assert.equal(find(stage(), '.counter').textContent, '2/2');
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), [], '読み込み中は数えない');
	timers.fire(SLIDESHOW_TEST_INTERVAL_MS);
	await flush();
	assert.equal(find(stage(), '.slideshow-toggle').getAttribute('aria-label'), createStrings('ja').slideshow.PAUSE, '再生は続く');
	await find(stage(), 'img').dispatch('load', {});
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1, '読み終えたら最初から数える');
});

test('設定でオフにすると帯を外して再生を止め、オンへ戻すと停止状態の帯を出す', async () => {
	const { viewer, stage, timers } = await openPlaying();
	viewer.setSettings(slideshowSettings({ slideshow: SLIDESHOW_MODES.OFF }));
	assert.equal(find(stage(), '.slideshow-controls'), null);
	assert.equal(stage().dataset.slideshow, undefined);
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), [], '計時が止まる');

	viewer.setSettings(slideshowSettings({ slideshow: SLIDESHOW_MODES.SEQUENCE }));
	const toggle = find(stage(), '.slideshow-toggle');
	assert.equal(toggle.getAttribute('aria-label'), createStrings('ja').slideshow.PLAY);
	assert.equal(stage().dataset.slideshow, SLIDESHOW_MODES.SEQUENCE);
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
});

test('速度のパネルを開いたまま設定でオフにして戻しても、パネルによる一時停止は残らない', async () => {
	// 帯は外すときにパネルの開閉を知らせない
	const { viewer, stage, timers } = await openPlaying();
	await find(stage(), '.slideshow-speed').click();
	viewer.setSettings(slideshowSettings({ slideshow: SLIDESHOW_MODES.OFF }));
	viewer.setSettings(slideshowSettings());
	await find(stage(), '.slideshow-toggle').click();
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
});

test('隠れた帯は、どのキーを押しても出し直す', async () => {
	const timers = fakeTimers();
	const { viewer, doc, stage } = setup({ settings: slideshowSettings(), setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
	await viewer.open('1');
	timers.fire(SLIDESHOW_CONTROLS_IDLE_MS);
	const controls = find(stage(), '.slideshow-controls');
	assert.equal(controls.dataset.idle, '');
	await doc.dispatch('keydown', { key: 'a', preventDefault() {}, stopPropagation() {} });
	assert.equal(controls.dataset.idle, undefined);
});

test('設定のループだけが変わっても計時をやり直さず、間隔が変わったらやり直す', async () => {
	const { viewer, timers } = await openPlaying();
	const before = timers.ids(SLIDESHOW_TEST_INTERVAL_MS);
	viewer.setSettings(slideshowSettings({ slideshowLoop: true }));
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), before);
	viewer.setSettings(slideshowSettings({ slideshowLoop: true, slideshowInterval: SLIDESHOW_SHORT_INTERVAL }));
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
	assert.equal(timers.ids(SLIDESHOW_SHORT_INTERVAL_MS).length, 1);
});

test('速度のパネルを開いている間は、Escape で閉じず、下キーで作品を送らない', async () => {
	const { viewer, doc, stage, closed, navigated } = setup({ settings: slideshowSettings() });
	await viewer.open('1', fakeSequence(['1', '2']));
	await find(stage(), '.slideshow-speed').click();
	const option = findAll(stage(), '.slideshow-speed-option')[0];
	const key = (name) => ({ key: name, composedPath: () => [option], preventDefault() {}, stopPropagation() {} });
	await doc.dispatch('keydown', key(KEYS.NEXT_WORK));
	await flush();
	assert.deepEqual(navigated, [], '作品は移らない');
	await doc.dispatch('keydown', key(KEYS.CLOSE));
	assert.equal(closed(), 0, 'ビュワーは閉じない');
	assert.equal(find(stage(), '.slideshow-speed-panel').hidden, true, 'パネルだけが閉じる');
	// パネルを閉じた後は本体が受ける
	await doc.dispatch('keydown', nextWorkKey());
	await flush();
	assert.deepEqual(navigated, ['2']);
});

test('ループを押すと手元の設定を差し替えて保存し、計時はやり直さない', async () => {
	const saved = [];
	const { stage, timers } = await openPlaying({
		saveSetting: async (key, value) => { saved.push([key, value]); return true; },
	});
	const before = timers.ids(SLIDESHOW_TEST_INTERVAL_MS);
	await find(stage(), '.slideshow-loop').click();
	await flush();
	assert.deepEqual(saved, [], '少し待ってから保存する');
	timers.fire(SLIDESHOW_SAVE_DELAY_MS);
	await flush();
	assert.deepEqual(saved, [['slideshowLoop', true]]);
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), before);
});

test('送る間隔を選ぶと保存し、パネルを閉じたら新しい間隔で数える。保存に失敗しても止まらない', async () => {
	const saved = [];
	const { doc, stage, timers } = await openPlaying({
		saveSetting: async (key, value) => {
			saved.push([key, value]);
			throw new Error('保存できない');
		},
	});
	await find(stage(), '.slideshow-speed').click();
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), [], 'パネルを開いている間は数えない');
	const short = findAll(stage(), '.slideshow-speed-option')
		.find((item) => item.dataset.interval === String(SLIDESHOW_SHORT_INTERVAL));
	await short.click();
	timers.fire(SLIDESHOW_SAVE_DELAY_MS);
	await flush();
	assert.deepEqual(saved, [['slideshowInterval', SLIDESHOW_SHORT_INTERVAL]]);
	await doc.dispatch('keydown', { key: KEYS.CLOSE, composedPath: () => [short], preventDefault() {}, stopPropagation() {} });
	assert.equal(timers.ids(SLIDESHOW_SHORT_INTERVAL_MS).length, 1);
});

/**
 * 速度の項目を、間隔の値で引く。
 * @param {object} stage .stage の代わり
 * @param {number|string} value data-interval の値
 * @returns {object} 項目
 */
function speedOption(stage, value) {
	return findAll(stage, '.slideshow-speed-option').find((item) => item.dataset.interval === String(value));
}

/**
 * 選んでいる速度の項目の上で押したキーの代わり。
 * @param {object} stage .stage の代わり
 * @param {string} name キー名
 * @returns {object} event の代わり
 */
function keyOnCheckedOption(stage, name) {
	const target = findAll(stage, '.slideshow-speed-option').find((item) => item.getAttribute('aria-checked') === 'true');
	return { key: name, composedPath: () => [target], preventDefault() {}, stopPropagation() {} };
}

test('帯で続けて選び直しても、キーごとに最後の値を待ってから 1 回だけ保存する', async () => {
	const saved = [];
	const { doc, stage, timers } = await openPlaying({
		saveSetting: async (key, value) => { saved.push([key, value]); return true; },
	});
	await find(stage(), '.slideshow-speed').click();
	// 4 秒 -> カスタム -> 2 秒 -> 3 秒
	await doc.dispatch('keydown', keyOnCheckedOption(stage(), 'ArrowRight'));
	await doc.dispatch('keydown', keyOnCheckedOption(stage(), 'ArrowRight'));
	await doc.dispatch('keydown', keyOnCheckedOption(stage(), 'ArrowRight'));
	await find(stage(), '.slideshow-loop').click();
	await find(stage(), '.slideshow-loop').click();
	await flush();
	assert.deepEqual(saved, [], '待っている間は保存しない');
	timers.fire(SLIDESHOW_SAVE_DELAY_MS);
	await flush();
	assert.deepEqual(saved, [['slideshowInterval', 3], ['slideshowLoop', false]]);
	timers.fire(SLIDESHOW_SAVE_DELAY_MS);
	await flush();
	assert.equal(saved.length, 2, '保存し終えたものは繰り返さない');
});

test('保存を待っている間に閉じる・帯を外すと、その場で保存する', async () => {
	const saved = [];
	const saveSetting = async (key, value) => { saved.push([key, value]); return true; };
	const { viewer, stage, timers } = await openPlaying({ saveSetting });
	await find(stage(), '.slideshow-loop').click();
	viewer.close();
	await flush();
	assert.deepEqual(saved, [['slideshowLoop', true]]);
	assert.equal(timers.size(), 0, '保存の待ちを残さない');

	const removed = await openPlaying({ saveSetting });
	saved.length = 0;
	await find(removed.stage(), '.slideshow-speed').click();
	await speedOption(removed.stage(), SLIDESHOW_SHORT_INTERVAL).click();
	removed.viewer.setSettings(slideshowSettings({ slideshow: SLIDESHOW_MODES.OFF }));
	await flush();
	assert.deepEqual(saved, [['slideshowInterval', SLIDESHOW_SHORT_INTERVAL]]);
	removed.timers.fire(SLIDESHOW_SAVE_DELAY_MS);
	await flush();
	assert.equal(saved.length, 1);
});

test('保存を待っている間に古い設定が届いても、帯の表示と計時は選んだ値のまま', async () => {
	const { viewer, doc, stage, timers } = await openPlaying();
	await find(stage(), '.slideshow-speed').click();
	const short = speedOption(stage(), SLIDESHOW_SHORT_INTERVAL);
	await short.click();
	// 前の保存の通知が遅れて届いた
	viewer.setSettings(slideshowSettings());
	assert.equal(short.getAttribute('aria-checked'), 'true');
	assert.equal(find(stage(), '.slideshow-speed-label').textContent, `${SLIDESHOW_SHORT_INTERVAL} 秒`);
	await doc.dispatch('keydown', { key: KEYS.CLOSE, composedPath: () => [short], preventDefault() {}, stopPropagation() {} });
	assert.equal(timers.ids(SLIDESHOW_SHORT_INTERVAL_MS).length, 1);
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
	// 保存した値の通知が届けば、そのまま受け入れる
	timers.fire(SLIDESHOW_SAVE_DELAY_MS);
	await flush();
	viewer.setSettings(slideshowSettings({ slideshowInterval: SLIDESHOW_SHORT_INTERVAL }));
	assert.equal(short.getAttribute('aria-checked'), 'true');
	viewer.setSettings(slideshowSettings());
	assert.equal(speedOption(stage(), SLIDESHOW_TEST_INTERVAL).getAttribute('aria-checked'), 'true', '保存し終えた後の変更は受け入れる');
});

test('isTypingTarget は文字を打つ要素だけを見分ける', () => {
	assert.equal(isTypingTarget({ tagName: 'TEXTAREA' }), true);
	assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true);
	assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'text' }), true);
	assert.equal(isTypingTarget({ tagName: 'INPUT', type: 'range' }), false);
	assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false);
	assert.equal(isTypingTarget(null), false);
});

test('入力欄にフォーカスがある間は数えず、入力欄どうしの移動では数え直さない', async () => {
	const { shadow, timers } = await openPlaying();
	const overlay = find(shadow(), '.overlay');
	const textarea = { tagName: 'TEXTAREA' };
	const input = { tagName: 'INPUT', type: 'text' };
	await overlay.dispatch('focusin', { target: textarea });
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
	await overlay.dispatch('focusout', { relatedTarget: input });
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), [], '行き先も入力欄なら、外れた時点で数え直さない');
	await overlay.dispatch('focusin', { target: input });
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
	await overlay.dispatch('focusout', { relatedTarget: null });
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
});

test('タブが隠れている間は数えない。隠れた状態で開いても数えない', async () => {
	const { doc, timers } = await openPlaying();
	doc.visibilityState = 'hidden';
	await doc.dispatch('visibilitychange', {});
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
	doc.visibilityState = 'visible';
	await doc.dispatch('visibilitychange', {});
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);

	const hiddenTimers = fakeTimers();
	const hidden = setup({ settings: slideshowSettings(), setTimeout: hiddenTimers.setTimeout, clearTimeout: hiddenTimers.clearTimeout });
	hidden.doc.visibilityState = 'hidden';
	await hidden.viewer.open('1');
	await find(hidden.stage(), 'img').dispatch('load', {});
	await find(hidden.stage(), '.slideshow-toggle').click();
	assert.deepEqual(hiddenTimers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
});

test('原寸表示を開いている間は数えない', async () => {
	const { doc, stage, timers } = await openPlaying({ settings: { clickZoom: true } });
	await find(stage(), 'img').dispatch('click', {});
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), []);
	await doc.dispatch('keydown', { key: KEYS.CLOSE, preventDefault() {}, stopPropagation() {} });
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
});

test('見られない作品・取得や描画に失敗した作品でも、表示し終えた扱いにして止まらない', async () => {
	const cases = [
		{ getJsonImpl: async (url) => rawDetail(idOf(url), { xRestrict: 1 }) },
		{ getJsonImpl: async () => { throw new PixivError(PIXIV_ERROR_KINDS.NETWORK, 'network'); } },
	];
	for (const extra of cases) {
		const timers = fakeTimers();
		const { viewer, stage } = setup({
			...extra,
			settings: slideshowSettings({ slideshow: SLIDESHOW_MODES.SEQUENCE }),
			setTimeout: timers.setTimeout,
			clearTimeout: timers.clearTimeout,
		});
		await viewer.open('1', fakeSequence(['1', '2']));
		await find(stage(), '.slideshow-toggle').click();
		assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
	}

	const timers = fakeTimers();
	const broken = slideshowSettings();
	Object.defineProperty(broken, 'imageQuality', { get() { throw new Error('壊れた設定'); } });
	const { viewer, stage } = setup({ settings: broken, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
	await viewer.open('1');
	await find(stage(), '.slideshow-toggle').click();
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
});

test('並びで送る自動送りは、コメントに書きかけがある間は作品を移らず数え直す', async () => {
	const timers = fakeTimers();
	const { viewer, stage, shadow, navigated } = setup({
		settings: slideshowSettings({ slideshow: SLIDESHOW_MODES.SEQUENCE, showSidebar: true }),
		fetchUser: async () => ({}),
		nextData: buildNextData({ token: 'csrf-token' }),
		setTimeout: timers.setTimeout,
		clearTimeout: timers.clearTimeout,
	});
	await viewer.open('1', fakeSequence(['1', '2']));
	await flush();
	await find(stage(), 'img').dispatch('load', {});
	await find(stage(), '.slideshow-toggle').click();
	const input = find(shadow(), '.comment-form-input');
	assert.ok(input, 'コメントの入力欄がある');
	input.value = '書きかけ';
	timers.fire(SLIDESHOW_TEST_INTERVAL_MS);
	await flush();
	assert.deepEqual(navigated, [], '作品を移らない');
	assert.equal(find(shadow(), '.comment-form-input'), input, '入力欄を作り直さない');
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1, '数え直す');
	assert.equal(find(stage(), '.slideshow-toggle').getAttribute('aria-label'), createStrings('ja').slideshow.PAUSE);
	input.value = '';
	timers.fire(SLIDESHOW_TEST_INTERVAL_MS);
	await flush();
	assert.deepEqual(navigated, ['2'], '書きかけが無くなれば移る');
});

test('うごイラを読み込んでいる間に設定で主役を描き直しても、描き終えたら表示し終えた扱いにする', async (t) => {
	t.mock.method(console, 'warn', () => {});
	let rejectMeta;
	// 主役の描き直しの前後で、同じ meta の取得を待たせる
	void fetchUgoiraMeta('1', 'ja', { getJsonImpl: () => new Promise((_, reject) => { rejectMeta = reject; }) }).catch(() => {});
	const timers = fakeTimers();
	const { viewer, stage } = setup({
		settings: slideshowSettings(),
		setTimeout: timers.setTimeout,
		clearTimeout: timers.clearTimeout,
		getJsonImpl: async (url) => rawDetail(idOf(url), { illustType: 2 }),
	});
	const opening = viewer.open('1');
	await flush();
	await find(stage(), '.slideshow-toggle').click();
	viewer.setSettings(slideshowSettings({ imageQuality: 'original' }));
	await flush();
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), [], '描き終えるまでは数えない');
	rejectMeta(new Error('meta を取れない'));
	await opening;
	await flush();
	assert.equal(timers.ids(SLIDESHOW_TEST_INTERVAL_MS).length, 1);
});

test('閉じると visibilitychange を外し、タイマーを残さない。開き直すと停止状態から始まる', async () => {
	const { viewer, doc, stage, timers } = await openPlaying();
	await find(stage(), '.slideshow-speed').click();
	viewer.close();
	assert.equal((doc.listeners.visibilitychange ?? []).length, 0);
	assert.equal(timers.size(), 0);

	await viewer.open('1');
	await flush();
	await find(stage(), 'img').dispatch('load', {});
	assert.deepEqual(timers.ids(SLIDESHOW_TEST_INTERVAL_MS), [], '再生は持ち越さない');
	assert.equal(find(stage(), '.slideshow-toggle').getAttribute('aria-label'), createStrings('ja').slideshow.PLAY);
});

test('設定がオンならフォロー成功でおすすめを頼む', () => {
	const requested = [];
	const onFollowed = followedHandler(() => ({ recommendOnFollow: true }), (userId) => { requested.push(userId); });
	onFollowed('11');
	assert.deepEqual(requested, ['11']);
});

test('設定がオフならおすすめを頼まない', () => {
	const requested = [];
	const onFollowed = followedHandler(() => ({ recommendOnFollow: false }), (userId) => { requested.push(userId); });
	onFollowed('11');
	assert.deepEqual(requested, []);
});

test('開いたまま設定を切り替えると、次のフォローから押した時点の設定に従う', () => {
	const requested = [];
	let current = { recommendOnFollow: true };
	const onFollowed = followedHandler(() => current, (userId) => { requested.push(userId); });
	current = { recommendOnFollow: false };
	onFollowed('11');
	current = { recommendOnFollow: true };
	onFollowed('12');
	assert.deepEqual(requested, ['12']);
});

test('おすすめの要求はその場で出さず、後回しにする (フォローボタンの切り替えを先に描かせる)', () => {
	const requested = [];
	const deferred = [];
	const onFollowed = followedHandler(() => ({ recommendOnFollow: true }), (userId) => { requested.push(userId); }, (fn) => { deferred.push(fn); });
	onFollowed('11');
	assert.deepEqual(requested, []);
	for (const fn of deferred) fn();
	assert.deepEqual(requested, ['11']);
});

test('後回しにしても、設定は押した時点の値で決める', () => {
	const requested = [];
	const deferred = [];
	let current = { recommendOnFollow: false };
	const onFollowed = followedHandler(() => current, (userId) => { requested.push(userId); }, (fn) => { deferred.push(fn); });
	onFollowed('11');
	current = { recommendOnFollow: true };
	for (const fn of deferred) fn();
	assert.deepEqual(requested, []);
	assert.equal(deferred.length, 0);
});
