import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncPage } from '../../src/inject/page-sync.js';

/**
 * React の根と store を持つページの代役を組む。
 * @param {(action: object) => void} [dispatch] store.dispatch の差し替え
 * @returns {{win: object, dispatched: object[], root: object}} 代役と、投げられた action の記録
 */
function fakePage(dispatch) {
	const dispatched = [];
	const store = { getState: () => ({}), dispatch: dispatch ?? ((action) => { dispatched.push(action); }) };
	const provider = { memoizedProps: { store }, child: null, sibling: null };
	const root = { '__reactContainer$abc': { memoizedProps: null, child: provider, sibling: null } };
	return { win: { document: { getElementById: (id) => (id === '__next' ? root : null) } }, dispatched, root };
}

/**
 * @param {object} win ページの代役
 * @param {object} message 知らせの中身
 * @returns {boolean} syncPage の戻り値
 */
const send = (win, message) => syncPage(win, JSON.stringify(message));

test('フォローと解除を、本体と同じ action にして投げる', () => {
	const { win, dispatched } = fakePage();
	assert.equal(send(win, { kind: 'follow', id: '11', following: true }), true);
	assert.equal(send(win, { kind: 'follow', id: '11', following: false }), true);
	assert.deepEqual(dispatched, [
		{ type: 'pixiv/spa/userdata/FOLLOW', payload: '11' },
		{ type: 'pixiv/spa/userdata/UNFOLLOW', payload: '11' },
	]);
});

test('ブックマークの追加と削除を、本体と同じ action にして投げる', () => {
	const { win, dispatched } = fakePage();
	send(win, { kind: 'bookmark', id: '5', bookmarkId: '777', isPrivate: true });
	send(win, { kind: 'bookmark', id: '5', bookmarkId: null, isPrivate: false });
	assert.deepEqual(dispatched, [
		{ type: 'pixiv/spa/work/BOOKMARK', payload: { type: 'illust', id: '5', bookmarkData: { id: '777', private: true, type: 'illust' } } },
		{ type: 'pixiv/spa/work/UNBOOKMARK', payload: { type: 'illust', id: '5' } },
	]);
});

test('形の合わない知らせは投げずに false を返す', () => {
	const { win, dispatched } = fakePage();
	for (const detail of [undefined, null, 1, {}, '', '{', 'null', '[]', '{"kind":"follow","id":"abc"}', '{"kind":"other","id":"1"}', '{"kind":"bookmark","id":"1"}', '{"kind":"bookmark","id":"1","bookmarkId":"x"}']) {
		assert.equal(syncPage(win, detail), false, String(detail));
	}
	assert.deepEqual(dispatched, []);
});

test('store が無い・dispatch が投げても例外を外へ出さない', () => {
	const message = { kind: 'follow', id: '11', following: true };
	assert.equal(send({ document: { getElementById: () => null } }, message), false);
	assert.equal(send(fakePage(() => { throw new Error('broken'); }).win, message), false);
});

test('store が無かったことは覚えず、後で描かれたら見つける', () => {
	const { win, dispatched, root } = fakePage();
	const key = '__reactContainer$abc';
	const fiber = root[key];
	delete root[key];
	const message = { kind: 'follow', id: '11', following: true };
	assert.equal(send(win, message), false);
	root[key] = fiber;
	assert.equal(send(win, message), true);
	assert.equal(dispatched.length, 1);
});
