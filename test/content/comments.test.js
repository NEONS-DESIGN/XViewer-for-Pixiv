import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeComment, renderCommentText, renderStamp, createComments, parseCommentDate, commentLabel } from '../../src/content/viewer/comments.js';
import { commentsFloorHeight, isHeadingStuck, createCommentsLayout } from '../../src/content/viewer/comments-layout.js';
import { createConfirmRegistry, CONFIRM_GUARD_MS } from '../../src/content/viewer/comments-delete.js';
import { fakeElement, fakeDoc, find, findAll, iconName, flush } from '../helpers/dom.js';
import { clearSessionCache } from '../../src/content/session.js';
import { PixivError, PIXIV_ERROR_KINDS } from '../../src/pixiv/errors.js';
import { FRESH_FETCH_INIT } from '../../src/pixiv/client.js';
import { stampIds } from '../../src/pixiv/stamps.js';
import { buildNextData } from '../helpers/pixiv.js';
import { createStrings } from '../../src/i18n/index.js';

/** テストで使う文言のカタログ。日本語の文言は元の MESSAGES / LABELS と同じ値。 */
const STRINGS = createStrings('ja');

test('コメントを共通の形にする', () => {
	const raw = {
		userId: '90000001',
		userName: 'みなと',
		img: 'https://s.pximg.net/common/images/no_profile.png',
		id: '233674946',
		comment: '配色がすごく好みです',
		stampId: null,
		commentDate: '2026-09-10 09:20',
		hasReplies: false,
	};
	assert.deepEqual(normalizeComment(raw, STRINGS), {
		id: '233674946',
		userId: '90000001',
		userName: 'みなと',
		avatarUrl: 'https://s.pximg.net/common/images/no_profile.png',
		text: '配色がすごく好みです',
		date: new Date('2026-09-10T09:20:00+09:00'),
		isStamp: false,
		stampId: null,
		hasReplies: false,
		isDeleted: false,
		editable: false,
	});
});

test('スタンプのコメントは stampId を持ち回る', () => {
	// スタンプのときは comment が空で stampId に文字列が入る
	const comment = normalizeComment({ id: '1', userId: '2', userName: 'x', img: '', comment: '', stampId: '304', commentDate: '', hasReplies: false }, STRINGS);
	assert.equal(comment.isStamp, true);
	assert.equal(comment.stampId, '304');
	assert.equal(comment.text, '');
});

test('返信があるコメントに印を付ける', () => {
	const comment = normalizeComment({ id: '1', userId: '2', userName: 'x', img: '', comment: 'a', stampId: null, commentDate: '', hasReplies: true }, STRINGS);
	assert.equal(comment.hasReplies, true);
});

test('削除されたユーザーでも落ちない', () => {
	const comment = normalizeComment({ id: '1', isDeletedUser: true, comment: 'a', commentDate: '' }, STRINGS);
	assert.equal(comment.userName, '退会したユーザー');
	// 飛び先が無いことを後段 (リンクにするかの判断) へ伝える
	assert.equal(comment.isDeleted, true);
});

test('絵文字を含まない本文は文字のまま並べる', () => {
	const nodes = renderCommentText(fakeDoc(), 'かわいい');
	assert.equal(nodes.length, 1);
	assert.equal(nodes[0].tag, '#text');
	assert.equal(nodes[0].textContent, 'かわいい');
});

test('本文の絵文字を画像にする', () => {
	const nodes = renderCommentText(fakeDoc(), 'すき(heaven)');
	assert.equal(nodes.length, 2);
	assert.equal(nodes[0].textContent, 'すき');
	assert.equal(nodes[1].tag, 'img');
	assert.equal(nodes[1].className, 'comment-emoji');
	assert.equal(nodes[1].attributes.src, 'https://s.pximg.net/common/images/emoji/104.png');
	// 読み上げでも何の絵文字か分かるようにする
	assert.equal(nodes[1].attributes.alt, '(heaven)');
});

test('絵文字の画像が読めなければ元の文字に戻す', () => {
	const nodes = renderCommentText(fakeDoc(), '(heaven)');
	const image = nodes[0];
	image.listeners.error[0]();
	assert.equal(image.replacedWith.length, 1);
	assert.equal(image.replacedWith[0].textContent, '(heaven)');
});

test('スタンプを画像にする', () => {
	const stamp = renderStamp(fakeDoc(), '304', STRINGS);
	assert.equal(stamp.tag, 'img');
	assert.equal(stamp.className, 'comment-stamp');
	assert.equal(stamp.attributes.src, 'https://s.pximg.net/common/images/stamp/generated-stamps/304_s.jpg');
	assert.equal(stamp.attributes.alt, 'スタンプ');
});

test('スタンプの画像が読めなければ文字で伝える', () => {
	const stamp = renderStamp(fakeDoc(), '304', STRINGS);
	stamp.listeners.error[0]();
	assert.equal(stamp.replacedWith[0].textContent, '[スタンプ]');
});

test('スタンプの ID が使えなければ画像を出さない', () => {
	// URL を組み立てられない値でも、コメントが 1 件消えたように見せない
	const stamp = renderStamp(fakeDoc(), '../evil', STRINGS);
	assert.equal(stamp.tag, 'span');
	assert.equal(stamp.textContent, '[スタンプ]');
});


/** ルートコメント 1 件の生データ。 */
const ROOT = Object.freeze({
	userId: '90000001',
	userName: 'みなと',
	img: 'https://s.pximg.net/common/images/no_profile.png',
	id: '233573595',
	comment: 'かわいい',
	stampId: null,
	commentDate: '2026-09-10 09:20',
	hasReplies: true,
});

/** 返信 1 件の生データ。 */
const REPLY = Object.freeze({
	userId: '1',
	userName: '作者',
	img: 'https://s.pximg.net/common/images/no_profile.png',
	id: '233573600',
	comment: 'ありがとう(heaven)',
	stampId: null,
	commentDate: '2026-09-10 10:00',
	commentRootId: '233573595',
	hasReplies: false,
});

/** コメント区画へ渡す作品詳細の代わり。 */
const DETAIL = Object.freeze({ id: '149425016', commentOff: false, commentCount: 1 });

/** コメント区画へ渡す作品詳細の代わり。(投稿に作者 ID が要る) */
const POST_DETAIL = Object.freeze({ id: '149425016', userId: '54734418', commentOff: false, commentCount: 1 });

/** 自分のセッション。投稿できる状態 */
const SELF = Object.freeze({
	id: '99',
	name: '自分',
	profileImg: 'https://i.pximg.net/user-profile/img/1_50.jpg',
	xRestrict: 1,
	hideAiWorks: false,
});

/**
 * ログイン済みの document の代わりを作る。
 * readSession() は解析結果を覚えるので、前のテストの値が残らないよう毎回捨てる。
 * @returns {object} doc の代わり
 */
function loggedInDoc() {
	clearSessionCache();
	return fakeDoc({ nextData: buildNextData({ token: 'csrf-token', self: SELF }) });
}

/**
 * コメント区画を組み立てる。
 * @param {(url: string) => Promise<object>} fetchJson 取得の差し替え
 * @returns {{container: object, comments: object}} 描画先とコメント区画
 */
function build(fetchJson) {
	const container = fakeElement('div');
	const comments = createComments({ doc: loggedInDoc(), container, fetchJson, strings: STRINGS });
	return { container, comments };
}

/**
 * 投稿できる状態のコメント区画を組み立てる。
 * 時計は既定で、読むたびに削除の聞き返しを確かめるのに足りるだけ進む。(ゆっくり押す人)
 * @param {object} [options] fetchJson と actions と now の差し替え
 * @returns {{doc: object, container: object, comments: object, posted: Array, tokens: string[]}} 描画先・コメント区画・投稿の記録・渡された CSRF トークンの記録
 */
function buildPostable(options = {}) {
	const doc = loggedInDoc();
	const container = fakeElement('div');
	const posted = [];
	const tokens = [];
	let clock = 0;
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: options.fetchJson ?? (async () => ({ comments: [ROOT], hasNext: false })),
		actions: options.actions ?? {
			postComment: async (...args) => {
				posted.push(['comment', ...args.slice(0, 4)]);
				tokens.push(args[4]);
				return { id: '900', userId: '99', userName: '自分', text: args[2], stampId: null };
			},
			postStamp: async (...args) => {
				posted.push(['stamp', ...args.slice(0, 4)]);
				tokens.push(args[4]);
				return { id: '901', userId: '99', userName: '自分', text: '', stampId: args[2] };
			},
		},
		onPosted: options.onPosted,
		onDeleted: options.onDeleted,
		now: options.now ?? (() => { clock += CONFIRM_GUARD_MS; return clock; }),
	});
	return { doc, container, comments, posted, tokens };
}

/**
 * コメント 1 件にぶら下がっている返信の入力欄を探す。
 * 偽の DOM は子孫セレクタを解さないので、本文側の入れ物から引き直す。
 * @param {object} item コメント 1 件 (.comment-item)
 * @returns {object|null} 入力欄 (.comment-form)。開いていなければ null
 */
function replyForm(item) {
	return find(find(item, '.comment-body'), '.comment-form');
}

/**
 * 入力欄に本文を書いて送信ボタンを押す。
 * @param {object} form 入力欄 (.comment-form)
 * @param {string} text 書く本文
 * @returns {Promise<void>}
 */
async function submitText(form, text) {
	const input = find(form, '.comment-form-input');
	input.value = text;
	await input.dispatch('input', {});
	await find(form, '.comment-form-submit').click();
	await flush();
}

/**
 * setAttribute の呼び出し順と src への代入を記録する img を作る document の代わり。
 * `img` 以外の要素はそのまま fakeDoc() の挙動に任せる。
 * @returns {{doc: object, ordersOf: (img: object) => string[]}} doc の代わりと、img ごとの順序を引く関数
 */
function orderTrackingDoc() {
	const doc = loggedInDoc();
	const createElement = doc.createElement;
	const orders = new Map();
	doc.createElement = (tag) => {
		const element = createElement(tag);
		if (tag !== 'img') return element;
		const order = [];
		orders.set(element, order);
		const setAttribute = element.setAttribute;
		element.setAttribute = (name, value) => {
			order.push(name);
			setAttribute(name, value);
		};
		let src = '';
		Object.defineProperty(element, 'src', {
			get() { return src; },
			set(value) { order.push('src'); src = value; },
		});
		return element;
	};
	return { doc, ordersOf: (img) => orders.get(img) ?? [] };
}

test('コメントのアバター・絵文字・スタンプは loading=lazy と decoding=async を src より先に持つ', async () => {
	const { doc, ordersOf } = orderTrackingDoc();
	const textComment = { ...ROOT, id: '1', comment: 'すき(heaven)', stampId: null };
	const stampComment = { ...ROOT, id: '2', comment: '', stampId: '304' };
	const container = fakeElement('div');
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: async () => ({ comments: [textComment, stampComment], hasNext: false }),
	});
	await comments.load(DETAIL);

	const avatar = find(container, '.comment-avatar');
	assert.deepEqual(ordersOf(avatar), ['loading', 'decoding', 'alt', 'src']);

	const emoji = find(container, '.comment-emoji');
	assert.deepEqual(ordersOf(emoji), ['loading', 'decoding', 'src', 'alt']);

	const stamp = find(container, '.comment-stamp');
	assert.deepEqual(ordersOf(stamp), ['loading', 'decoding', 'src', 'alt']);
});

test('「もっと見る」はスクロールする領域の中、一覧の後ろに置く', async () => {
	// 一番下まで読んだときだけ見えるようにする。外に置くと常に見えて不自然になる
	const { container, comments } = build(async () => ({ comments: [ROOT], hasNext: true }));
	await comments.load(DETAIL);
	assert.deepEqual(container.children.map((child) => child.className), ['comments-header', 'comment-scroll']);
	const scroll = container.children[1];
	assert.deepEqual(scroll.children.map((child) => child.className), ['comment-list', 'more']);
	assert.equal(scroll.children[1].hidden, false);
});

test('続きが無ければ「もっと見る」は出さない', async () => {
	const { container, comments } = build(async () => ({ comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);
	assert.equal(find(container, '.more').hidden, true);
});

test('投稿者のアイコンと名前をユーザーページへのリンクにする', async () => {
	const { container, comments } = build(async () => ({ comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);

	const avatarLink = find(container, '.comment-avatar-link');
	assert.equal(avatarLink.tag, 'a');
	assert.equal(avatarLink.href, '/users/90000001');
	// 同じ飛び先のリンクが 1 件に 2 つ並ぶので、アイコン側は読み上げと Tab から外す
	assert.equal(avatarLink.getAttribute('aria-hidden'), 'true');
	assert.equal(avatarLink.getAttribute('tabindex'), '-1');
	assert.equal(find(avatarLink, '.comment-avatar').tag, 'img');

	const name = find(container, '.comment-name');
	assert.equal(name.tag, 'a');
	assert.equal(name.href, '/users/90000001');
	assert.equal(name.textContent, 'みなと');
	// 同じタブで開く。サイドバーの作者行 (.author) と揃える
	assert.equal(name.getAttribute('target'), null);
});

test('退会したユーザーはリンクにしない', async () => {
	// 飛んでも何も無いページへ送らない
	const { container, comments } = build(async () => ({
		comments: [{ ...ROOT, isDeletedUser: true }],
		hasNext: false,
	}));
	await comments.load(DETAIL);
	assert.equal(find(container, '.comment-avatar-link'), null);
	assert.equal(find(container, '.comment-avatar').tag, 'img');
	const name = find(container, '.comment-name');
	assert.equal(name.tag, 'span');
	assert.equal(name.textContent, '退会したユーザー');
});

test('ユーザー ID が取れなければリンクにしない', async () => {
	const { container, comments } = build(async () => ({
		comments: [{ ...ROOT, userId: undefined }],
		hasNext: false,
	}));
	await comments.load(DETAIL);
	assert.equal(find(container, '.comment-avatar-link'), null);
	assert.equal(find(container, '.comment-name').tag, 'span');
});

test('数字でないユーザー ID はリンクにしない', async () => {
	// パスに埋めると /users/1/../../logout.php のように同じオリジンの別のページを指しうる
	const { container, comments } = build(async () => ({
		comments: [{ ...ROOT, userId: '1/../../logout.php' }],
		hasNext: false,
	}));
	await comments.load(DETAIL);
	assert.equal(find(container, '.comment-avatar-link'), null);
	assert.equal(find(container, '.comment-name').tag, 'span');
	assert.equal(find(container, '.comment-name').textContent, 'みなと');
});

test('返信の投稿者もユーザーページへのリンクになる', async () => {
	const { container, comments } = build(async (url) => {
		if (url.includes('replies')) return { comments: [REPLY], hasNext: false };
		return { comments: [ROOT], hasNext: false };
	});
	await comments.load(DETAIL);
	find(container, '.comment-replies').click();
	await flush();
	const reply = find(container, '.comment-reply-list');
	assert.equal(find(reply, '.comment-name').href, '/users/1');
	assert.equal(find(reply, '.comment-avatar-link').href, '/users/1');
});

test('返信が無いコメントでは返信の開閉ボタンを隠す', async () => {
	// 枠は全件に作る。返信を投稿したその場で出せるようにするため (作り直すと位置がずれる)
	const { container, comments } = build(async () => ({
		comments: [ROOT, { ...ROOT, id: '2', hasReplies: false }],
		hasNext: false,
	}));
	await comments.load(DETAIL);
	const buttons = findAll(container, '.comment-replies');
	assert.equal(buttons.length, 2);
	assert.equal(buttons[0].tag, 'button');
	assert.equal(buttons[0].children[1].textContent, '返信を表示');
	assert.equal(buttons[0].getAttribute('aria-expanded'), 'false');
	assert.equal(buttons[0].hidden, false);
	assert.equal(buttons[1].hidden, true);
});

test('返信を表示すると replies API を引いてぶら下げる', async () => {
	const asked = [];
	const { container, comments } = build(async (url) => {
		asked.push(url);
		if (url.includes('replies')) return { comments: [REPLY], hasNext: false };
		return { comments: [ROOT], hasNext: false };
	});
	await comments.load(DETAIL);
	find(container, '.comment-replies').click();
	await flush();
	assert.equal(asked[1], '/ajax/illusts/comments/replies?comment_id=233573595&page=1&lang=ja');
	const list = find(container, '.comment-reply-list');
	assert.equal(list.children.length, 1);
	// 返信の本文もルートと同じ描き方 (絵文字は画像) にする
	assert.equal(find(list, '.comment-emoji').attributes.src, 'https://s.pximg.net/common/images/emoji/104.png');
	const toggle = find(container, '.comment-replies');
	assert.equal(toggle.children[1].textContent, '返信を隠す');
	assert.equal(toggle.getAttribute('aria-expanded'), 'true');
});

test('もう一度押すと返信を畳む', async () => {
	const { container, comments } = build(async (url) => (url.includes('replies')
		? { comments: [REPLY], hasNext: false }
		: { comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	toggle.click();
	await flush();
	toggle.click();
	assert.equal(find(container, '.comment-reply-list'), null);
	assert.equal(toggle.children[1].textContent, '返信を表示');
	assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('返信に続きがあれば「返信をもっと見る」を出して次のページを足す', async () => {
	const asked = [];
	const { container, comments } = build(async (url) => {
		asked.push(url);
		if (!url.includes('replies')) return { comments: [ROOT], hasNext: false };
		return url.includes('page=1')
			? { comments: [REPLY], hasNext: true }
			: { comments: [{ ...REPLY, id: '233573601' }], hasNext: false };
	});
	await comments.load(DETAIL);
	find(container, '.comment-replies').click();
	await flush();
	const more = find(container, '.reply-more');
	assert.equal(more.textContent, '返信をもっと見る');
	more.click();
	await flush();
	assert.equal(asked[2], '/ajax/illusts/comments/replies?comment_id=233573595&page=2&lang=ja');
	assert.equal(find(container, '.comment-reply-list').children.length, 2);
	assert.equal(find(container, '.reply-more'), null);
});

test('返信を読み込めなくてもコメントは読めるままにする', async () => {
	const { container, comments } = build(async (url) => {
		if (url.includes('replies')) throw new Error('落ちた');
		return { comments: [ROOT], hasNext: false };
	});
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	toggle.click();
	await flush();
	assert.equal(find(container, '.reply-error').textContent, '返信を読み込めませんでした');
	// 押し直せる状態に戻す
	assert.equal(toggle.disabled, false);
	assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('返信の開閉ボタンは開いているかが分かるアイコンを持つ', async () => {
	// 文言だけだと押した結果が分かりにくい。向きで開閉を示す
	const { container, comments } = build(async (url) => (url.includes('replies')
		? { comments: [REPLY], hasNext: false }
		: { comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	const mark = toggle.children[0];
	assert.equal(iconName(mark.children[0]), 'expandMore');
	toggle.click();
	await flush();
	assert.equal(iconName(mark.children[0]), 'expandLess');
});

test('コメントの下段は返信ボタンが左、返信を表示がその隣、日時が右', async () => {
	// 返信を書く導線が左端、返信を読む導線がその隣、日時が右端
	const { container, comments } = build(async () => ({ comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);
	const body = find(container, '.comment-body');
	assert.deepEqual(body.children.map((child) => child.className), ['comment-name', 'comment-text', 'comment-meta']);
	const meta = find(container, '.comment-meta');
	assert.deepEqual(meta.children.map((child) => child.className), ['comment-reply-toggle', 'comment-replies-slot', 'comment-date']);
	assert.equal(meta.children[0].textContent, '返信');
	assert.equal(meta.children[0].type, 'button');
	assert.equal(meta.children[1].children[0].className, 'comment-replies');
});

test('返信が無いコメントでも日時は同じ下段に置く', async () => {
	// 返信ボタンの有無で日時の位置が動くと、一覧が揃わない
	const { container, comments } = build(async () => ({
		comments: [{ ...ROOT, hasReplies: false }],
		hasNext: false,
	}));
	await comments.load(DETAIL);
	const meta = find(container, '.comment-meta');
	assert.deepEqual(meta.children.map((child) => child.className), ['comment-reply-toggle', 'comment-replies-slot', 'comment-date']);
	// 枠は作るが中のボタンは隠す。場所を空けたままにして日時を動かさない
	assert.equal(meta.children[1].children[0].hidden, true);
});

test('読み込みに失敗したら再試行できるようにボタンを残す', async () => {
	// 一時的な失敗で以降のコメントが読めなくならないため。失敗の表示は積み上げない
	let fail = true;
	const { container, comments } = build(async () => {
		if (fail) throw new Error('落ちた');
		return { comments: [ROOT], hasNext: false };
	});
	await comments.load(DETAIL);
	const more = find(container, '.more');
	assert.equal(more.hidden, false);
	assert.equal(more.disabled, false);
	assert.equal(more.textContent, '再試行');
	assert.equal(container.children.filter((child) => child.className === 'status').length, 1);

	// もう一度失敗しても表示は 1 つのまま
	await more.dispatch('click');
	await flush();
	assert.equal(container.children.filter((child) => child.className === 'status').length, 1);

	fail = false;
	await more.dispatch('click');
	await flush();
	assert.equal(container.children.filter((child) => child.className === 'status').length, 0);
	assert.equal(find(container, '.comment-list').children.length, 1);
	assert.equal(more.hidden, true);
	assert.equal(more.textContent, 'もっと見る');
});

test('コメント区画の下限は「見出しなど + 3 件目の下端」', () => {
	// 3 件目まで表示できる高さ。中身はそれより長いので、ここで止めて残りはスクロールさせる
	assert.equal(commentsFloorHeight({ outside: 59, contentHeight: 772, nthBottom: 264 }), 323);
});

test('コメント区画の下限は中身の高さを超えない (余白を作らない)', () => {
	// 1 件しか無いので 3 件目が無い。中身の高さがそのまま下限になる
	assert.equal(commentsFloorHeight({ outside: 59, contentHeight: 88, nthBottom: null }), 147);
	// 3 件あっても中身のほうが短いときは中身に合わせる
	assert.equal(commentsFloorHeight({ outside: 59, contentHeight: 200, nthBottom: 264 }), 259);
});

test('一覧が無いとき (0 件・コメント不可・失敗) の下限は文言の高さだけ', () => {
	assert.equal(commentsFloorHeight({ outside: 109, contentHeight: 0, nthBottom: null }), 109);
});

test('見張っている要素の中の変化では、ResizeObserver があればその場で測らない', () => {
	// DOM を変えた直後に測ると同期のレイアウトが 1 回余計に走る。測り直しは通知に任せる
	const container = fakeElement('div');
	let measured = 0;
	container.getBoundingClientRect = () => { measured += 1; return { top: 0, height: 0, bottom: 0 }; };
	const parts = () => ({ scroll: null, list: null, header: null, toTopButton: null });

	const watched = createCommentsLayout({ doc: { defaultView: { ResizeObserver: class {} } }, container, scrollTarget: null, parts });
	watched.applyFloorUnlessWatched();
	assert.equal(measured, 0);

	// 見張れない環境では通知が来ないので、その場で測る
	const unwatched = createCommentsLayout({ doc: {}, container, scrollTarget: null, parts });
	unwatched.applyFloorUnlessWatched();
	assert.equal(container.style.minHeight, '0px');
});

/**
 * 位置を測れる document の代わりを作る。
 * 本物と同じく、親に入るまでは全て 0 を返す。
 * @param {() => number} headingTop 親に入った後の上端 (見出しと入力欄の入れ物を測る)
 * @returns {object} doc の代わり
 */
function measurableDoc(headingTop) {
	const doc = loggedInDoc();
	const create = doc.createElement;
	doc.createElement = (tag) => {
		const element = create(tag);
		element.getBoundingClientRect = () => (element.parent
			? { top: headingTop(), height: 44, bottom: headingTop() + 44 }
			: { top: 0, height: 0, bottom: 0 });
		return element;
	};
	return doc;
}

test('見出しの「上部へ」は下の線と同じ合図 (貼り付き) で出る', async () => {
	// 見出しの位置はサイドバーの送り量で決まる。上端に届いた時点が貼り付き
	let scrolled = 0;
	const container = fakeElement('div');
	const scrollTarget = fakeElement('div');
	scrollTarget.scrollTop = 0;
	scrollTarget.getBoundingClientRect = () => ({ top: 0, height: 861, bottom: 861 });
	const comments = createComments({
		doc: measurableDoc(() => 431 - scrolled),
		container,
		strings: STRINGS,
		scrollTarget,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load(DETAIL);

	const toTop = find(container, '.to-top');
	// 印が付くのは見出しと入力欄をまとめた入れ物のほう
	const header = find(container, '.comments-header');
	const stuck = () => header.className.includes('is-stuck');

	// まだ投稿文が見えている。線もボタンも出さない
	assert.equal(stuck(), false);
	assert.equal(toTop.hidden, true);

	// 少し送っただけでは届かない
	scrolled = 200;
	scrollTarget.scrollTop = 200;
	await scrollTarget.dispatch('scroll');
	assert.equal(stuck(), false);
	assert.equal(toTop.hidden, true);

	// 上端に届いたら両方出す
	scrolled = 431;
	scrollTarget.scrollTop = 431;
	await scrollTarget.dispatch('scroll');
	assert.equal(stuck(), true);
	assert.equal(toTop.hidden, false);

	// 押すと先頭へ戻る
	await toTop.click();
	assert.equal(scrollTarget.scrollTop, 0);
});

test('scrollTarget が無ければ「上部へ」は作らない', async () => {
	const { container, comments } = build(async () => ({ comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);
	assert.equal(find(container, '.to-top'), null);
});

test('dispose すると scrollTarget の購読を解く', async () => {
	const container = fakeElement('div');
	const scrollTarget = fakeElement('div');
	scrollTarget.scrollTop = 0;
	const comments = createComments({
		doc: loggedInDoc(),
		container,
		strings: STRINGS,
		scrollTarget,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load(DETAIL);
	assert.equal(scrollTarget.listeners.scroll.length, 1);
	comments.dispose();
	assert.equal(scrollTarget.listeners.scroll.length, 0);
});

test('見出しは上端に届いたら貼り付いたと見なす', () => {
	// スクロール領域の上端より下にいる間は貼り付いていない
	assert.equal(isHeadingStuck(431, 0), false);
	// 上端に並んだら貼り付き。端数で 1px 足らずずれても点滅させない
	assert.equal(isHeadingStuck(0, 0), true);
	assert.equal(isHeadingStuck(0.6, 0), true);
	// 区画ごと通り過ぎて上へ出た後も貼り付き扱い (画面外なので線は見えない)
	assert.equal(isHeadingStuck(-120, 0), true);
	// スクロール領域が画面の上端に無いときも基準は領域側
	assert.equal(isHeadingStuck(60, 60), true);
	assert.equal(isHeadingStuck(90, 60), false);
});

test('開いた直後の見出しを貼り付き扱いにしない', async () => {
	const doc = measurableDoc(() => 200);
	const container = fakeElement('div');
	const scrollTarget = fakeElement('div');
	scrollTarget.scrollTop = 0;
	scrollTarget.getBoundingClientRect = () => ({ top: 0, height: 861, bottom: 861 });

	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		scrollTarget,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load(DETAIL);

	// 入れ物を作った時点で測ると位置が全て 0 になり、上端に並んでいることになってしまう。
	// container へ入れてから測ること
	assert.equal(find(container, '.comments-header').className.includes('is-stuck'), false);
});

test('畳まれたサイドバーの見出しは貼り付き扱いにせず、引き出されたら判定し直す', () => {
	// 描画されていない要素の矩形は全て 0 で、上端に並んでいるように見える
	let visible = false;
	let top = 266;
	let notify = null;
	/**
	 * 描画されている間だけ位置を持つ要素を作る。
	 * @param {() => number} readTop 描画されているときの上端
	 * @returns {object} 要素の代わり
	 */
	const measured = (readTop) => {
		const element = fakeElement('div');
		element.getClientRects = () => (visible ? [{}] : []);
		element.getBoundingClientRect = () => ({ top: visible ? readTop() : 0, height: 0, bottom: 0 });
		return element;
	};
	const header = measured(() => top);
	const toTopButton = fakeElement('button');
	toTopButton.hidden = true;
	const layout = createCommentsLayout({
		doc: {
			defaultView: {
				ResizeObserver: class {
					constructor(callback) { notify = callback; }

					observe() {}
				},
			},
		},
		container: measured(() => 0),
		scrollTarget: measured(() => 0),
		parts: () => ({ scroll: null, list: null, header, toTopButton }),
	});
	layout.watchSize(header);
	layout.syncScrollState();
	assert.equal(header.classList.contains('is-stuck'), false);
	assert.equal(toTopButton.hidden, true);

	visible = true;
	notify();
	assert.equal(header.classList.contains('is-stuck'), false);

	// 大きさの通知だけでも貼り付きを見直す
	top = 0;
	notify();
	assert.equal(header.classList.contains('is-stuck'), true);
	assert.equal(toTopButton.hidden, false);
});

test('返信の失敗表示は 1 つだけで、読み直せたら消す', async () => {
	let fail = true;
	const { container, comments } = build(async (url) => {
		if (!url.includes('replies')) return { comments: [ROOT], hasNext: false };
		if (fail) throw new Error('落ちた');
		return { comments: [REPLY], hasNext: false };
	});
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	await toggle.click();
	await flush();
	await toggle.click();
	await flush();
	// 2 回失敗しても積み上げない
	assert.equal(findAll(container, '.reply-error').length, 1);
	fail = false;
	await toggle.click();
	await flush();
	assert.equal(findAll(container, '.reply-error').length, 0);
	assert.equal(find(container, '.comment-reply-list').children.length, 1);
});

test('返信を畳んだら失敗の表示も消す', async () => {
	let fail = true;
	const { container, comments } = build(async (url) => {
		if (!url.includes('replies')) return { comments: [ROOT], hasNext: false };
		if (fail) throw new Error('落ちた');
		return { comments: [REPLY], hasNext: true };
	});
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	await toggle.click();
	await flush();
	assert.equal(findAll(container, '.reply-error').length, 1);
	// 開き直して読めたあと畳む
	fail = false;
	await toggle.click();
	await flush();
	assert.equal(findAll(container, '.reply-error').length, 0);
	await toggle.click();
	await flush();
	assert.equal(find(container, '.comment-replies-area'), null);
	assert.equal(findAll(container, '.reply-error').length, 0);
});

test('2 ページ目以降の返信に失敗しても、見えている返信は残して再試行にする', async () => {
	// 1 ページ目が見えているのに「返信を表示」へ戻すと、開いていないのに返信が出ている状態になる
	let failNext = true;
	const { container, comments } = build(async (url) => {
		if (!url.includes('replies')) return { comments: [ROOT], hasNext: false };
		if (url.includes('page=1')) return { comments: [REPLY], hasNext: true };
		if (failNext) throw new Error('落ちた');
		return { comments: [{ ...REPLY, id: '233573601' }], hasNext: false };
	});
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	await toggle.click();
	await flush();
	const more = find(container, '.reply-more');
	await more.click();
	await flush();
	assert.equal(find(container, '.comment-reply-list').children.length, 1);
	assert.equal(toggle.getAttribute('aria-expanded'), 'true');
	assert.equal(toggle.children[1].textContent, '返信を隠す');
	assert.equal(more.textContent, '再試行');
	assert.equal(more.disabled, false);
	assert.equal(find(container, '.reply-error').textContent, '返信を読み込めませんでした');
	// 押し直せば同じページから読み直し、文言を戻す
	failNext = false;
	await more.click();
	await flush();
	assert.equal(find(container, '.comment-reply-list').children.length, 2);
	assert.equal(find(container, '.reply-error'), null);
	assert.equal(find(container, '.reply-more'), null);
});

test('キーボードで押した返信ボタンへ読み込み後にフォーカスを戻す', async () => {
	// disabled にした瞬間にフォーカスが body へ落ち、Tab の起点を失う
	const doc = loggedInDoc();
	const container = fakeElement('div');
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: async (url) => (url.includes('replies')
			? { comments: [REPLY], hasNext: true }
			: { comments: [ROOT], hasNext: false }),
	});
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	toggle.focus();
	await toggle.click();
	await flush();
	assert.equal(toggle.focused, true);

	const more = find(container, '.reply-more');
	more.focus();
	await more.click();
	await flush();
	assert.equal(more.focused, true);
});

test('フォーカスが無いボタンには読み込み後もフォーカスを移さない', async () => {
	// マウスで押した人の画面を勝手にスクロールさせない
	const doc = loggedInDoc();
	const container = fakeElement('div');
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: async (url) => (url.includes('replies')
			? { comments: [REPLY], hasNext: false }
			: { comments: [ROOT], hasNext: true }),
	});
	await comments.load(DETAIL);
	const toggle = find(container, '.comment-replies');
	await toggle.click();
	await flush();
	assert.equal(toggle.focused, false);
	const more = find(container, '.more');
	await more.click();
	await flush();
	assert.equal(more.focused, false);
});

test('「もっと見る」をキーボードで押したら読み込み後にフォーカスを戻す', async () => {
	const doc = loggedInDoc();
	const container = fakeElement('div');
	let page = 0;
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: async () => {
			page += 1;
			return { comments: [{ ...ROOT, id: String(page), hasReplies: false }], hasNext: page < 3 };
		},
	});
	await comments.load(DETAIL);
	const more = find(container, '.more');
	more.focus();
	await more.click();
	await flush();
	assert.equal(more.focused, true);
});

test('読み込みを待つ間に別の場所へ移したフォーカスは奪い返さない', async () => {
	let gate = null;
	const { container, comments } = build(async (url) => {
		if (gate) await gate.promise;
		return url.includes('replies')
			? { comments: [REPLY], hasNext: true }
			: { comments: [ROOT], hasNext: true };
	});
	await comments.load(DETAIL);
	const input = find(container, '.comment-form-input');
	for (const selector of ['.comment-replies', '.reply-more', '.more']) {
		const button = findAll(container, selector).at(-1);
		gate = Promise.withResolvers();
		button.focus();
		void button.click();
		input.focus();
		gate.resolve();
		await flush();
		assert.equal(button.focused, false, selector);
		assert.equal(input.focused, true, selector);
	}
});

test('続きが無くなって消えた「返信をもっと見る」の代わりに移すのは、キーボードで押したときだけ', async () => {
	for (const byKeyboard of [true, false]) {
		const { container, comments } = build(async (url) => (url.includes('replies')
			? { comments: [{ ...REPLY, id: url }], hasNext: url.includes('page=1') }
			: { comments: [ROOT], hasNext: false }));
		await comments.load(DETAIL);
		const toggle = find(container, '.comment-replies');
		await toggle.click();
		await flush();
		const more = find(container, '.reply-more');
		if (byKeyboard) {
			more.focus({ focusVisible: true });
			await more.click();
		} else {
			await more.press();
		}
		await flush();
		assert.equal(find(container, '.reply-more'), null);
		assert.equal(toggle.focused, byKeyboard);
	}
});

test('load を呼び直すと前の作品の一覧へは追記しない', async () => {
	let release;
	const { container, comments } = build((url) => {
		if (url.includes('offset=0')) {
			return new Promise((resolve) => { release = resolve; });
		}
		return Promise.resolve({ comments: [ROOT], hasNext: false });
	});
	// 1 回目は応答を止めておく
	const first = comments.load(DETAIL);
	const firstList = find(container, '.comment-list');
	// 2 回目 (同じ作品を描き直す) は即座に応答する
	const releaseFirst = release;
	const second = comments.load(DETAIL);
	releaseFirst({ comments: [ROOT, { ...ROOT, id: '2' }], hasNext: false });
	release({ comments: [ROOT], hasNext: false });
	await Promise.all([first, second]);
	// 1 回目の応答 (2 件) は捨てられ、2 回目の 1 件だけが今の一覧にある
	const list = find(container, '.comment-list');
	assert.notEqual(list, firstList);
	assert.equal(list.children.length, 1);
});

test('文字が見えている「上部へ」に title を重ねない', async () => {
	const container = fakeElement('div');
	const scrollTarget = fakeElement('div');
	scrollTarget.scrollTop = 0;
	const comments = createComments({
		doc: loggedInDoc(),
		container,
		strings: STRINGS,
		scrollTarget,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load(DETAIL);
	const toTop = find(container, '.to-top');
	assert.equal(toTop.title, '');
	assert.equal(toTop.children[1].textContent, '上部へ');
});

test('見出しと入力欄を 1 つの header にまとめる', async () => {
	// 「サイドバーごと送る」設定で一緒に上端へ貼り付かせるため、同じ入れ物に入れる
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	assert.deepEqual(container.children.map((child) => child.className), ['comments-header', 'comment-scroll']);
	const header = container.children[0];
	assert.deepEqual(header.children.map((child) => child.className), ['comments-heading', 'comment-form']);
});

test('コメントを投稿すると作者 ID 付きで送られる', async () => {
	const { container, comments, posted } = buildPostable();
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	// illustId / authorUserId / text / parentId
	assert.deepEqual(posted[0], ['comment', '149425016', '54734418', 'いいですね', null]);
});

test('スタンプを選んで投稿するとスタンプとして送られる', async () => {
	const { container, comments, posted } = buildPostable();
	await comments.load(POST_DETAIL);
	const form = find(find(container, '.comments-header'), '.comment-form');
	await find(form, '.comment-form-pick').click();
	// 2 つ目のタブがスタンプ
	await findAll(form, '.comment-picker-tab')[1].click();
	await find(form, '.comment-picker-grid').children[0].click();
	await find(form, '.comment-form-submit').click();
	await flush();
	assert.deepEqual(posted[0], ['stamp', '149425016', '54734418', stampIds()[0], null]);
});

test('投稿できたコメントを一覧の先頭へ差し込む', async () => {
	// 取り直すと offset がずれ、読み進めた位置も飛ぶ
	let notified = 0;
	const { container, comments } = buildPostable({ onPosted: () => { notified += 1; } });
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');

	const list = find(container, '.comment-list');
	assert.equal(list.children.length, 2);
	const first = list.children[0];
	assert.equal(find(first, '.comment-name').textContent, '自分');
	assert.equal(find(first, '.comment-text').textContent, 'いいですね');
	// 投稿直後に返信は無いので、開閉ボタンは隠しておく (一覧と同じ規則)
	assert.equal(find(first, '.comment-replies').hidden, true);
	// 件数を +1 する側へ 1 回だけ伝える
	assert.equal(notified, 1);
});

test('投稿できたら入力欄を空に戻す', async () => {
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	assert.equal(find(container, '.comment-form-input').value, '');
});

test('投稿に失敗しても書きかけは消さない', async () => {
	let notified = 0;
	const { container, comments } = buildPostable({
		onPosted: () => { notified += 1; },
		actions: {
			postComment: async () => { throw new Error('落ちた'); },
			postStamp: async () => { throw new Error('落ちた'); },
		},
	});
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	assert.equal(find(container, '.comment-form-input').value, 'いいですね');
	assert.equal(find(container, '.comment-form-error').textContent, 'コメントを投稿できませんでした');
	// 一覧は元のまま。失敗で 1 件増やさない
	assert.equal(find(container, '.comment-list').children.length, 1);
	// 差し込んでいないので、件数を増やす側へも知らせない
	assert.equal(notified, 0);
});

test('投稿したスタンプは一覧へ画像として差し込まれる', async () => {
	// 送る値だけでなく、差し込んだ 1 件が画像として描かれることまで見る
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	const form = find(find(container, '.comments-header'), '.comment-form');
	await find(form, '.comment-form-pick').click();
	// 2 つ目のタブがスタンプ
	await findAll(form, '.comment-picker-tab')[1].click();
	await find(form, '.comment-picker-grid').children[0].click();
	await find(form, '.comment-form-submit').click();
	await flush();
	const first = find(container, '.comment-list').children[0];
	assert.equal(find(first, '.comment-stamp') !== null, true);
});

test('ログインが切れていたら再読み込みまで案内する', async () => {
	// 401 は別タブでログアウトした等。__NEXT_DATA__ は SPA 遷移で変わらないので読み直させる
	const { container, comments } = buildPostable({
		actions: {
			postComment: async () => { throw new PixivError(PIXIV_ERROR_KINDS.UNAUTHORIZED, 'unauthorized', 401); },
			postStamp: async () => { throw new Error('落ちた'); },
		},
	});
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	assert.equal(
		find(container, '.comment-form-error').textContent,
		'ログインが切れています。pixiv にログインし直し、このページを再読み込みしてください',
	);
});

/**
 * 投稿の応答を待たせたまま load() を呼び直し、応答を返す。
 * @param {object} nextDetail 呼び直すときの作品詳細
 * @returns {Promise<{container: object, notified: number}>} 描画先と onPosted が呼ばれた回数
 */
async function postThenReload(nextDetail) {
	let release;
	let notified = 0;
	const container = fakeElement('div');
	const comments = createComments({
		doc: loggedInDoc(),
		container,
		strings: STRINGS,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
		actions: {
			postComment: () => new Promise((resolve) => { release = resolve; }),
			postStamp: async () => ({}),
		},
		onPosted: () => { notified += 1; },
	});
	await comments.load(POST_DETAIL);
	const input = find(container, '.comment-form-input');
	input.value = 'いいですね';
	await input.dispatch('input', {});
	// 応答を待たせたまま描き直す
	void find(container, '.comment-form-submit').click();
	await comments.load(nextDetail);
	release({ id: '900', userId: '99', userName: '自分', text: 'いいですね', stampId: null });
	await flush();
	return { container, notified };
}

test('投稿を待っている間に別の作品へ移ったら画面へは足さない', async () => {
	// 投稿自体は通っているが、今見ている作品の一覧に別の作品のコメントを混ぜない
	const { container, notified } = await postThenReload({ ...POST_DETAIL, id: '149425017' });
	assert.equal(find(container, '.comment-list').children.length, 1);
	assert.equal(notified, 0);
});

test('投稿を待っている間に同じ作品を描き直したら画面へは足さない', async () => {
	// 作品が同じだと workId では気付けない。一覧そのものも世代の印にする。(loadMore() と同じ)
	// 気付かないと組み直した一覧へ差し込まれ、件数も二重に増える
	const { container, notified } = await postThenReload(POST_DETAIL);
	assert.equal(find(container, '.comment-list').children.length, 1);
	assert.equal(notified, 0);
});

test('コメントを受け付けていない作品には入力欄を出さない', async () => {
	const { container, comments } = buildPostable();
	await comments.load({ ...POST_DETAIL, commentOff: true });
	assert.equal(find(container, '.comment-form'), null);
});

test('未ログインなら入力欄の代わりに案内を出す', async () => {
	clearSessionCache();
	const container = fakeElement('div');
	const comments = createComments({
		doc: fakeDoc({ nextData: buildNextData({ isLoggedIn: false, token: '' }) }),
		container,
		strings: STRINGS,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	assert.equal(find(container, '.comment-form'), null);
	assert.equal(find(find(container, '.comments-header'), '.status').textContent, 'ログインするとコメントできます');
});

test('未ログインでもコメントを受け付けていない作品では案内を重ねない', async () => {
	// 「ログインすれば書ける」と「受け付けていない」が並ぶと、どちらが理由か読めなくなる
	clearSessionCache();
	const container = fakeElement('div');
	const comments = createComments({
		doc: fakeDoc({ nextData: buildNextData({ isLoggedIn: false, token: '' }) }),
		container,
		strings: STRINGS,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load({ ...POST_DETAIL, commentOff: true });
	assert.deepEqual(
		findAll(container, '.status').map((status) => status.textContent),
		['この作品はコメントを受け付けていません'],
	);
});

test('書きかけがあるうちは Escape をビュワーへ渡さない', async () => {
	// Escape で閉じると打った本文が消える
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	const input = find(container, '.comment-form-input');
	input.focus();
	assert.equal(comments.consumeKey({ key: 'Escape' }), false);

	input.value = '書きかけ';
	await input.dispatch('input', {});
	assert.equal(comments.consumeKey({ key: 'Escape' }), true);

	// ピッカーが開いていれば、先にそちらを閉じる
	await find(container, '.comment-form-pick').click();
	assert.equal(comments.consumeKey({ key: 'Escape' }), true);
	assert.equal(find(container, '.comment-picker'), null);
});

test('hasDraft は入力欄に書きかけがある間だけ true', async () => {
	const { container, comments } = buildPostable();
	assert.equal(comments.hasDraft(), false, '読み込む前');
	await comments.load(POST_DETAIL);
	const input = find(container, '.comment-form-input');
	assert.equal(comments.hasDraft(), false);
	input.value = '書きかけ';
	assert.equal(comments.hasDraft(), true);
	input.value = '   ';
	assert.equal(comments.hasDraft(), false, '空白だけは書きかけとみなさない');
	input.value = '書きかけ';
	comments.dispose();
	assert.equal(comments.hasDraft(), false, '片付けた後');
});

test('commentDate は実行環境のタイムゾーンに依らず JST の時刻として読む', () => {
	// API は時差を持たない 'YYYY-MM-DD HH:mm' で返す。
	assert.equal(parseCommentDate('2026-09-10 09:20').toISOString(), '2026-09-10T00:20:00.000Z');
	assert.equal(parseCommentDate('2026-01-01 08:59').toISOString(), '2025-12-31T23:59:00.000Z');
});

test('commentDate が読めなければ null にする', () => {
	for (const value of ['', undefined, null, 20260910, '2026/09/10 09:20', '2026-09-10', '2026-13-40 09:20']) {
		assert.equal(parseCommentDate(value), null, String(value));
	}
});

test('コメントの日時は表示言語の書式で出す', async () => {
	const load = async (strings) => {
		const container = fakeElement('div');
		const comments = createComments({ doc: loggedInDoc(), container, strings, fetchJson: async () => ({ comments: [ROOT], hasNext: false }) });
		await comments.load(DETAIL);
		return find(container, '.comment-date').textContent;
	};
	assert.equal(await load(createStrings('ja')), '2026-09-10 09:20');
	assert.equal(await load(createStrings('en')), 'Sep 10, 2026 09:20');
});

test('日時が読めないコメントは日時を空にする', async () => {
	const { container, comments } = build(async () => ({ comments: [{ ...ROOT, commentDate: 'unknown' }], hasNext: false }));
	await comments.load(DETAIL);
	assert.equal(find(container, '.comment-date').textContent, '');
});

test('投稿には CSRF トークンを渡す', async () => {
	// トークンが欠けると pixiv 側が 403 を返す。押された時点のセッションから読めているかを見る
	const { container, comments, tokens } = buildPostable();
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	assert.deepEqual(tokens, ['csrf-token']);
});

test('返信ボタンは押すたびに入力欄を出し入れする', async () => {
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	const toggle = find(item, '.comment-reply-toggle');
	assert.equal(toggle.getAttribute('aria-expanded'), 'false');

	await toggle.click();
	assert.equal(toggle.getAttribute('aria-expanded'), 'true');
	assert.deepEqual(find(item, '.comment-body').children.map((child) => child.className), [
		'comment-name', 'comment-text', 'comment-meta', 'comment-form',
	]);

	await toggle.click();
	assert.equal(toggle.getAttribute('aria-expanded'), 'false');
	// 畳んだら DOM ごと捨てる。開きっぱなしの入力欄を積み上げない
	assert.equal(replyForm(item), null);
});

test('返信の入力欄は返信一覧より前に出す', async () => {
	// pixiv 本体と同じ位置。返信の下に出すと、返信が多いほど遠くなる
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('replies')
			? { comments: [REPLY], hasNext: false }
			: { comments: [ROOT], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	await find(item, '.comment-replies').click();
	await flush();
	await find(item, '.comment-reply-toggle').click();
	assert.deepEqual(find(item, '.comment-body').children.map((child) => child.className), [
		'comment-name', 'comment-text', 'comment-meta', 'comment-form', 'comment-replies-area',
	]);
});

test('返信は parent_id 付きで送られる', async () => {
	const { container, comments, posted } = buildPostable();
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	await find(item, '.comment-reply-toggle').click();
	await submitText(replyForm(item), 'ありがとう');
	// illustId / authorUserId / text / parentId
	assert.deepEqual(posted[0], ['comment', '149425016', '54734418', 'ありがとう', ROOT.id]);
});

test('返信できたら開いている返信一覧の末尾へ足す', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('replies')
			? { comments: [REPLY], hasNext: false }
			: { comments: [ROOT], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	await find(item, '.comment-replies').click();
	await flush();
	await find(item, '.comment-reply-toggle').click();
	await submitText(replyForm(item), 'ありがとう');

	const replies = find(item, '.comment-reply-list');
	assert.equal(replies.children.length, 2);
	assert.equal(find(replies.children[1], '.comment-text').textContent, 'ありがとう');
	// 返信に返信は付けられない (pixiv 側も入れ子は 1 段まで)
	assert.equal(find(replies.children[1], '.comment-reply-toggle'), null);
});

test('返信の 1 ページ目を読んでいる最中に返信できたら、並べ終えたあとに足す', async () => {
	// 読んでいる 1 ページ目は投稿より前に頼んだもので、今の 1 件を含まない。
	// 捨てると、投稿は通っているのに畳んで開き直すまで画面に出ない
	let releaseReplies;
	const { container, comments } = buildPostable({
		fetchJson: async (url) => {
			if (!url.includes('replies')) return { comments: [ROOT], hasNext: false };
			await new Promise((resolve) => { releaseReplies = resolve; });
			return { comments: [REPLY], hasNext: false };
		},
	});
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	await find(item, '.comment-replies').click();
	await find(item, '.comment-reply-toggle').click();
	await submitText(replyForm(item), 'ありがとう');
	assert.equal(find(item, '.comment-reply-list'), null);

	releaseReplies();
	await flush();
	const replies = find(item, '.comment-reply-list');
	assert.equal(replies.children.length, 2);
	assert.equal(find(replies.children[1], '.comment-text').textContent, 'ありがとう');
});

test('読んでいる最中に返信した 1 件が応答に入っていれば二重にしない', async () => {
	let releaseReplies;
	const { container, comments } = buildPostable({
		fetchJson: async (url) => {
			if (!url.includes('replies')) return { comments: [ROOT], hasNext: false };
			await new Promise((resolve) => { releaseReplies = resolve; });
			// 投稿の応答と同じ ID (900) が 1 ページ目に入って返ってきた
			return { comments: [REPLY, { ...REPLY, id: '900', comment: 'ありがとう' }], hasNext: false };
		},
	});
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	await find(item, '.comment-replies').click();
	await find(item, '.comment-reply-toggle').click();
	await submitText(replyForm(item), 'ありがとう');
	releaseReplies();
	await flush();
	assert.equal(find(item, '.comment-reply-list').children.length, 2);
});

test('投稿が通った後の描画や件数の反映が投げても、投稿の失敗にはしない', async () => {
	// 失敗として本文を残すと、送り直した利用者の手で同じコメントが 2 件公開される
	const { container, comments } = buildPostable({
		onPosted: () => { throw new Error('受け手が落ちた'); },
	});
	await comments.load(POST_DETAIL);
	const form = find(find(container, '.comments-header'), '.comment-form');
	await submitText(form, 'こんにちは');
	assert.equal(find(form, '.comment-form-input').value, '');
	assert.equal(find(form, '.comment-form-error'), null);
	// 描画は件数の反映とは別に済んでいる
	assert.equal(find(find(container, '.comment-list').children[0], '.comment-text').textContent, 'こんにちは');
});

test('返信が無かったコメントも返信できたら「返信を表示」を出す', async () => {
	// 畳んだままなら足さずにボタンだけ出す。開けば取り直されるので二重にならない
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, hasReplies: false }], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	assert.equal(find(item, '.comment-replies').hidden, true);

	await find(item, '.comment-reply-toggle').click();
	await submitText(replyForm(item), 'ありがとう');
	assert.equal(find(item, '.comment-replies').hidden, false);
	assert.equal(find(item, '.comment-reply-list'), null);
});

test('返信コメントには返信ボタンを付けない', async () => {
	// pixiv 側も入れ子は 1 段まで
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('replies')
			? { comments: [REPLY], hasNext: false }
			: { comments: [ROOT], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	await find(container, '.comment-replies').click();
	await flush();
	const reply = find(find(container, '.comment-reply-list'), '.comment-item');
	assert.equal(find(reply, '.comment-reply-toggle'), null);
});

test('未ログインでは返信ボタンを出さない', async () => {
	clearSessionCache();
	const container = fakeElement('div');
	const comments = createComments({
		doc: fakeDoc({ nextData: buildNextData({ isLoggedIn: false, token: '' }) }),
		container,
		strings: STRINGS,
		fetchJson: async () => ({ comments: [ROOT], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	assert.equal(find(container, '.comment-reply-toggle'), null);
	// 返信を読む導線は未ログインでも残す
	assert.equal(find(container, '.comment-replies').hidden, false);
});

test('返信欄を閉じたら書きかけごと捨てて Escape を渡す', async () => {
	// 閉じた入力欄が残っていると、見えない書きかけが Escape を食い止め続ける
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	const toggle = find(item, '.comment-reply-toggle');
	await toggle.click();
	const input = find(replyForm(item), '.comment-form-input');
	input.focus();
	input.value = '書きかけ';
	await input.dispatch('input', {});
	assert.equal(comments.consumeKey({ key: 'Escape' }), true);

	await toggle.click();
	assert.equal(comments.consumeKey({ key: 'Escape' }), false);
	// disabled と同じ理由。消えた入力欄にフォーカスを残さず、押したボタンへ戻す
	assert.equal(toggle.focused, true);
});

test('返信の送信中は返信欄を畳ませず、失敗したら欄に出す', async () => {
	// 畳むと、失敗の表示も本文も画面から消える
	const gate = Promise.withResolvers();
	const { container, comments } = buildPostable({ actions: { postComment: () => gate.promise } });
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	const toggle = find(item, '.comment-reply-toggle');
	await toggle.click();
	const form = replyForm(item);
	const input = find(form, '.comment-form-input');
	input.value = '返事';
	await input.dispatch('input', {});
	void find(form, '.comment-form-submit').click();
	assert.equal(toggle.getAttribute('aria-disabled'), 'true');
	await toggle.click();
	assert.equal(replyForm(item), form);

	gate.reject(new Error('500'));
	await flush();
	assert.ok(find(form, '.comment-form-error'));
	assert.equal(input.value, '返事');
	// 終わったら畳めるように戻す
	assert.equal(toggle.hasAttribute('aria-disabled'), false);
	await toggle.click();
	assert.equal(replyForm(item), null);
});

test('投稿できたコメントにも返信の導線を付ける', async () => {
	// 一覧から読んだ 1 件と同じ形にする。付けないと描き直すまでその 1 件にだけ返信できない
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	const first = find(container, '.comment-list').children[0];
	assert.equal(find(first, '.comment-reply-toggle').textContent, '返信');
	await find(first, '.comment-reply-toggle').click();
	assert.ok(replyForm(first));
});

test('0 件の作品へ投稿した 1 件も一覧に出す', async () => {
	// 一覧が無い (0 件で読み込んだ) ときは投稿した側で一覧を作る。作らないと投稿の 1 件が黙って捨てられる
	const { container, comments } = buildPostable();
	await comments.load({ ...POST_DETAIL, commentCount: 0 });
	assert.equal(find(container, '.status').textContent, 'まだコメントはありません');

	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'はじめまして');
	// 1 件入ったら「まだコメントはありません」は嘘になる
	assert.equal(find(container, '.status'), null);
	const items = findAll(find(container, '.comment-list'), '.comment-item');
	assert.equal(items.length, 1);
	assert.equal(find(items[0], '.comment-text').textContent, 'はじめまして');
	// 一覧から読んだ 1 件と同じ導線が付く
	assert.equal(find(items[0], '.comment-reply-toggle').textContent, '返信');
	await find(items[0], '.comment-reply-toggle').click();
	assert.ok(replyForm(items[0]));
});

test('0 件だった作品でも 2 件目は 1 件目の上に入る', async () => {
	const { container, comments } = buildPostable();
	await comments.load({ ...POST_DETAIL, commentCount: 0 });
	const form = find(find(container, '.comments-header'), '.comment-form');
	await submitText(form, '1 件目');
	await submitText(form, '2 件目');
	assert.deepEqual(
		find(container, '.comment-list').children.map((item) => find(item, '.comment-text').textContent),
		['2 件目', '1 件目'],
	);
});

test('投稿していない 0 件の作品には一覧を作らない', async () => {
	const { container, comments } = buildPostable();
	await comments.load({ ...POST_DETAIL, commentCount: 0 });
	assert.deepEqual(container.children.map((child) => child.className), ['comments-header', 'status']);
	assert.equal(find(container, '.comment-list'), null);
});

test('コメントを受け付けていない作品には一覧も入力欄も作らない', async () => {
	const { container, comments } = buildPostable();
	await comments.load({ ...POST_DETAIL, commentOff: true, commentCount: 0 });
	assert.deepEqual(container.children.map((child) => child.className), ['comments-header', 'status']);
	assert.equal(find(container, '.comment-form'), null);
	assert.equal(find(container, '.comment-list'), null);
	assert.equal(find(container, '.status').textContent, 'この作品はコメントを受け付けていません');
});

test('コメントは削除できるかを持ち回る', () => {
	// editable は一覧 API が付けてくる。自分のコメントと自分の作品のコメントで true
	assert.equal(normalizeComment({ id: '1', comment: 'a', commentDate: '', editable: true }, STRINGS).editable, true);
	assert.equal(normalizeComment({ id: '1', comment: 'a', commentDate: '' }, STRINGS).editable, false);
});

test('投稿者のラベルは自分が最優先', () => {
	// 自分の作品に自分でコメントすると両方に当てはまる。pixiv 本体は「あなた」を出す
	assert.equal(commentLabel({ userId: '99' }, '99', '99', STRINGS), 'あなた');
	assert.equal(commentLabel({ userId: '99' }, '99', '54734418', STRINGS), 'あなた');
	assert.equal(commentLabel({ userId: '54734418' }, '99', '54734418', STRINGS), '作者');
	assert.equal(commentLabel({ userId: '90000001' }, '99', '54734418', STRINGS), null);
});

test('ラベルは ID が欠けていたら出さない', () => {
	// 空文字どうしが一致して、無関係なコメントに「あなた」が付くのを防ぐ
	assert.equal(commentLabel({ userId: '' }, '', '', STRINGS), null);
	assert.equal(commentLabel({ userId: '99' }, null, null, STRINGS), null);
});

test('自分のコメントには「あなた」、作者には「作者」が名前の後ろに付く', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', userId: '99', userName: '自分', hasReplies: false },
				{ ...ROOT, id: 'b', userId: '54734418', userName: '作者さん', hasReplies: false },
				{ ...ROOT, id: 'c', hasReplies: false },
			],
			hasNext: false,
		}),
	});
	await comments.load(POST_DETAIL);
	const items = findAll(container, '.comment-item');
	assert.deepEqual(items.map((one) => find(one, '.comment-label')?.textContent ?? null), ['あなた', '作者', null]);
	// 名前のすぐ後ろに置く (pixiv 本体と同じ並び)
	const body = find(items[0], '.comment-body');
	assert.deepEqual(body.children.slice(0, 2).map((child) => child.className), ['comment-name', 'comment-label is-self']);
	// pixiv 本体は「あなた」が緑、「作者」が青。印を付けるのは「あなた」だけで、地の色は CSS が is-self で切り替える
	assert.equal(find(items[1], '.comment-label').classList.contains('is-self'), false);
});

test('削除できるコメントにだけ削除ボタンを出す', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', editable: true, hasReplies: false },
				{ ...ROOT, id: 'b', hasReplies: false },
			],
			hasNext: false,
		}),
	});
	await comments.load(POST_DETAIL);
	const items = findAll(container, '.comment-item');
	assert.ok(find(items[0], '.comment-delete'));
	assert.equal(find(items[1], '.comment-delete'), null);
});

test('下段の並びは 返信・削除・返信を表示・日時', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true }], hasNext: false }),
	});
	await comments.load(POST_DETAIL);
	assert.deepEqual(find(container, '.comment-meta').children.map((child) => child.className), [
		'comment-reply-toggle', 'comment-delete', 'comment-replies-slot', 'comment-date',
	]);
});

test('削除は一度目で確認に変わり、二度目で実行する', async () => {
	const removed = [];
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async (...args) => { removed.push(args.slice(0, 3)); } },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	assert.equal(button.textContent, '削除');
	await button.click();
	// 取り消せない操作なので、一度目では消さずに聞き返す
	assert.deepEqual(removed, []);
	assert.equal(button.textContent, '本当に削除？');
	await button.click();
	await flush();
	assert.deepEqual(removed, [['149425016', '233573595', 'csrf-token']]);
});

/**
 * 自分で消せるコメント 1 件を出し、時計を手で進められる一式を作る。
 * @returns {Promise<{button: object, removed: string[], wait: (ms: number) => void}>} 削除ボタン・消した ID・時計を進める口
 */
async function deletableAt() {
	let clock = 0;
	const removed = [];
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async (...args) => { removed.push(args[1]); } },
		now: () => clock,
	});
	await comments.load(POST_DETAIL);
	return { button: find(container, '.comment-delete'), removed, wait: (ms) => { clock += ms; } };
}

test('聞き返した直後の押下では消さず、間を置いた押下で消す', async () => {
	const { button, removed, wait } = await deletableAt();
	await button.click();
	// 連打している間は、最初の押下から時間が経っても消さない
	for (let count = 0; count < 5; count += 1) {
		wait(CONFIRM_GUARD_MS - 1);
		await button.click();
	}
	await flush();
	assert.deepEqual(removed, []);
	assert.equal(button.textContent, '本当に削除？');
	// 手を止めてから押せば必ず効く
	wait(CONFIRM_GUARD_MS);
	await button.click();
	await flush();
	assert.deepEqual(removed, [ROOT.id]);
});

test('ダブルクリックの 2 回目では、間隔が長い設定でも消さない', async () => {
	const { button, removed, wait } = await deletableAt();
	await button.press({ detail: 1 });
	wait(CONFIRM_GUARD_MS + 200);
	await button.press({ detail: 2 });
	await flush();
	assert.deepEqual(removed, []);
	wait(CONFIRM_GUARD_MS + 1000);
	await button.press({ detail: 1 });
	await flush();
	assert.deepEqual(removed, [ROOT.id]);
});

test('Enter を押し続けたときのキーリピートは削除ボタンを押さない', async () => {
	const { button } = await deletableAt();
	/**
	 * keydown を送り、既定の動作 (押下) を止めたかを返す。
	 * @param {object} event キー
	 * @returns {boolean} 止めたなら true
	 */
	const isStopped = (event) => {
		let stopped = false;
		void button.dispatch('keydown', { ...event, preventDefault() { stopped = true; } });
		return stopped;
	};
	assert.equal(isStopped({ key: 'Enter', repeat: false }), false);
	assert.equal(isStopped({ key: 'Enter', repeat: true }), true);
	assert.equal(isStopped({ key: 'Tab', repeat: true }), false);
});

test('確認中にフォーカスが外れたら元に戻す', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	assert.equal(button.textContent, '本当に削除？');
	await button.dispatch('blur', {});
	assert.equal(button.textContent, '削除');
});

test('削除できたら一覧から外して件数を数え直す', async () => {
	let count = null;
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('/ajax/illust/')
			// ルートを消すと返信も道連れになるので、件数は引き直した値で置き換える
			? { commentCount: 7 }
			: {
				comments: [
					{ ...ROOT, id: 'a', editable: true, hasReplies: false },
					{ ...ROOT, id: 'b', hasReplies: false },
				],
				hasNext: false,
			}),
		actions: { deleteComment: async () => {} },
		onDeleted: (next) => { count = next; },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	assert.equal(findAll(container, '.comment-item').length, 1);
	assert.equal(count, 7);
});

test('削除に失敗したら行を残して知らせる', async () => {
	let count = 'よばれていない';
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => { throw new Error('失敗'); } },
		onDeleted: (next) => { count = next; },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	// 消せていないのに画面から消すと、読み直したときに戻ってくる
	assert.equal(findAll(container, '.comment-item').length, 1);
	assert.equal(count, 'よばれていない');
	const error = find(container, '.comment-error');
	assert.equal(error.getAttribute('role'), 'alert');
	assert.equal(error.textContent, 'コメントを削除できませんでした');
	// 押し直せるように文言を戻す
	assert.equal(button.textContent, '削除');
});

test('投稿した直後の 1 件も自分で消せる', async () => {
	const { container, comments } = buildPostable();
	await comments.load(POST_DETAIL);
	const form = find(find(container, '.comments-header'), '.comment-form');
	const input = find(form, '.comment-form-input');
	input.value = 'あ';
	await input.dispatch('input', {});
	await find(form, '.comment-form-submit').click();
	await flush();
	const first = find(container, '.comment-list').children[0];
	assert.ok(find(first, '.comment-delete'));
	assert.equal(find(first, '.comment-label').textContent, 'あなた');
});

test('返信にも削除ボタンが付く', async () => {
	// ここで見るのはボタンが付くことだけ。押して消す流れは見ない
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('replies')
			? { comments: [{ ...REPLY, editable: true }], hasNext: false }
			: { comments: [ROOT], hasNext: false }),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	await find(container, '.comment-replies').click();
	await flush();
	const reply = find(container, '.comment-reply-list');
	assert.ok(find(reply, '.comment-delete'));
});

test('最後の 1 件を消したら空の案内へ戻す', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('/ajax/illust/')
			? { commentCount: 0 }
			: { comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	// 見出しだけが残ると、読み込みに失敗したように見える
	assert.equal(find(container, '.status').textContent, 'まだコメントはありません');
});

test('削除に失敗したら押したボタンへフォーカスを戻す', async () => {
	// disabled にした時点でフォーカスが body へ落ちる。戻さないと押し直せない
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => { throw new Error('失敗'); } },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	// マウスで押したボタンにもフォーカスは当たる
	await button.press();
	await button.press();
	await flush();
	assert.equal(find(container, '.comment-error').textContent, 'コメントを削除できませんでした');
	assert.equal(button.focused, true);
});

test('削除を待つ間に別の場所へ移したフォーカスは奪い返さない', async () => {
	for (const fail of [false, true]) {
		const gate = Promise.withResolvers();
		const { container, comments } = buildPostable({
			fetchJson: async () => ({
				comments: [
					{ ...ROOT, id: 'a', editable: true, hasReplies: false },
					{ ...ROOT, id: 'b', editable: true, hasReplies: false },
				],
				hasNext: false,
			}),
			actions: { deleteComment: () => gate.promise },
		});
		await comments.load(POST_DETAIL);
		const button = find(container, '.comment-delete');
		button.focus({ focusVisible: true });
		await button.click();
		await button.click();
		const input = find(container, '.comment-form-input');
		input.focus();
		if (fail) gate.reject(new Error('失敗'));
		else gate.resolve();
		await flush();
		assert.equal(findAll(container, '.comment-item').length, fail ? 2 : 1);
		assert.equal(input.focused, true);
	}
});

test('Escape は削除の聞き返しだけを畳んでビュワーへ渡さない', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	assert.equal(comments.consumeKey({ key: 'Escape' }), true);
	assert.equal(button.textContent, '削除');
	// 畳んだあとの Escape はビュワーに渡す
	assert.equal(comments.consumeKey({ key: 'Escape' }), false);
});

test('聞き返しは同時に 1 つだけ', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', editable: true, hasReplies: false },
				{ ...ROOT, id: 'b', editable: true, hasReplies: false },
			],
			hasNext: false,
		}),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const buttons = findAll(container, '.comment-delete');
	await buttons[0].click();
	await buttons[1].click();
	// 前の聞き返しを残すと、別のコメントを消すつもりで押し直したときに誤爆する
	assert.equal(buttons[0].textContent, '削除');
	assert.equal(buttons[1].textContent, '本当に削除？');
});

test('返信を消すと返信一覧から外れ、読み込み済みの件数は動かない', async () => {
	const removed = [];
	const { container, comments } = buildPostable({
		fetchJson: async (url) => {
			if (url.includes('/ajax/illust/')) return { commentCount: 5 };
			if (url.includes('replies')) return { comments: [{ ...REPLY, editable: true }], hasNext: false };
			return { comments: [ROOT], hasNext: false };
		},
		actions: { deleteComment: async (...args) => { removed.push(args[1]); } },
	});
	await comments.load(POST_DETAIL);
	await find(container, '.comment-replies').click();
	await flush();
	const button = find(find(container, '.comment-reply-list'), '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	assert.deepEqual(removed, [REPLY.id]);
	assert.equal(find(container, '.comment-reply-list').children.length, 0);
	// ルートは消えていないので一覧はそのまま
	assert.equal(findAll(container, '.comment-list').length, 1);
});

/**
 * ResizeObserver を持ち、区画が描画されているかを切り替えられる一式を作る。
 * 描画されていない = display: none の祖先の下 (getClientRects() が空)。
 * @param {boolean} rendered 最初に描画されているか
 * @returns {{container: object, comments: object, urls: string[], show: () => void, watchersOf: (el: object) => object[]}} 一式
 */
function collapsible(rendered) {
	const doc = loggedInDoc();
	const observers = [];
	doc.defaultView = {
		ResizeObserver: class {
			constructor(callback) {
				this.callback = callback;
				this.targets = new Set();
				observers.push(this);
			}

			observe(target) { this.targets.add(target); }

			unobserve(target) { this.targets.delete(target); }

			disconnect() { this.targets.clear(); }
		},
	};
	const container = fakeElement('div');
	let visible = rendered;
	container.getClientRects = () => (visible ? [{}] : []);
	const urls = [];
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: async (url) => {
			urls.push(url);
			return { comments: [ROOT], hasNext: false };
		},
	});
	return {
		container,
		comments,
		urls,
		show() {
			visible = true;
			for (const observer of observers) {
				if (observer.targets.size > 0) observer.callback([]);
			}
		},
		watchersOf: (el) => observers.filter((observer) => observer.targets.has(el)),
	};
}

/** roots の URL か。 */
const isRootsUrl = (url) => url.includes('/comments/roots');

test('サイドバーが見えていれば、コメントはすぐに読む', async () => {
	// 投稿文が長くて区画がスクロールの外にあるだけなら遅らせない。届いたときに読み込み中にしない
	const one = collapsible(true);
	await one.comments.load(DETAIL);
	assert.equal(one.urls.filter(isRootsUrl).length, 1);
	assert.equal(one.watchersOf(one.container).length, 0);
	assert.equal(one.container.querySelector('.comment-list').children.length, 1);
	one.comments.dispose();
});

test('サイドバーが畳まれている間はコメントを読まず、引き出されたら読む', async () => {
	// 狭い画面ではサイドバーが CSS で畳まれる。誰も見ていない一覧のために作品ごとに通信しない
	const one = collapsible(false);
	await one.comments.load(DETAIL);
	assert.equal(one.urls.filter(isRootsUrl).length, 0);
	assert.equal(one.watchersOf(one.container).length, 1);

	one.show();
	await flush();
	assert.equal(one.urls.filter(isRootsUrl).length, 1);
	assert.equal(one.container.querySelector('.comment-list').children.length, 1);
	// 読んだら見張りは外す。もう一度大きさが変わっても読み直さない
	assert.equal(one.watchersOf(one.container).length, 0);
	one.show();
	await flush();
	assert.equal(one.urls.filter(isRootsUrl).length, 1);
	one.comments.dispose();
});

test('畳まれたまま別の作品へ移るか破棄したら、描画の見張りを外す', async () => {
	// 外し忘れると、引き出した時点で前の作品の分まで読みに行く
	const one = collapsible(false);
	await one.comments.load(DETAIL);
	const first = one.watchersOf(one.container);
	assert.equal(first.length, 1);
	await one.comments.load({ ...DETAIL, id: '200' });
	assert.equal(first[0].targets.size, 0);
	assert.equal(one.watchersOf(one.container).length, 1);

	one.comments.dispose();
	assert.equal(one.watchersOf(one.container).length, 0);
	one.show();
	await flush();
	assert.equal(one.urls.filter(isRootsUrl).length, 0);
});

test('件数の数え直しはブラウザのキャッシュを外して引く', async () => {
	// 作品を開いた時点で同じ URL を引いているので、素で引き直すと削除前の件数が返る
	const calls = [];
	const { container, comments } = buildPostable({
		fetchJson: async (url, clientDeps, init) => {
			calls.push({ url, clientDeps, init });
			return url.includes('/ajax/illust/')
				? { commentCount: 0 }
				: { comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false };
		},
		actions: { deleteComment: async () => {} },
		// 受け手がいないと数え直しごと省かれる (?.() は引数も評価しない)
		onDeleted: () => {},
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	const counted = calls.find((call) => call.url.includes('/ajax/illust/'));
	// 作品詳細の本取得と同じく、HTTP キャッシュを使わずサーバーへ確かめ直させる
	assert.deepEqual(counted.init, FRESH_FETCH_INIT);
	// URL は本取得と同じ。毎回違う URL にしてキャッシュの項目を増やさない
	assert.equal(counted.url, '/ajax/illust/149425016?lang=ja');
	// 一覧の取得と同じ中断の合図を持つ。別の作品へ移るか破棄されたら数え直しも止まる
	const roots = calls.find((call) => call.url.includes('/comments/roots'));
	assert.equal(counted.clientDeps.signal, roots.clientDeps.signal);
	comments.dispose();
	assert.equal(counted.clientDeps.signal.aborted, true);
});

test('数え直しが中断で終わっても記録を残さず、件数も渡さない', async () => {
	// 中断は失敗ではない。破棄の後に前の作品の件数を書かない
	const warned = [];
	const originalWarn = console.warn;
	console.warn = (...args) => { warned.push(args); };
	try {
		const counts = [];
		let rejectCount;
		const { container, comments } = buildPostable({
			fetchJson: async (url) => {
				if (url.includes('/ajax/illust/')) {
					return new Promise((_resolve, reject) => { rejectCount = reject; });
				}
				return { comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false };
			},
			actions: { deleteComment: async () => {} },
			onDeleted: (count) => { counts.push(count); },
		});
		await comments.load(POST_DETAIL);
		const button = find(container, '.comment-delete');
		await button.click();
		await button.click();
		await flush();
		comments.dispose();
		rejectCount(new PixivError(PIXIV_ERROR_KINDS.ABORTED, '中断'));
		await flush();
		assert.deepEqual(counts, []);
		assert.equal(warned.some((args) => args.some((arg) => String(arg).includes('failed to re-read comment count'))), false);
	} finally {
		console.warn = originalWarn;
	}
});

test('削除で空に戻した作品へ投稿すると案内が消える', async () => {
	// 最後の 1 件を消すと一覧を残したまま「まだコメントはありません」が出る。
	// そこへ投稿したとき、一覧があることを理由に案内を消し忘れると 1 件と案内が並ぶ
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('/ajax/illust/')
			? { commentCount: 0 }
			: { comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: {
			deleteComment: async () => {},
			postComment: async () => ({ id: '900', userId: '99', userName: '自分', text: 'また来ます', stampId: null }),
		},
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	assert.equal(find(container, '.status').textContent, 'まだコメントはありません');

	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'また来ます');
	assert.equal(find(container, '.status'), null);
	assert.deepEqual(container.children.map((child) => child.className), ['comments-header', 'comment-scroll']);
	assert.equal(findAll(container, '.comment-item').length, 1);
});

test('数え直しを待つ間に別の作品へ移ったら前の作品の件数を渡さない', async () => {
	// onDeleted の先はサイドバーの件数。前の作品の値を新しい作品に書いてしまう
	let releaseCount;
	const counts = [];
	const { container, comments } = buildPostable({
		fetchJson: (url) => {
			if (url.includes('/ajax/illust/')) return new Promise((resolve) => { releaseCount = resolve; });
			return Promise.resolve({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false });
		},
		actions: { deleteComment: async () => {} },
		onDeleted: (count) => { counts.push(count); },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	// 数え直しの応答を待たせたまま別の作品へ
	await comments.load({ ...POST_DETAIL, id: '149425017' });
	releaseCount({ commentCount: 42 });
	await flush();
	assert.deepEqual(counts, []);
});

test('数え直した件数を受け取る側が投げても削除の失敗にはしない', async () => {
	// 行は既に外している。失敗の表示を出すと「消えたのに消せなかった」と読める
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('/ajax/illust/')
			? { commentCount: 0 }
			: { comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => {} },
		onDeleted: () => { throw new Error('受け手が落ちた'); },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	assert.equal(findAll(container, '.comment-item').length, 0);
	assert.equal(find(container, '.comment-error'), null);
});

test('キーボードで消したら次の行の削除ボタンへフォーカスを移す', async () => {
	// 行ごと消えるとフォーカスが body へ落ち、Tab の起点を失う
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', editable: true, hasReplies: false },
				{ ...ROOT, id: 'b', hasReplies: false },
				{ ...ROOT, id: 'c', editable: true, hasReplies: false },
			],
			hasNext: false,
		}),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const buttons = findAll(container, '.comment-delete');
	buttons[0].focus({ focusVisible: true });
	await buttons[0].click();
	await buttons[0].click();
	await flush();
	// 間の行 (b) には削除ボタンが無い。その次の c へ
	assert.equal(buttons[1].focused, true);
});

test('消した行の後ろに削除ボタンが無ければ見出しへフォーカスを移す', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', hasReplies: false },
				{ ...ROOT, id: 'b', editable: true, hasReplies: false },
			],
			hasNext: false,
		}),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	button.focus({ focusVisible: true });
	await button.click();
	await button.click();
	await flush();
	const heading = find(container, '.comments-heading');
	// Tab の巡回には入れず、プログラムからだけ置けるようにする
	assert.equal(heading.getAttribute('tabindex'), '-1');
	assert.equal(heading.focused, true);
});

test('マウスで消したときは次の削除ボタンへフォーカスを移さない', async () => {
	// 移すと、自分のコメントが離れているときに一覧がそこまで飛ぶ
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', editable: true, hasReplies: false },
				{ ...ROOT, id: 'b', editable: true, hasReplies: false },
			],
			hasNext: false,
		}),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const buttons = findAll(container, '.comment-delete');
	await buttons[0].press();
	await buttons[0].press();
	await flush();
	assert.equal(findAll(container, '.comment-item').length, 1);
	assert.equal(buttons[1].focused, false);
	assert.equal(find(container, '.comments-heading').focused, false);
});

test('フォーカスの無いボタンで消したときはフォーカスを動かさない', async () => {
	const { container, comments } = buildPostable({
		fetchJson: async () => ({
			comments: [
				{ ...ROOT, id: 'a', editable: true, hasReplies: false },
				{ ...ROOT, id: 'b', editable: true, hasReplies: false },
			],
			hasNext: false,
		}),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const buttons = findAll(container, '.comment-delete');
	await buttons[0].click();
	await buttons[0].click();
	await flush();
	assert.equal(buttons[1].focused, false);
	assert.equal(find(container, '.comments-heading').focused, false);
});

test('返信欄を開いたままのルートを消したら、その欄は Escape を食い止めなくなる', async () => {
	// 行ごと消えた入力欄が forms に残ると、見えない書きかけが Escape を食い止め続ける
	const { container, comments } = buildPostable({
		fetchJson: async () => ({ comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: false }),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const item = find(container, '.comment-item');
	await find(item, '.comment-reply-toggle').click();
	const input = find(replyForm(item), '.comment-form-input');
	input.value = '書きかけ';
	await input.dispatch('input', {});
	// その欄でピッカーも開いておく
	await find(replyForm(item), '.comment-form-pick').click();
	assert.ok(find(item, '.comment-picker'));

	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	assert.equal(findAll(container, '.comment-item').length, 0);
	assert.equal(comments.consumeKey({ key: 'Escape' }), false);
});

test('破棄した後に押された投稿は送らない', async () => {
	const { container, comments, posted } = buildPostable();
	await comments.load(POST_DETAIL);
	const form = find(find(container, '.comments-header'), '.comment-form');
	const input = find(form, '.comment-form-input');
	input.value = 'いいですね';
	await input.dispatch('input', {});
	comments.dispose();
	await find(form, '.comment-form-submit').click();
	await flush();
	assert.deepEqual(posted, []);
	// 落とさず、失敗の表示も出さない
	assert.equal(find(form, '.comment-form-error'), null);
});

test('聞き返しの台帳は同時に 1 つだけ覚え、Escape で畳める', () => {
	const registry = createConfirmRegistry();
	const cancelled = [];
	const first = () => cancelled.push('first');
	const second = () => cancelled.push('second');
	assert.equal(registry.cancel(), false);
	registry.claim(first);
	// 別のボタンが聞き返しを始めたら前のは畳む
	registry.claim(second);
	assert.deepEqual(cancelled, ['first']);
	// 同じボタンの claim では畳まない
	registry.claim(second);
	assert.deepEqual(cancelled, ['first']);
	// 別のボタンの release は無視する
	registry.release(first);
	assert.equal(registry.cancel(), true);
	assert.deepEqual(cancelled, ['first', 'second']);
	// 畳んだあと (release 済み相当) の cancel は何もしない
	registry.release(second);
	assert.equal(registry.cancel(), false);
	registry.claim(first);
	registry.clear();
	assert.equal(registry.cancel(), false);
});

test('英語のカタログでコメント欄の文言が英語になる', async () => {
	const container = fakeElement('div');
	const comments = createComments({
		doc: loggedInDoc(),
		container,
		strings: createStrings('en'),
		fetchJson: async () => ({ comments: [], hasNext: false }),
	});
	await comments.load({ ...DETAIL, commentCount: 0 });
	assert.equal(find(container, '.status').textContent, 'No comments yet');
});

test('dispose すると roots の取得の signal を中断する', () => {
	let capturedInit;
	const container = fakeElement('div');
	const comments = createComments({
		doc: loggedInDoc(),
		container,
		strings: STRINGS,
		fetchJson: (url, init) => { capturedInit = init; return new Promise(() => {}); },
	});
	void comments.load(DETAIL);
	comments.dispose();
	assert.equal(capturedInit.signal.aborted, true);
});

test('同じインスタンスで load() を呼び直すと前の取得を中断する', () => {
	const signals = [];
	const container = fakeElement('div');
	const comments = createComments({
		doc: loggedInDoc(),
		container,
		strings: STRINGS,
		fetchJson: (url, init) => { signals.push(init.signal); return new Promise(() => {}); },
	});
	void comments.load(DETAIL);
	void comments.load({ ...DETAIL, id: '2' });
	assert.equal(signals[0].aborted, true);
	assert.equal(signals[1].aborted, false);
});

test('中断による失敗では読み込み失敗の表示を出さない', async () => {
	// fetch が中断されたときの例外を client.js が PixivError(ABORTED) に揃える形を模す
	const { container, comments } = build(async () => {
		throw new PixivError(PIXIV_ERROR_KINDS.ABORTED, '中断されました');
	});
	await comments.load(DETAIL);
	assert.equal(findAll(container, '.status').length, 0);
	// 再試行にも切り替えない (中断は失敗として伝えない)
	assert.equal(find(container, '.more').hidden, true);
});

/**
 * roots の URL から offset を読む。
 * @param {string} url roots の URL
 * @returns {number} offset
 */
const rootsOffset = (url) => Number(new URL(url, 'https://www.pixiv.net').searchParams.get('offset'));

/**
 * 一覧に並んでいるルートコメントの本文を上から読む。
 * @param {object} container 描画先
 * @returns {string[]} 本文
 */
const rootTexts = (container) => find(container, '.comment-list').children
	.map((item) => find(item, '.comment-text').textContent);

test('「もっと見る」が出したコメントをもう一度返しても二重に並べず、offset は受け取った件数で進める', async () => {
	// 投稿や他人の書き込みで roots の並びがずれると、読み込み済みの 1 件や投稿した 1 件がもう一度返る
	const urls = [];
	const pages = [
		{ comments: [{ ...ROOT, id: 'a', comment: 'A', hasReplies: false }, { ...ROOT, id: 'b', comment: 'B', hasReplies: false }], hasNext: true },
		{ comments: [{ ...ROOT, id: 'b', comment: 'B', hasReplies: false }, { ...ROOT, id: '900', comment: 'いいですね', hasReplies: false }, { ...ROOT, id: 'c', comment: 'C', hasReplies: false }], hasNext: true },
		{ comments: [{ ...ROOT, id: 'd', comment: 'D', hasReplies: false }], hasNext: false },
	];
	const { container, comments } = buildPostable({
		fetchJson: async (url) => {
			urls.push(url);
			return pages.shift();
		},
	});
	await comments.load(POST_DETAIL);
	await submitText(find(find(container, '.comments-header'), '.comment-form'), 'いいですね');
	await find(container, '.more').click();
	await flush();
	assert.deepEqual(rootTexts(container), ['いいですね', 'A', 'B', 'C']);
	await find(container, '.more').click();
	await flush();
	assert.deepEqual(rootTexts(container), ['いいですね', 'A', 'B', 'C', 'D']);
	// 飛ばした 2 件も含めて進める。進めないと同じ範囲を読み直す
	assert.deepEqual(urls.filter(isRootsUrl).map(rootsOffset), [0, 2, 5]);
});

test('作品を開き直したら、前に出したコメントも並べ直す', async () => {
	// 出した ID の控えは作品ごと。残すと同じ作品を開き直したときに 1 件も出なくなる
	const { container, comments } = build(async () => ({ comments: [ROOT], hasNext: false }));
	await comments.load(DETAIL);
	await comments.load(DETAIL);
	assert.equal(find(container, '.comment-list').children.length, 1);
});

test('続きが残っているうちは、見えているコメントを全部消しても空の案内を出さない', async () => {
	// 「もっと見る」と「まだコメントはありません」が並ぶと食い違う
	const { container, comments } = buildPostable({
		fetchJson: async (url) => (url.includes('/ajax/illust/')
			? { commentCount: 5 }
			: { comments: [{ ...ROOT, editable: true, hasReplies: false }], hasNext: true }),
		actions: { deleteComment: async () => {} },
	});
	await comments.load(POST_DETAIL);
	const button = find(container, '.comment-delete');
	await button.click();
	await button.click();
	await flush();
	assert.equal(find(container, '.comment-list').children.length, 0);
	assert.equal(find(container, '.more').hidden, false);
	assert.equal(findAll(container, '.status').length, 0);
});

test('読み込みの失敗の表示を外すときは、高さの見張りも解く', async () => {
	// ResizeObserver は解くまで相手を持ち続ける。失敗と再試行を繰り返すと外した表示が溜まる
	const observed = new Set();
	const doc = loggedInDoc();
	doc.defaultView = {
		ResizeObserver: class {
			observe(target) { observed.add(target); }

			unobserve(target) { observed.delete(target); }

			disconnect() { observed.clear(); }
		},
	};
	const container = fakeElement('div');
	let fail = true;
	const comments = createComments({
		doc,
		container,
		strings: STRINGS,
		fetchJson: async () => {
			if (fail) throw new Error('落ちた');
			return { comments: [ROOT], hasNext: false };
		},
	});
	await comments.load(DETAIL);
	const failed = find(container, '.status');
	assert.equal(observed.has(failed), true);
	fail = false;
	await find(container, '.more').click();
	await flush();
	assert.equal(failed.parent, null);
	assert.equal(observed.has(failed), false);
	comments.dispose();
});
