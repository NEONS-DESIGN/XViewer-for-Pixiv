import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

/** 日時の表記を持つカタログの言語と、2026-01-02 03:05 (日本時間) のコメントの表記。 */
const COMMENT_DATES = Object.freeze({
	ja: '2026-01-02 03:05',
	en: 'Jan 2, 2026 03:05',
	ko: '2026-01-02 03:05',
	'zh-CN': '2026-01-02 03:05',
	'zh-TW': '2026/01/02 03:05',
});

test('日時の書式はカタログを読んだだけでは作らず、最初に使うときに作って使い回す', async () => {
	// content script はページを開くたびに 5 言語分を読む。使わない言語の書式まで作らない
	const created = mock.method(Intl, 'DateTimeFormat');
	try {
		const date = new Date('2026-01-02T03:05:00+09:00');
		for (const [lang, expected] of Object.entries(COMMENT_DATES)) {
			const { default: catalog } = await import(`../../src/i18n/${lang}.js`);
			const before = created.mock.callCount();
			const text = catalog.sidebar.formatDateTime(date);
			const comment = catalog.comments.formatDateTime(date);
			assert.equal(comment, expected, lang);
			const used = created.mock.callCount();
			assert.ok(used > before, `${lang}: 使うときに作る`);
			assert.equal(catalog.sidebar.formatDateTime(date), text, lang);
			assert.equal(catalog.comments.formatDateTime(date), comment, lang);
			assert.equal(created.mock.callCount(), used, `${lang}: 2 度目は作らない`);
		}
		const { createStrings } = await import('../../src/i18n/index.js');
		const total = created.mock.callCount();
		createStrings('ja');
		assert.equal(created.mock.callCount(), total, 'カタログを組むだけでは作らない');
	} finally {
		created.mock.restore();
	}
});
