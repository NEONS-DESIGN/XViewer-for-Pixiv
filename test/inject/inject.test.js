import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { NAV_EVENTS } from '../../src/common/page-events.js';
import { NAV_HOOK_FLAG } from '../../src/inject/markers.js';

/**
 * 注入スクリプトが触る page world の最小の代役を用意する。
 * inject.js は window と history をグローバルとして参照するので、
 * 読み込む前に globalThis へ置いておく。
 * 実ページでは window.history と history は同じオブジェクトなので、代役でも繋いでおく。
 * 別物にすると「フラグは window、パッチ先は history」の対応が崩れても気づけない。
 * @returns {{window: EventTarget, history: object, calls: string[], receivers: object[], originals: object}}
 *   代役と観測用の記録。receivers は元のメソッドが呼ばれたときの this
 */
function installPageWorld() {
	const calls = [];
	const receivers = [];
	const originals = {
		pushState(...args) {
			calls.push(`pushState:${args[2]}`);
			receivers.push(this);
			return 'push-result';
		},
		replaceState(...args) {
			calls.push(`replaceState:${args[2]}`);
			receivers.push(this);
			return 'replace-result';
		},
	};
	const win = new EventTarget();
	const hist = { ...originals };
	win.history = hist;
	globalThis.window = win;
	globalThis.history = hist;
	return { window: win, history: hist, calls, receivers, originals };
}

const page = installPageWorld();

/** 注入側から届いた遷移通知の回数。 */
let navigateCount = 0;
page.window.addEventListener(NAV_EVENTS.NAVIGATE, () => { navigateCount += 1; });

// 副作用 (hook の実行) が要るので、代役を置いたあとに読み込む
await import('../../src/inject/inject.js');

// 読み込んだ直後の状態。beforeEach が張り直す前に写しておく
const atLoad = {
	pushStateWrapped: globalThis.history.pushState !== page.originals.pushState,
	flagOnWindow: Boolean(page.window[NAV_HOOK_FLAG]),
	sameFromWindow: page.window.history.pushState === globalThis.history.pushState,
	flagOnHistory: page.window.history[NAV_HOOK_FLAG],
};

/**
 * 各テストを「元の history に包みが 1 枚だけ掛かっている」既知の状態から始める。
 * テスト同士が unhook / rehook の順序に依存すると、1 本だけ走らせたときに落ちる。
 */
beforeEach(() => {
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	page.window.history = page.history;
	globalThis.history = page.history;
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REHOOK));
	navigateCount = 0;
});

after(() => {
	// ファイルごとに別プロセスなので今は無害だが、--test-isolation=none にしても他へ漏らさない
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	delete globalThis.window;
	delete globalThis.history;
});

test('読み込んだ時点で history を包み、フラグを立てる', () => {
	assert.equal(atLoad.pushStateWrapped, true);
	assert.equal(atLoad.flagOnWindow, true);
	// フラグを置く先とパッチする先を取り違えていないこと。
	// サイト本体が呼ぶのは window.history なので、そちらから見て包まれている必要がある
	assert.equal(atLoad.sameFromWindow, true);
	assert.equal(atLoad.flagOnHistory, undefined);
});

test('pushState は元の戻り値を返しつつ遷移を通知する', () => {
	const result = globalThis.history.pushState({}, '', '/users/1');
	assert.equal(result, 'push-result');
	assert.equal(navigateCount, 1);
	assert.equal(page.calls.at(-1), 'pushState:/users/1');
});

test('replaceState も同じように透過に通知する', () => {
	assert.equal(globalThis.history.replaceState({}, '', '/artworks/1'), 'replace-result');
	assert.equal(navigateCount, 1);
	assert.equal(page.calls.at(-1), 'replaceState:/artworks/1');
});

test('包んだメソッドは this をそのまま元のメソッドへ渡す', () => {
	// サイト本体は history.pushState(...) と呼ぶ。this が history でなくなると本物の History は投げる
	globalThis.history.pushState({}, '', '/users/5');
	assert.equal(page.receivers.at(-1), globalThis.history);
	globalThis.history.replaceState({}, '', '/users/6');
	assert.equal(page.receivers.at(-1), globalThis.history);
});

test('通知に失敗しても pushState は元どおり動き、例外を外へ出さない', () => {
	// 通知はサイト本体の遷移の経路に割り込んでいるので、ここで投げてはいけない
	page.window.dispatchEvent = () => { throw new Error('dispatch failed'); };
	try {
		assert.equal(globalThis.history.pushState({}, '', '/users/9'), 'push-result');
		assert.equal(page.calls.at(-1), 'pushState:/users/9');
		assert.equal(globalThis.history.replaceState({}, '', '/users/10'), 'replace-result');
		assert.equal(page.calls.at(-1), 'replaceState:/users/10');
	} finally {
		// own property を消して EventTarget.prototype のものへ戻す
		delete page.window.dispatchEvent;
	}
});

test('おすすめの要求を受けても、本体の部品が無ければ何もせず履歴の包みも保つ', () => {
	assert.doesNotThrow(() => {
		page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.SHOW_RECOMMEND, { detail: '11' }));
	});
	globalThis.history.pushState({}, '', '/users/7');
	assert.equal(navigateCount, 1);
});

test('rehook を二重に受けても包みは 1 枚だけ', () => {
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REHOOK));
	globalThis.history.pushState({}, '', '/users/2');
	// 二重に包まれていれば通知が 2 回来る
	assert.equal(navigateCount, 1);
});

test('unhook で元のメソッドへ戻し、フラグも消す', () => {
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	assert.equal(globalThis.history.pushState, page.originals.pushState);
	assert.equal(globalThis.history.replaceState, page.originals.replaceState);
	assert.equal(page.window[NAV_HOOK_FLAG], undefined);

	globalThis.history.pushState({}, '', '/users/3');
	assert.equal(navigateCount, 0);
});

test('unhook のあと rehook で張り直せる', () => {
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	assert.equal(globalThis.history.pushState, page.originals.pushState, '外れていない');
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REHOOK));
	assert.notEqual(globalThis.history.pushState, page.originals.pushState);
	globalThis.history.pushState({}, '', '/users/4');
	assert.equal(navigateCount, 1);
});

test('プロトタイプのメソッドを包んでいたら、unhook は own property を残さない', () => {
	// 実ページの history.pushState は History.prototype のもの。代入で戻すと
	// own property として残り、Object.hasOwn(history, 'pushState') が真のままになる
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	const proto = { pushState() { return 'proto-push'; }, replaceState() { return 'proto-replace'; } };
	const hist = Object.create(proto);
	page.window.history = hist;
	globalThis.history = hist;
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REHOOK));
	assert.equal(Object.hasOwn(hist, 'pushState'), true, '包めていない');
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	assert.equal(Object.hasOwn(hist, 'pushState'), false, 'own property として残っている');
	assert.equal(Object.hasOwn(hist, 'replaceState'), false, 'own property として残っている');
	assert.equal(hist.pushState(), 'proto-push');
	assert.equal(page.window[NAV_HOOK_FLAG], undefined);
});

test('後から別のスクリプトが包んでいたら、unhook はその包みを消さずに通知だけ止める', () => {
	const ours = globalThis.history.pushState;
	const theirs = function theirs(...args) { return ours.apply(this, args); };
	globalThis.history.pushState = theirs;
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	assert.equal(globalThis.history.pushState, theirs, '他のスクリプトの包みを消している');
	// 包んでいない replaceState は元へ戻る
	assert.equal(globalThis.history.replaceState, page.originals.replaceState);
	assert.equal(globalThis.history.pushState({}, '', '/users/7'), 'push-result');
	assert.equal(page.calls.at(-1), 'pushState:/users/7');
	assert.equal(navigateCount, 0, '外した後も通知している');
	// 次のテストのために、元の history の状態へ戻す
	globalThis.history.pushState = page.originals.pushState;
});

test('URL の差し替えの依頼は、今の state を保ったまま元の replaceState で書く', () => {
	// isolated world からは history.state を正しく読めないので、page world で読んで書き戻す。
	// 包みを通さないのは、自分の書き込みを pixiv の遷移として知らせないため
	const written = [];
	const saved = page.originals.replaceState;
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	page.history.replaceState = function replaceState(...args) {
		written.push(args);
		return 'replace-result';
	};
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REHOOK));
	page.history.state = { __N: true, as: '/users/1/illustrations?p=2' };
	try {
		page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REPLACE_URL, { detail: '/users/1/illustrations?p=3' }));
		assert.deepEqual(written, [[{ __N: true, as: '/users/1/illustrations?p=2' }, '', '/users/1/illustrations?p=3']]);
		assert.equal(navigateCount, 0);
	} finally {
		delete page.history.state;
		// 後のテストが元のメソッドとの一致を見るので、差し替えたものを戻しておく
		page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
		page.history.replaceState = saved;
	}
});

test('URL の差し替えの依頼は、包みを外した後も書ける', () => {
	const written = [];
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	page.history.replaceState = function replaceState(...args) { written.push(args[2]); };
	try {
		page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REPLACE_URL, { detail: '/users/1?p=4' }));
		assert.deepEqual(written, ['/users/1?p=4']);
	} finally {
		page.history.replaceState = page.originals.replaceState;
	}
});

test('URL の差し替えの依頼は、文字列でなければ何もしない', () => {
	const before = page.calls.length;
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REPLACE_URL, { detail: { url: '/users/1' } }));
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REPLACE_URL));
	assert.equal(page.calls.length, before);
});

test('URL の差し替えに失敗しても例外を外へ出さない', () => {
	page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.UNHOOK));
	page.history.replaceState = () => { throw new Error('SecurityError'); };
	try {
		assert.doesNotThrow(() => page.window.dispatchEvent(new CustomEvent(NAV_EVENTS.REPLACE_URL, { detail: 'https://example.com/' })));
	} finally {
		page.history.replaceState = page.originals.replaceState;
	}
});
