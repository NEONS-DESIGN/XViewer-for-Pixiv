import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workIdFromLink, collectWorkIds, attachGridListener, collectGroupIds, startPageFromLink, findGridList, idsFromLinks, thumbnailUrlOf } from '../../src/content/grid.js';
import { CARD_SELECTOR, CARD_LINK_SELECTOR } from '../../src/common/constants.js';
import { el, makeCard, makeGrid } from '../helpers/card.js';

/**
 * querySelectorAll だけを持つ最小の要素の代わり。
 * @param {string[]} hrefs リンクの href
 * @returns {object} root の代わり
 */
function fakeRoot(hrefs) {
	return {
		querySelectorAll() {
			return hrefs.map((href) => ({ getAttribute: () => href }));
		},
	};
}

const ORIGIN = 'https://www.pixiv.net';

/** Node.DOCUMENT_NODE。document の代わりに付ける */
const DOCUMENT_NODE = 9;

/**
 * プロフィールのホームの代わり。ピックアップ欄 (section の中の ul > li) の後に作品グリッドが並ぶ。
 * @param {{pickup?: string[], grid?: string[], header?: string[]}} [options] 各所に置く作品 ID
 * @returns {{doc: object, ul: object|null}} document の代わりとグリッドの ul
 */
function fakeHome(options = {}) {
	const { pickup = [], grid = [], header = [] } = options;
	const doc = el('#document');
	doc.nodeType = DOCUMENT_NODE;
	const nav = doc.appendChild(el('nav'));
	for (const id of header) nav.appendChild(el('a', { href: `/artworks/${id}` }));
	if (pickup.length > 0) {
		const section = doc.appendChild(el('section'));
		section.appendChild(makeGrid(pickup.map((id) => makeCard({ id }))).wrap);
	}
	let ul = null;
	if (grid.length > 0) {
		const made = makeGrid(grid.map((id) => makeCard({ id })));
		doc.appendChild(made.wrap);
		ul = made.ul;
	}
	return { doc, ul };
}

test('findGridList は作品カード (li) の親の ul を返す', () => {
	const { doc, ul } = fakeHome({ grid: ['3', '2', '1'] });
	assert.equal(findGridList(doc), ul);
});

test('findGridList はピックアップ欄 (section) の ul を掴まない', () => {
	// ホームではピックアップ欄がグリッドより先に並ぶ。先頭のカードを掴むとピックアップの ul になる
	const { doc, ul } = fakeHome({ pickup: ['9', '8', '7'], grid: ['3', '2', '1'] });
	assert.equal(findGridList(doc), ul);
});

test('findGridList はカードに入っていない作品リンクを起点にしない', () => {
	const { doc, ul } = fakeHome({ header: ['99'], grid: ['3'] });
	assert.equal(findGridList(doc), ul);
});

test('findGridList はグリッドが無ければ null', () => {
	const { doc } = fakeHome({ header: ['99'] });
	assert.equal(findGridList(doc), null);
	assert.equal(findGridList(fakeHome({ pickup: ['1'] }).doc), null);
});

test('findGridList は querySelector が投げても null', (t) => {
	// 失敗は警告に留める。テストの出力を汚さないよう差し替える (テストの終わりに自動で戻る)
	const warn = t.mock.method(console, 'warn', () => {});
	const doc = { querySelector() { throw new Error('壊れた DOM'); } };
	assert.equal(findGridList(doc), null);
	assert.equal(warn.mock.callCount(), 1);
});

test('findGridList は全リンクを集めず、最初に当たった 1 本で決める', () => {
	// 継ぎ足しで数千枚になっても、呼ぶたびに全リンクの NodeList を作らない
	const { doc, ul } = fakeHome({ pickup: ['9'], header: ['99'], grid: ['3', '2', '1'] });
	doc.querySelectorAll = () => { throw new Error('全リンクを集めている'); };
	assert.equal(findGridList(doc), ul);
});

test('findGridList は英語表示のピックアップ欄も飛ばす', () => {
	// :not() は接頭辞ごとのセレクタへ 1 本ずつ付ける。結合した後ろへ付けると先頭の 1 本が裸で残る
	const doc = el('#document');
	doc.nodeType = DOCUMENT_NODE;
	doc.appendChild(el('section')).appendChild(makeGrid([makeCard({ id: '9', localePrefix: '/en' })]).wrap);
	const { wrap, ul } = makeGrid([makeCard({ id: '1', localePrefix: '/en' })]);
	doc.appendChild(wrap);
	assert.equal(findGridList(doc), ul);
});

test('collectWorkIds は document を渡されたら作品グリッドの ul だけを集める', () => {
	// ピックアップ欄やヘッダの作品リンクを並びに混ぜない。混ぜるとグリッドの作品から
	// 下キーを押したときにピックアップの次の作品へ飛ぶ
	const { doc } = fakeHome({ header: ['99'], pickup: ['9', '3'], grid: ['3', '2', '1'] });
	assert.deepEqual(collectWorkIds(doc, ORIGIN), ['3', '2', '1']);
});

test('collectWorkIds はグリッドが無ければ document 全体から集める', () => {
	const { doc } = fakeHome({ header: ['99'] });
	assert.deepEqual(collectWorkIds(doc, ORIGIN), ['99']);
});

test('作品リンクから ID を取り出す', () => {
	assert.equal(workIdFromLink('/artworks/149425016', ORIGIN), '149425016');
	assert.equal(workIdFromLink('https://www.pixiv.net/artworks/149425016', ORIGIN), '149425016');
});

test('パスだけの作品リンクはクエリとハッシュを除いて読む', () => {
	// ホームのフィードは画像ごとに #n を付ける
	assert.equal(workIdFromLink('/artworks/149425016#2', ORIGIN), '149425016');
	assert.equal(workIdFromLink('/artworks/149425016?foo=1', ORIGIN), '149425016');
	assert.equal(workIdFromLink('/en/artworks/149425016#1', ORIGIN), '149425016');
});

test('タグ絞り込みリンクは作品リンクとして扱わない', () => {
	assert.equal(workIdFromLink('/users/54734418/artworks/オリジナル', ORIGIN), null);
});

test('壊れた href でも例外を投げない', () => {
	assert.equal(workIdFromLink('', ORIGIN), null);
	assert.equal(workIdFromLink(null, ORIGIN), null);
});

test('collectWorkIds は DOM 順で ID を集める', () => {
	const root = fakeRoot(['/artworks/3', '/artworks/2', '/artworks/1']);
	assert.deepEqual(collectWorkIds(root, ORIGIN), ['3', '2', '1']);
});

test('collectWorkIds は同じ作品の 2 本目のリンクを捨てる', () => {
	// 1 作品につき画像用とタイトル用の 2 本のリンクがある
	const root = fakeRoot(['/artworks/3', '/artworks/3', '/artworks/2', '/artworks/2']);
	assert.deepEqual(collectWorkIds(root, ORIGIN), ['3', '2']);
});

test('collectWorkIds はタグ絞り込みリンクを混ぜない', () => {
	const root = fakeRoot(['/users/1/artworks/tag', '/artworks/5']);
	assert.deepEqual(collectWorkIds(root, ORIGIN), ['5']);
});

/**
 * document の代わり。リスナーの登録と発火を記録する。
 * @returns {object} doc の代わり
 */
function fakeDoc() {
	const listeners = [];
	return {
		location: { origin: ORIGIN },
		addEventListener(type, fn, capture) { listeners.push({ type, fn, capture }); },
		removeEventListener(type, fn, capture) {
			const index = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
			if (index >= 0) listeners.splice(index, 1);
		},
		listenerCount() { return listeners.length; },
		// 型ごとに発火する。pointerdown / pointercancel / dragstart も同じ document に張るため
		dispatch(type, event) {
			for (const listener of listeners.filter((l) => l.type === type)) listener.fn(event);
		},
	};
}

/**
 * クリックの代わり。href が null なら作品リンクの外を押したことにする。
 * @param {string|null} href closest が返すリンクの href
 * @param {object} [overrides] button や修飾キーの上書き。inCard: false でカードの外のリンクにする
 * @returns {object} event の代わり
 */
function fakeClick(href, overrides = {}) {
	const { inCard = true, labeled = false, ...rest } = overrides;
	const link = href === null ? null : {
		getAttribute: () => href,
		closest: (selector) => (selector === CARD_SELECTOR && inCard ? { tag: CARD_SELECTOR } : null),
		// 検索のカードは li ではないが、カードの計測用ラベルを持つ
		matches: (selector) => selector === CARD_LINK_SELECTOR && labeled,
	};
	const event = {
		button: 0,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		altKey: false,
		defaultPrevented: false,
		propagationStopped: false,
		target: { closest: () => link },
		preventDefault() { this.defaultPrevented = true; },
		stopPropagation() { this.propagationStopped = true; },
	};
	return Object.assign(event, rest);
}

test('attachGridListener はカードの外の作品リンクを横取りしない', () => {
	// ヘッダの通知などに出る作品リンクは pixiv 本体に任せる
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	const event = fakeClick('/artworks/1', { inCard: false });
	doc.dispatch('click', event);
	assert.deepEqual(opened, []);
	assert.equal(event.defaultPrevented, false);
});

test('attachGridListener は作品リンクのクリックを横取りする', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	const event = fakeClick('/artworks/149425016');
	doc.dispatch('click', event);
	assert.deepEqual(opened, ['149425016']);
	assert.equal(event.defaultPrevented, true);
	assert.equal(event.propagationStopped, true);
});

test('attachGridListener は修飾キー付きのクリックを横取りしない', () => {
	// 新しいタブで開く操作を邪魔しないため
	for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
		const doc = fakeDoc();
		const opened = [];
		attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
		const event = fakeClick('/artworks/1', { [key]: true });
		doc.dispatch('click', event);
		assert.deepEqual(opened, [], `${key} を押しながらのクリックを横取りしてしまった`);
		assert.equal(event.defaultPrevented, false);
	}
});

test('attachGridListener は中クリックを横取りしない', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	const event = fakeClick('/artworks/1', { button: 1 });
	doc.dispatch('click', event);
	assert.deepEqual(opened, []);
	assert.equal(event.defaultPrevented, false);
});

test('attachGridListener は作品リンク以外のクリックを無視する', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	const event = fakeClick(null);
	doc.dispatch('click', event);
	assert.deepEqual(opened, []);
	assert.equal(event.defaultPrevented, false);
});

test('attachGridListener はタグ絞り込みリンクを横取りしない', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	const event = fakeClick('/users/54734418/artworks/オリジナル');
	doc.dispatch('click', event);
	assert.deepEqual(opened, []);
	assert.equal(event.defaultPrevented, false);
});

test('attachGridListener は origin を渡さなければ doc.location から取る', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id));
	doc.dispatch('click', fakeClick('/artworks/42'));
	assert.deepEqual(opened, ['42']);
});

test('attachGridListener の dispose でリスナーが外れる', () => {
	const doc = fakeDoc();
	const opened = [];
	const handle = attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	assert.equal(doc.listenerCount(), 1);
	handle.dispose();
	assert.equal(doc.listenerCount(), 0);
	doc.dispatch('click', fakeClick('/artworks/1'));
	assert.deepEqual(opened, []);
});

test('英語表示 (/en 付き) の作品リンクからも ID を取り出す', () => {
	assert.equal(workIdFromLink('/en/artworks/149425016', ORIGIN), '149425016');
	assert.equal(workIdFromLink('https://www.pixiv.net/en/artworks/149425016', ORIGIN), '149425016');
	// タグ絞り込みリンクは接頭辞が付いても作品リンクではない
	assert.equal(workIdFromLink('/en/users/54734418/artworks/オリジナル', ORIGIN), null);
});

test('英語表示のグリッドからも作品 ID を集める', () => {
	// 接頭辞を知らないままだとセレクタが 1 本も当たらず、並びが空になる
	const cards = ['1', '2', '3'].map((id) => makeCard({ id, localePrefix: '/en' }));
	const { ul } = makeGrid(cards);
	assert.deepEqual(collectWorkIds(ul, ORIGIN), ['1', '2', '3']);
	assert.equal(findGridList(ul.parent), ul);
});

test('pointerdown は click と同じ条件のときだけ onPress を呼ぶ', () => {
	const doc = fakeDoc();
	const pressed = [];
	attachGridListener(doc, () => {}, { origin: ORIGIN, onPress: (id) => pressed.push(id) });
	doc.dispatch('pointerdown', fakeClick('/artworks/123'));
	doc.dispatch('pointerdown', fakeClick('/artworks/123', { button: 1 }));
	doc.dispatch('pointerdown', fakeClick('/artworks/123', { ctrlKey: true }));
	assert.deepEqual(pressed, ['123']);
});

test('pointerdown はタッチでは onPress を呼ばず、マウスとペンだけ拾う', () => {
	// 一覧を指でスクロールするたびに詳細を取りに行かないため
	const doc = fakeDoc();
	const pressed = [];
	attachGridListener(doc, () => {}, { origin: ORIGIN, onPress: (id) => pressed.push(id) });
	doc.dispatch('pointerdown', fakeClick('/artworks/1', { pointerType: 'touch' }));
	doc.dispatch('pointerdown', fakeClick('/artworks/2', { pointerType: 'mouse' }));
	doc.dispatch('pointerdown', fakeClick('/artworks/3', { pointerType: 'pen' }));
	assert.deepEqual(pressed, ['2', '3']);
});

test('pointerdown は preventDefault を呼ばない', () => {
	// 選択やドラッグを壊さないため
	const doc = fakeDoc();
	attachGridListener(doc, () => {}, { origin: ORIGIN, onPress: () => {} });
	const event = fakeClick('/artworks/1');
	doc.dispatch('pointerdown', event);
	assert.equal(event.defaultPrevented, false);
});

test('pointercancel と dragstart は onPressCancel を呼ぶ', () => {
	const doc = fakeDoc();
	let cancels = 0;
	attachGridListener(doc, () => {}, { origin: ORIGIN, onPress: () => {}, onPressCancel: () => { cancels += 1; } });
	doc.dispatch('pointercancel', {});
	doc.dispatch('dragstart', {});
	assert.equal(cancels, 2);
});

test('deps.onPress が無ければ pointerdown 系のリスナーは張らない', () => {
	const doc = fakeDoc();
	attachGridListener(doc, () => {}, { origin: ORIGIN });
	assert.equal(doc.listenerCount(), 1);
});

test('dispose で pointerdown 系のリスナーも外れる', () => {
	const doc = fakeDoc();
	const handle = attachGridListener(doc, () => {}, { origin: ORIGIN, onPress: () => {}, onPressCancel: () => {} });
	assert.equal(doc.listenerCount(), 4);
	handle.dispose();
	assert.equal(doc.listenerCount(), 0);
});

/* --- ホームと検索 (li ではないカード) ------------------------------- */

test('attachGridListener は li ではないカード (検索) の作品リンクも、ラベルがあれば横取りする', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id, info) => opened.push([id, info.startPage]), { origin: ORIGIN });
	const event = fakeClick('/artworks/150329976', { inCard: false, labeled: true });
	doc.dispatch('click', event);
	assert.deepEqual(opened, [['150329976', 0]]);
	assert.equal(event.defaultPrevented, true);
});

test('attachGridListener はラベルも li も無い作品リンク (タグの見出し画像など) を横取りしない', () => {
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id) => opened.push(id), { origin: ORIGIN });
	const event = fakeClick('/artworks/31241515', { inCard: false, labeled: false });
	doc.dispatch('click', event);
	assert.deepEqual(opened, []);
	assert.equal(event.defaultPrevented, false);
});

test('attachGridListener は押されたリンクと、#n が指すページ (0 始まり) を渡す', () => {
	// ホームのフィードは画像ごとに #1, #2 ... (1 始まり) を付ける
	const doc = fakeDoc();
	const opened = [];
	attachGridListener(doc, (id, info) => opened.push([id, info.startPage, Boolean(info.link)]), { origin: ORIGIN });
	doc.dispatch('click', fakeClick('/artworks/150251822#3', { inCard: false, labeled: true }));
	assert.deepEqual(opened, [['150251822', 2, true]]);
});

test('startPageFromLink は #n を 0 始まりにし、無い・読めない・1 のときは 0', () => {
	assert.equal(startPageFromLink('/artworks/1#2', ORIGIN), 1);
	assert.equal(startPageFromLink('/artworks/1#1', ORIGIN), 0);
	assert.equal(startPageFromLink('/artworks/1', ORIGIN), 0);
	assert.equal(startPageFromLink('/artworks/1#comments', ORIGIN), 0);
	assert.equal(startPageFromLink('/artworks/1#0', ORIGIN), 0);
	assert.equal(startPageFromLink(null, ORIGIN), 0);
});

/**
 * 祖先をたどれる入れ子の箱を作る。各箱は自分の中にある作品カードのリンクを返す。
 * @param {string[][]} levels 内側から外側へ、その箱の中にあるリンクの href
 * @returns {object} 一番内側のリンク
 */
function nestedLink(levels) {
	let parent = null;
	const boxes = [];
	for (let i = levels.length - 1; i >= 0; i -= 1) {
		const hrefs = levels[i];
		const box = {
			parentElement: parent,
			querySelectorAll: (selector) => (selector === CARD_LINK_SELECTOR ? hrefs.map((href) => ({ getAttribute: () => href })) : []),
		};
		boxes.unshift(box);
		parent = box;
	}
	return { getAttribute: () => levels[0][0], parentElement: boxes[0] };
}

test('collectGroupIds は 2 作品以上が入る最初の箱 (押したカードの欄) の作品を DOM 順に集める', () => {
	const link = nestedLink([
		// カードの中: 同じ作品のサムネとタイトル
		['/artworks/2', '/artworks/2'],
		// 欄 (横送りの ul など)
		['/artworks/1', '/artworks/1', '/artworks/2', '/artworks/2', '/artworks/3'],
		// ページ全体 (別の欄の作品も入る)
		['/artworks/1', '/artworks/2', '/artworks/3', '/artworks/9'],
	]);
	assert.deepEqual(collectGroupIds(link, ORIGIN), ['1', '2', '3']);
});

test('collectGroupIds はフィードの #n 付きリンクも同じ作品として数える', () => {
	const link = nestedLink([
		['/artworks/5#1', '/artworks/5#2', '/artworks/5'],
		['/artworks/5#1', '/artworks/5#2', '/artworks/5', '/artworks/6#1', '/artworks/6'],
	]);
	assert.deepEqual(collectGroupIds(link, ORIGIN), ['5', '6']);
});

test('collectGroupIds は他の作品が見つからなければ押した作品だけを返す', () => {
	const link = nestedLink([['/artworks/7'], ['/artworks/7']]);
	assert.deepEqual(collectGroupIds(link, ORIGIN), ['7']);
});

test('idsFromLinks は作品 ID を DOM 順に重複なく集め、作品リンクでないものは飛ばす', () => {
	const links = ['/artworks/3', '/artworks/3#2', '/users/1/artworks/タグ', '/en/artworks/2', 'https://www.pixiv.net/artworks/1?x=1', null]
		.map((href) => ({ getAttribute: () => href }));
	assert.deepEqual(idsFromLinks(links, ORIGIN), ['3', '2', '1']);
	assert.deepEqual(idsFromLinks([], ORIGIN), []);
});

test('押し始めとカードから、サムネイルの URL を渡す', () => {
	const doc = fakeDoc();
	const pressed = [];
	attachGridListener(doc, () => {}, { origin: ORIGIN, onPress: (...args) => pressed.push(args) });
	const card = makeCard({ id: '123' });
	const [thumb, title] = card.querySelectorAll('a');
	const src = card.querySelector('img').getAttribute('src');
	assert.ok(src);
	for (const link of [thumb, title]) {
		assert.equal(thumbnailUrlOf(link), src);
		doc.dispatch('pointerdown', { ...fakeClick('/artworks/123'), target: link });
	}
	assert.deepEqual(pressed.map(([id, opened]) => [id, opened.startPage, opened.thumbnailUrl]), [['123', 0, src], ['123', 0, src]]);
});

test('画像がまだ読み込まれていないカードでは、サムネイルの URL は null', () => {
	const [thumb] = makeCard({ id: '123', loaded: false }).querySelectorAll('a');
	assert.equal(thumbnailUrlOf(thumb), null);
});
