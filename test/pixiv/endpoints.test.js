import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	langParam,
	illustUrl,
	illustPagesUrl,
	ugoiraMetaUrl,
	commentRootsUrl,
	commentRepliesUrl,
	userProfileAllUrl,
	userProfileIllustsUrl,
	userUrl,
	safeCdnUrl,
	regularUrlFromThumbnail,
	emojiUrl,
	stampUrl,
	ACTION_URLS,
	artworkPath,
	userPath,
	tagWorksPath,
} from '../../src/pixiv/endpoints.js';
import { WORK_CATEGORY } from '../../src/common/constants.js';

test('langParam は UI の言語を pixiv が受け付ける綴りへ直して送る', () => {
	assert.equal(langParam('ja'), 'lang=ja');
	assert.equal(langParam('en'), 'lang=en');
	assert.equal(langParam('ko'), 'lang=ko');
	// pixiv は簡体字を zh、繁体字を zh_tw (アンダースコア) でしか受け付けない
	assert.equal(langParam('zh-CN'), 'lang=zh');
	assert.equal(langParam('zh-TW'), 'lang=zh_tw');
});

test('langParam は翻訳が確認できていない言語を既定へ倒す', () => {
	// pixiv は未知の lang= でもエラーにせず黙って英語へ倒すが、
	// 翻訳が返ると分かっている値だけを送り、それ以外は既定 (ja) へ倒す
	assert.equal(langParam('th'), 'lang=ja');
	assert.equal(langParam('xx'), 'lang=ja');
	assert.equal(langParam(''), 'lang=ja');
	assert.equal(langParam(undefined), 'lang=ja');
});

test('langParam は pixiv 側の綴りをそのまま渡されても既定へ倒す', () => {
	// 受け取るのは UI の言語 (strings.lang) だけ。API の綴りへの変換はここの仕事
	assert.equal(langParam('zh'), 'lang=ja');
	assert.equal(langParam('zh_tw'), 'lang=ja');
});

test('URL ビルダーが言語をそのまま反映する', () => {
	assert.match(illustUrl('1', 'en'), /lang=en$/);
	assert.match(illustPagesUrl('1', 'ja'), /lang=ja$/);
	assert.match(userUrl('11', 'en'), /lang=en$/);
});

test('作品まわりの URL を組み立てる', () => {
	assert.equal(illustUrl('149425016'), '/ajax/illust/149425016?lang=ja');
	assert.equal(illustPagesUrl('149425016'), '/ajax/illust/149425016/pages?lang=ja');
	assert.equal(ugoiraMetaUrl('149448910'), '/ajax/illust/149448910/ugoira_meta?lang=ja');
});

test('コメントの URL に offset と limit が入る', () => {
	assert.equal(
		commentRootsUrl('149425016', 0, 30),
		'/ajax/illusts/comments/roots?illust_id=149425016&offset=0&limit=30&lang=ja',
	);
});

test('返信の URL は page 始まりで組み立てる', () => {
	// 返信の API は offset/limit ではなく 1 始まりの page を取る
	assert.equal(
		commentRepliesUrl('233573595', 1),
		'/ajax/illusts/comments/replies?comment_id=233573595&page=1&lang=ja',
	);
	assert.equal(
		commentRepliesUrl('233573595', 2),
		'/ajax/illusts/comments/replies?comment_id=233573595&page=2&lang=ja',
	);
});

test('ユーザーまわりの URL を組み立てる', () => {
	assert.equal(userUrl('54734418'), '/ajax/user/54734418?lang=ja');
	assert.equal(userProfileAllUrl('54734418'), '/ajax/user/54734418/profile/all?lang=ja');
});

test('profile/illusts は ids[] を URL エンコードして並べる', () => {
	// ids%5B%5D= 形式。sensitiveFilterMode は省略してよい
	assert.equal(
		userProfileIllustsUrl('54734418', ['1', '2'], true),
		'/ajax/user/54734418/profile/illusts?ids%5B%5D=1&ids%5B%5D=2'
			+ '&work_category=illustManga&is_first_page=1&lang=ja',
	);
});

test('profile/illusts の work_category はタブの種別に合わせる', () => {
	// pixiv 本体はイラストタブで illust を送る。
	// WORK_CATEGORY.ILLUST は profile/all の応答キー (illusts) なので、そのままでは送れない
	assert.ok(
		userProfileIllustsUrl('54734418', ['1'], true, WORK_CATEGORY.ILLUST)
			.includes('&work_category=illust&'),
	);
	assert.ok(
		userProfileIllustsUrl('54734418', ['1'], true, WORK_CATEGORY.MANGA)
			.includes('&work_category=manga&'),
	);
	// null は /users/{id}/artworks タブ (イラストと漫画の両方)
	assert.ok(
		userProfileIllustsUrl('54734418', ['1'], true, null)
			.includes('&work_category=illustManga&'),
	);
});

test('profile/illusts は知らない種別を両方 (illustManga) に倒す', () => {
	// 値は WORK_CATEGORY_BY_TAB 経由でしか来ないが、来ても pixiv に知らない値を送らない
	assert.ok(
		userProfileIllustsUrl('54734418', ['1'], true, 'novels')
			.includes('&work_category=illustManga&'),
	);
	assert.ok(
		userProfileIllustsUrl('54734418', ['1'], true, undefined)
			.includes('&work_category=illustManga&'),
	);
});

test('profile/illusts は is_first_page が false なら 0 を入れる', () => {
	const url = userProfileIllustsUrl('54734418', ['1'], false);
	assert.ok(url.includes('is_first_page=0'));
});

test('絵文字の画像 URL を組み立てる', () => {
	// 静的ファイルの CDN に ID そのままの png が置いてある
	assert.equal(emojiUrl(104), 'https://s.pximg.net/common/images/emoji/104.png');
});

test('スタンプの画像 URL を組み立てる', () => {
	assert.equal(
		stampUrl('304'),
		'https://s.pximg.net/common/images/stamp/generated-stamps/304_s.jpg',
	);
	// API は文字列で返すが、数値で来ても同じ URL にする
	assert.equal(stampUrl(304), 'https://s.pximg.net/common/images/stamp/generated-stamps/304_s.jpg');
});

test('スタンプの ID が数字でなければ URL を作らない', () => {
	// API の値をそのままパスに埋めない。safeCdnUrl と同じ考え方
	assert.equal(stampUrl('../../evil'), null);
	assert.equal(stampUrl('304.jpg'), null);
	assert.equal(stampUrl(''), null);
	assert.equal(stampUrl(null), null);
	assert.equal(stampUrl(undefined), null);
});

test('safeCdnUrl は pixiv の CDN の URL だけを通す', () => {
	const url = 'https://i.pximg.net/user-profile/img/2026/01/01/00/00/00/1_50.jpg';
	assert.equal(safeCdnUrl(url), url);
	assert.equal(safeCdnUrl('https://s.pximg.net/common/images/x.png'), 'https://s.pximg.net/common/images/x.png');
});

test('safeCdnUrl は別のホストと http を弾く', () => {
	// API の応答をそのまま外部オリジンへのリクエストにしないための関門
	assert.equal(safeCdnUrl('https://example.com/a.jpg'), null);
	assert.equal(safeCdnUrl('https://evil.i.pximg.net/a.jpg'), null);
	assert.equal(safeCdnUrl('http://i.pximg.net/a.jpg'), null);
});

test('safeCdnUrl は URL でない値と空を弾く', () => {
	assert.equal(safeCdnUrl('javascript:alert(1)'), null);
	assert.equal(safeCdnUrl('/img/a.jpg'), null);
	assert.equal(safeCdnUrl(''), null);
	assert.equal(safeCdnUrl(null), null);
	assert.equal(safeCdnUrl(undefined), null);
});

test('コメント投稿は旧 RPC のパス', () => {
	assert.equal(ACTION_URLS.POST_COMMENT, '/rpc/post_comment.php');
});

test('コメント削除も旧 RPC のパス', () => {
	// 投稿とは別のパス。/ajax でも /rpc/ 配下でもなくルート直下
	assert.equal(ACTION_URLS.DELETE_COMMENT, '/rpc_delete_comment.php');
});

test('ページのパスは表示言語の接頭辞を付けられる', () => {
	// 英語表示のとき /en を付けないと、モーダルを開いた URL もサイドバーのリンクも
	// 日本語ページを指し、リロードやリンク遷移で表示言語が勝手に戻る
	assert.equal(artworkPath('149425016'), '/artworks/149425016');
	assert.equal(artworkPath('149425016', '/en'), '/en/artworks/149425016');
	assert.equal(userPath('54734418'), '/users/54734418');
	assert.equal(userPath('54734418', '/en'), '/en/users/54734418');
	assert.equal(tagWorksPath('オリジナル'), '/tags/%E3%82%AA%E3%83%AA%E3%82%B8%E3%83%8A%E3%83%AB/artworks');
	assert.equal(tagWorksPath('オリジナル', '/en'), '/en/tags/%E3%82%AA%E3%83%AA%E3%82%B8%E3%83%8A%E3%83%AB/artworks');
});

test('サムネイルの URL から同じページの標準画質の URL を組む', () => {
	const base = 'https://i.pximg.net';
	const path = 'img/2026/09/10/12/34/56';
	const expected = `${base}/img-master/${path}/123_p0_master1200.jpg`;
	assert.equal(regularUrlFromThumbnail(`${base}/c/250x250_80_a2/img-master/${path}/123_p0_square1200.jpg`, '123'), expected);
	assert.equal(regularUrlFromThumbnail(`${base}/c/540x540_70/img-master/${path}/123_p0_master1200.jpg`, '123'), expected);
	// 投稿者が切り抜きを選んだ作品
	assert.equal(regularUrlFromThumbnail(`${base}/c/250x250_80_a2/custom-thumb/${path}/123_p0_custom1200.jpg`, '123'), expected);
	// うごイラは _p0 が付かず、作品によっては ID の後ろにハッシュが付く
	assert.equal(regularUrlFromThumbnail(`${base}/c/250x250_80_a2/img-master/${path}/123_square1200.jpg`, '123'), `${base}/img-master/${path}/123_master1200.jpg`);
	// フィードの 2 枚目以降のサムネイルは、そのページの URL になる
	assert.equal(regularUrlFromThumbnail(`${base}/c/540x540_70/img-master/${path}/123_p2_master1200.jpg`, '123'), `${base}/img-master/${path}/123_p2_master1200.jpg`);
	assert.equal(regularUrlFromThumbnail(`${base}/c/250x250_80_a2/img-master/${path}/123-0a1b2c_p0_square1200.jpg`, '123'), `${base}/img-master/${path}/123-0a1b2c_p0_master1200.jpg`);
});

test('作品のサムネイルと読めない URL からは組まない', () => {
	const path = 'img-master/img/2026/09/10/12/34/56';
	for (const url of [
		null, undefined, '',
		'https://s.pximg.net/common/images/limit_r18_360.png',
		'https://i.pximg.net/user-profile/img/2026/09/10/12/34/56/123_0a1b_50.jpg',
		`https://example.com/c/250x250_80_a2/${path}/123_p0_square1200.jpg`,
		`https://i.pximg.net/c/250x250_80_a2/${path}/999_p0_square1200.jpg`,
	]) {
		assert.equal(regularUrlFromThumbnail(url, '123'), null, String(url));
	}
});
