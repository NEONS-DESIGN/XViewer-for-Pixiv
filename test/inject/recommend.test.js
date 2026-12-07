import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showRecommend } from '../../src/inject/recommend.js';

/**
 * pixiv 本体の「おすすめユーザー」の thunk を持つモジュールの代役。
 * 本物と同じく、関数の本文に action 名の文字列が入っている。
 * @returns {object} 本物と同じ形の exports
 */
function recommendExports() {
	return {
		reducer: function reducer(state, action) {
			switch (action.type) {
				case 'pixiv/recommendUsers/OPEN_RECOMMEND': return state;
				case 'pixiv/recommendUsers/CLOSE_RECOMMEND': return state;
				case 'pixiv/recommendUsers/REPLACE_USER': return state;
				default: return state;
			}
		},
		open: function open(userId) { return { kind: 'open', userId, type: 'pixiv/recommendUsers/OPEN_RECOMMEND' }; },
		close: function close() { return { kind: 'close', type: 'pixiv/recommendUsers/CLOSE_RECOMMEND' }; },
		replace: function replace(userId) { return { kind: 'replace', userId, type: 'pixiv/recommendUsers/REPLACE_USER' }; },
		count: 3,
	};
}

/**
 * 注入スクリプトが見る page world の代役を組む。
 * @param {object} [options] 欠けさせる部品と状態
 * @param {boolean} [options.noChunks] webpack のチャンク配列を置かない
 * @param {boolean} [options.noModule] おすすめのモジュールを置かない
 * @param {boolean} [options.noStore] store を fiber に置かない
 * @param {string|null} [options.analizedUserId] 欄を開いている種のユーザー (null なら閉じている)
 * @param {(action: object) => unknown} [options.dispatch] store.dispatch の差し替え
 * @returns {{win: object, dispatched: object[], pushes: () => number}} 代役と観測用の記録
 */
function fakePage(options = {}) {
	const dispatched = [];
	let pushCount = 0;
	const exportsById = { 101: { other: () => 'unrelated' }, 202: recommendExports() };
	const factories = {
		101: function factory() { return 'pixiv/other/THING'; },
		202: function factory() { return 'pixiv/recommendUsers/CLOSE_RECOMMEND'; },
	};
	if (options.noModule) delete factories[202];
	const req = (id) => exportsById[id];
	req.m = factories;
	const store = {
		getState: () => ({ recommendUsers: { analizedUserId: options.analizedUserId ?? null } }),
		dispatch: options.dispatch ?? ((action) => { dispatched.push(action); return Promise.resolve(); }),
	};
	const providerFiber = { memoizedProps: options.noStore ? {} : { store, children: null }, child: null, sibling: null };
	const rootFiber = { memoizedProps: null, child: { memoizedProps: { className: 'x' }, child: providerFiber, sibling: null }, sibling: null };
	const root = { '__reactContainer$abc': rootFiber };
	const win = {
		document: { getElementById: (id) => (id === '__next' ? root : null) },
	};
	if (!options.noChunks) {
		win.webpackChunk_N_E = {
			push(entry) {
				pushCount += 1;
				entry[2](req);
				return 0;
			},
		};
	}
	return { win, dispatched, pushes: () => pushCount };
}

test('欄が閉じていれば、開く thunk を種のユーザー ID で dispatch する', () => {
	const page = fakePage();
	assert.equal(showRecommend(page.win, '123'), true);
	assert.deepEqual(page.dispatched.map((action) => [action.kind, action.userId]), [['open', '123']]);
});

test('欄が開いていれば、差し替えの thunk を使う', () => {
	const page = fakePage({ analizedUserId: '9' });
	assert.equal(showRecommend(page.win, '123'), true);
	assert.deepEqual(page.dispatched.map((action) => [action.kind, action.userId]), [['replace', '123']]);
});

test('チャンク配列が無ければ false で、投げない', () => {
	const page = fakePage({ noChunks: true });
	assert.equal(showRecommend(page.win, '123'), false);
});

test('おすすめのモジュールが見つからなければ false', () => {
	const page = fakePage({ noModule: true });
	assert.equal(showRecommend(page.win, '123'), false);
	assert.deepEqual(page.dispatched, []);
});

test('store が見つからなければ false', () => {
	const page = fakePage({ noStore: true });
	assert.equal(showRecommend(page.win, '123'), false);
	assert.deepEqual(page.dispatched, []);
});

test('数字でない ID は何もしない', () => {
	const page = fakePage();
	for (const userId of ['abc', '', 123, undefined, null, '12a']) {
		assert.equal(showRecommend(page.win, userId), false, String(userId));
	}
	assert.deepEqual(page.dispatched, []);
	assert.equal(page.pushes(), 0);
});

test('dispatch の Promise が拒否されても unhandled rejection にしない', async () => {
	const rejections = [];
	const onRejection = (reason) => { rejections.push(reason); };
	process.on('unhandledRejection', onRejection);
	try {
		const page = fakePage({ dispatch: () => Promise.reject(new Error('api failed')) });
		assert.equal(showRecommend(page.win, '123'), true);
		await new Promise((resolve) => { setTimeout(resolve, 10); });
		assert.deepEqual(rejections, []);
	} finally {
		process.off('unhandledRejection', onRejection);
	}
});

test('2 回目は見つけた部品を使い、チャンク配列へ push しない', () => {
	const page = fakePage();
	showRecommend(page.win, '1');
	showRecommend(page.win, '2');
	assert.equal(page.pushes(), 1);
	assert.equal(page.dispatched.length, 2);
});

test('dispatch が投げたら覚えた部品を捨て、次は探し直す', () => {
	let fail = true;
	const page = fakePage({
		dispatch: () => {
			if (fail) throw new Error('store gone');
			return undefined;
		},
	});
	assert.equal(showRecommend(page.win, '1'), false);
	fail = false;
	assert.equal(showRecommend(page.win, '2'), true);
	assert.equal(page.pushes(), 2);
});

test('部品が欠けていた結果は覚えず、後で揃えば見つける', () => {
	const page = fakePage();
	const chunks = page.win.webpackChunk_N_E;
	delete page.win.webpackChunk_N_E;
	assert.equal(showRecommend(page.win, '1'), false);
	page.win.webpackChunk_N_E = chunks;
	assert.equal(showRecommend(page.win, '1'), true);
});
