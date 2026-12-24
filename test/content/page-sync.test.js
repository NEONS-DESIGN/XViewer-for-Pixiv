import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPageSync } from '../../src/content/page-sync.js';

/**
 * 継ぎ足したカードの代役。
 * @returns {{attrs: Record<string, string>, fills: string[], setAttribute: Function, removeAttribute: Function, querySelector: Function}}
 */
function fakeCard() {
	const attrs = {};
	const fills = [];
	const path = { style: { setProperty: (name, value) => { fills.push(value); } } };
	return {
		attrs,
		fills,
		setAttribute: (name, value) => { attrs[name] = value; },
		removeAttribute: (name) => { delete attrs[name]; },
		querySelector: () => ({ querySelectorAll: () => [path] }),
	};
}

/**
 * @param {Record<string, object[]>} [cards] セレクタごとに返すカード
 * @returns {{doc: object, sent: object[]}} ドキュメントの代役と、送られた知らせ
 */
function fakeDoc(cards = {}) {
	const sent = [];
	return {
		sent,
		doc: {
			defaultView: { dispatchEvent: (event) => { sent.push([event.type, JSON.parse(event.detail)]); } },
			querySelectorAll: (selector) => cards[selector] ?? [],
		},
	};
}

test('フォローの状態を注入スクリプトへ知らせる', () => {
	const { doc, sent } = fakeDoc();
	createPageSync(doc).follow('11', true);
	assert.deepEqual(sent, [['xviewer:sync-page', { kind: 'follow', id: '11', following: true }]]);
});

test('ブックマークは注入スクリプトへ知らせ、継ぎ足したカードのハートも塗る', () => {
	const card = fakeCard();
	const { doc, sent } = fakeDoc({ '[data-xv-card="5"]': [card] });
	const sync = createPageSync(doc);
	sync.bookmark('5', '777', true);
	assert.deepEqual(card.attrs, { 'data-xv-bookmark-id': '777' });
	sync.bookmark('5', null, false);
	assert.deepEqual(card.attrs, {});
	assert.deepEqual(card.fills, ['#ff4060', '']);
	assert.deepEqual(sent.map(([, message]) => message), [
		{ kind: 'bookmark', id: '5', bookmarkId: '777', isPrivate: true },
		{ kind: 'bookmark', id: '5', bookmarkId: null, isPrivate: false },
	]);
});

test('window の無いドキュメントでも落ちない', () => {
	assert.doesNotThrow(() => createPageSync({ defaultView: null, querySelectorAll: () => [] }).follow('11', true));
});
