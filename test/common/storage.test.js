import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings, loadSettings, saveSetting, resetSettings, watchSettings, prefetchCount, navZoneSizesOf, slideshowIntervalSeconds, slideshowControlsIdleMs } from '../../src/common/storage.js';
import { LOG_PREFIX } from '../../src/common/log.js';
import { fakeArea } from '../helpers/storage.js';
import { flush } from '../helpers/dom.js';
import {
	SETTINGS_DEFAULTS,
	GRID_TAB_SKIP,
	POPUP_THEMES,
	SIDEBAR_SCROLL,
	INFINITE_SCROLL,
	PREFETCH_CHOICES,
	PREFETCH_CUSTOM,
	PREFETCH_CUSTOM_RANGE,
	PREFETCH_CUSTOM_WARN_AT,
	IMAGE_QUALITY,
	NAV_ZONES,
	SETTING_MODES,
	ZONE_SIZE_RANGE,
	SIDEBAR_WIDTH_CHOICES,
	SIDEBAR_DRAWER_MAX_CHOICES,
	BACKDROP_MODES,
	BACKDROP_OPACITY_RANGE,
	COMMENT_PAGE_SIZE_CHOICES,
	SLIDESHOW_CONTROLS_HIDE,
	SLIDESHOW_CONTROLS_IDLE_MS,
} from '../../src/common/constants.js';

test('normalizeSettings は空の入力を既定へ倒す', () => {
	assert.deepEqual(normalizeSettings({}), SETTINGS_DEFAULTS);
	assert.deepEqual(normalizeSettings(null), SETTINGS_DEFAULTS);
});

test('既定値は「初めて入れた人がそのまま使える」側に寄せる', () => {
	// 初期化ボタンも SETTINGS_DEFAULTS をそのまま書くので、ここが唯一の出どころ。
	// 3 つとも「拡張が勝手に変える度合いを下げる」向きに倒してある
	assert.equal(SETTINGS_DEFAULTS.sidebarScroll, SIDEBAR_SCROLL.WHOLE, 'サイドバーは丸ごと送る');
	assert.equal(SETTINGS_DEFAULTS.prefetch, 1, '先読みは前後 1 枚 (通信量と端末の負荷を抑える)');
	assert.equal(SETTINGS_DEFAULTS.gridTabSkip, GRID_TAB_SKIP.NONE, 'Tab 順は pixiv 標準のまま');
	assert.equal(SETTINGS_DEFAULTS.clickZoom, false, 'クリックで原寸表示は既定でオフ');
	assert.equal(SETTINGS_DEFAULTS.infiniteScroll, INFINITE_SCROLL.OFF, '無限スクロールは既定でオフ (知らないうちにページの動きを変えない)');
	assert.equal(SETTINGS_DEFAULTS.navZones, NAV_ZONES.OFF, '画面端のクリック領域は既定でオフ (余白で閉じる動きを変えない)');
	assert.ok(PREFETCH_CHOICES.includes(SETTINGS_DEFAULTS.prefetch), '既定が選択肢に無い');
});

test('normalizeSettings は先読みの「カスタム」を通し、枚数は範囲内の整数だけ通す', () => {
	assert.equal(normalizeSettings({ prefetch: PREFETCH_CUSTOM }).prefetch, PREFETCH_CUSTOM);
	assert.equal(normalizeSettings({ prefetch: 'other' }).prefetch, SETTINGS_DEFAULTS.prefetch);
	const { min, max } = PREFETCH_CUSTOM_RANGE;
	assert.equal(normalizeSettings({ prefetchCustom: min }).prefetchCustom, min);
	assert.equal(normalizeSettings({ prefetchCustom: max }).prefetchCustom, max);
	// 範囲の外・小数・文字列は端へ寄せず既定へ倒す (壊れた値を最大として扱わない)
	for (const broken of [min - 1, max + 1, 2.5, '5', null]) {
		assert.equal(normalizeSettings({ prefetchCustom: broken }).prefetchCustom, SETTINGS_DEFAULTS.prefetchCustom, String(broken));
	}
});

test('ビュワーを使う画面の設定は既定でどれもオン、真偽値だけを通す', () => {
	for (const key of ['viewerOnUser', 'viewerOnHome', 'viewerOnSearch']) {
		assert.equal(SETTINGS_DEFAULTS[key], true, key);
		assert.equal(normalizeSettings({ [key]: false })[key], false, key);
		assert.equal(normalizeSettings({ [key]: 'no' })[key], true, key);
	}
});

test('カスタムの先読みは 20 枚まで選べ、警告の枚数は範囲の中にある', () => {
	assert.equal(PREFETCH_CUSTOM_RANGE.max, 20);
	assert.equal(normalizeSettings({ prefetchCustom: 20 }).prefetchCustom, 20);
	assert.equal(normalizeSettings({ prefetchCustom: 21 }).prefetchCustom, SETTINGS_DEFAULTS.prefetchCustom);
	assert.ok(PREFETCH_CUSTOM_WARN_AT > PREFETCH_CUSTOM_RANGE.min && PREFETCH_CUSTOM_WARN_AT <= PREFETCH_CUSTOM_RANGE.max);
});

test('カスタムの先読みの既定の枚数は範囲の中にある', () => {
	const { min, max } = PREFETCH_CUSTOM_RANGE;
	assert.ok(SETTINGS_DEFAULTS.prefetchCustom >= min && SETTINGS_DEFAULTS.prefetchCustom <= max);
});

test('prefetchCount はカスタムのときだけ prefetchCustom の枚数を返す', () => {
	assert.equal(prefetchCount({ prefetch: 3, prefetchCustom: 7 }), 3);
	assert.equal(prefetchCount({ prefetch: 0, prefetchCustom: 7 }), 0);
	assert.equal(prefetchCount({ prefetch: PREFETCH_CUSTOM, prefetchCustom: 7 }), 7);
});

test('数値の段階の設定は選択肢の値だけ通し、既定は選択肢に含まれる', () => {
	const table = {
		sidebarWidth: SIDEBAR_WIDTH_CHOICES,
		sidebarDrawerMax: SIDEBAR_DRAWER_MAX_CHOICES,
		commentPageSize: COMMENT_PAGE_SIZE_CHOICES,
	};
	for (const [key, choices] of Object.entries(table)) {
		assert.ok(choices.includes(SETTINGS_DEFAULTS[key]), `${key} の既定が選択肢に無い`);
		for (const value of choices) assert.equal(normalizeSettings({ [key]: value })[key], value, key);
		// 文字列の数字も選択肢に無い値も既定へ倒す
		for (const broken of [String(choices[0]), 9999, null]) {
			assert.equal(normalizeSettings({ [key]: broken })[key], SETTINGS_DEFAULTS[key], `${key}: ${broken}`);
		}
	}
});

test('クリック領域の幅は 5% から 35% を 5% 刻みで選べ、左右 (上下) が重ならない 50% 未満に留める', () => {
	assert.deepEqual({ ...ZONE_SIZE_RANGE }, { min: 5, max: 35, step: 5 });
	assert.ok(ZONE_SIZE_RANGE.max < 50);
	for (const key of ['navZoneSize', 'navZoneSizeVertical', 'zoomZoneSize']) {
		assert.equal(normalizeSettings({ [key]: 5 })[key], 5);
		assert.equal(normalizeSettings({ [key]: 35 })[key], 35);
		// 範囲の外は端へ、刻みの間は近い刻みへ寄せる。(前の版の 33% / 40% を引き継ぐ)
		assert.equal(normalizeSettings({ [key]: 40 })[key], 35);
		assert.equal(normalizeSettings({ [key]: 33 })[key], 35);
		assert.equal(normalizeSettings({ [key]: 12 })[key], 10);
		assert.equal(normalizeSettings({ [key]: '20' })[key], SETTINGS_DEFAULTS[key]);
	}
});

test('背景の濃さは 0% から 100% を 10% 刻みで選べ、既定はテーマに合わせる', () => {
	assert.deepEqual({ ...BACKDROP_OPACITY_RANGE }, { min: 0, max: 100, step: 10 });
	assert.equal(SETTINGS_DEFAULTS.backdropMode, BACKDROP_MODES.THEME);
	assert.equal(normalizeSettings({ backdropMode: BACKDROP_MODES.CUSTOM, backdropOpacity: 0 }).backdropOpacity, 0);
	assert.equal(normalizeSettings({ backdropMode: BACKDROP_MODES.CUSTOM, backdropOpacity: 64 }).backdropOpacity, 60);
	assert.equal(normalizeSettings({ backdropMode: 'other' }).backdropMode, BACKDROP_MODES.THEME);
});

test('前の版 (モードを持たず数値だけ) の保存値を、カスタムとして引き継ぐ', () => {
	// 1.7.0 は背景の濃さの 0 を「テーマに合わせる」として保存していた
	const fromTheme = normalizeSettings({ backdropOpacity: 0, navZoneSize: 25, zoomZoneSize: 25 });
	assert.equal(fromTheme.backdropMode, BACKDROP_MODES.THEME);
	assert.equal(fromTheme.backdropOpacity, SETTINGS_DEFAULTS.backdropOpacity, '0% のカスタムとして読まない');
	assert.equal(fromTheme.navZoneMode, SETTING_MODES.DEFAULT);
	assert.equal(fromTheme.zoomZoneMode, SETTING_MODES.DEFAULT);
	const fromCustom = normalizeSettings({ backdropOpacity: 70, navZoneSize: 40, zoomZoneSize: 15 });
	assert.equal(fromCustom.backdropMode, BACKDROP_MODES.CUSTOM);
	assert.equal(fromCustom.backdropOpacity, 70);
	assert.equal(fromCustom.navZoneMode, SETTING_MODES.CUSTOM);
	assert.equal(fromCustom.navZoneSize, 35);
	assert.equal(fromCustom.zoomZoneMode, SETTING_MODES.CUSTOM);
	assert.equal(fromCustom.zoomZoneSize, 15);
});

test('前の版 (左右と上下で共通の幅) の保存値を、上下の幅にも引き継ぐ', () => {
	const legacy = normalizeSettings({ navZoneMode: SETTING_MODES.CUSTOM, navZoneSize: 10 });
	assert.equal(legacy.navZoneSize, 10);
	assert.equal(legacy.navZoneSizeVertical, 10);
	const separate = normalizeSettings({ navZoneMode: SETTING_MODES.CUSTOM, navZoneSize: 10, navZoneSizeVertical: 30 });
	assert.equal(separate.navZoneSizeVertical, 30);
	assert.equal(normalizeSettings({}).navZoneSizeVertical, SETTINGS_DEFAULTS.navZoneSizeVertical);
	// モードを持たない保存値は、どちらかが既定と違えばカスタムとみなす
	assert.equal(normalizeSettings({ navZoneSize: 25, navZoneSizeVertical: 10 }).navZoneMode, SETTING_MODES.CUSTOM);
});

test('navZoneSizesOf はカスタムのときだけ左右と上下の幅を使い、それ以外は既定の 25%', () => {
	assert.deepEqual(navZoneSizesOf({ navZoneMode: SETTING_MODES.CUSTOM, navZoneSize: 10, navZoneSizeVertical: 30 }), { horizontal: 10, vertical: 30 });
	assert.deepEqual(navZoneSizesOf({ navZoneMode: SETTING_MODES.DEFAULT, navZoneSize: 10, navZoneSizeVertical: 30 }), { horizontal: 25, vertical: 25 });
	assert.deepEqual(navZoneSizesOf({}), { horizontal: 25, vertical: 25 });
});

test('normalizeSettings は画面端のクリック領域を選択肢の値だけ通す', () => {
	for (const mode of Object.values(NAV_ZONES)) {
		assert.equal(normalizeSettings({ navZones: mode }).navZones, mode);
	}
	assert.equal(normalizeSettings({ navZones: 'diagonal' }).navZones, NAV_ZONES.OFF);
	assert.equal(normalizeSettings({ navZones: true }).navZones, NAV_ZONES.OFF);
});

test('normalizeSettings は正しい値をそのまま通す', () => {
	const input = {
		enabled: false,
		viewerOnUser: false,
		viewerOnHome: false,
		viewerOnSearch: false,
		imageQuality: IMAGE_QUALITY.ORIGINAL,
		prefetch: PREFETCH_CUSTOM,
		prefetchCustom: 7,
		prefetchNeighbor: true,
		showSidebar: false,
		sidebarScroll: SIDEBAR_SCROLL.WHOLE,
		recommendOnFollow: false,
		sidebarWidth: 512,
		sidebarDrawerMax: 80,
		backdropMode: BACKDROP_MODES.CUSTOM,
		backdropOpacity: 0,
		commentPageSize: 50,
		closeOnBackdrop: false,
		navZones: NAV_ZONES.BOTH,
		navZoneMode: SETTING_MODES.CUSTOM,
		navZoneSize: 35,
		navZoneSizeVertical: 10,
		slideshow: 'sequence',
		slideshowInterval: 'custom',
		slideshowIntervalCustom: 12.5,
		slideshowLoop: true,
		slideshowControlsTransparency: 47,
		slideshowControlsBlur: 8,
		slideshowButtonsTransparency: 60,
		slideshowButtonsBlur: 12,
		slideshowControlsHide: SLIDESHOW_CONTROLS_HIDE.CUSTOM,
		slideshowControlsHideSeconds: 0,
		clickZoom: true,
		zoomZoneMode: SETTING_MODES.CUSTOM,
		zoomZoneSize: 5,
		gridTabSkip: GRID_TAB_SKIP.TITLE,
		hidePickup: true,
		infiniteScroll: INFINITE_SCROLL.ON_REACH,
		popupTheme: POPUP_THEMES.LIGHT,
	};
	assert.deepEqual(normalizeSettings(input), input);
});

test('normalizeSettings は自動送りの動きを選択肢へ丸める', () => {
	assert.equal(normalizeSettings({}).slideshow, 'off');
	assert.equal(normalizeSettings({ slideshow: 'bogus' }).slideshow, 'off');
	assert.equal(normalizeSettings({ slideshow: 'work' }).slideshow, 'work');
});

test('normalizeSettings は操作バーの見た目と隠し方を範囲と選択肢へ丸める', () => {
	const defaults = normalizeSettings({});
	assert.equal(defaults.slideshowControlsTransparency, 0, '既定は透けない');
	assert.equal(defaults.slideshowControlsBlur, 0);
	assert.equal(defaults.slideshowButtonsTransparency, 0);
	assert.equal(defaults.slideshowButtonsBlur, 0);
	assert.equal(normalizeSettings({ slideshowButtonsTransparency: 62 }).slideshowButtonsTransparency, 62, '1% 刻みで選べる');
	assert.equal(normalizeSettings({ slideshowButtonsBlur: 99 }).slideshowButtonsBlur, 20);
	assert.equal(defaults.slideshowControlsHide, SLIDESHOW_CONTROLS_HIDE.DEFAULT);
	assert.equal(defaults.slideshowControlsHideSeconds, 3);
	const far = normalizeSettings({ slideshowControlsTransparency: 130, slideshowControlsBlur: -4, slideshowControlsHide: 'never', slideshowControlsHideSeconds: 99 });
	assert.equal(far.slideshowControlsTransparency, 100);
	assert.equal(far.slideshowControlsBlur, 0);
	assert.equal(far.slideshowControlsHide, SLIDESHOW_CONTROLS_HIDE.DEFAULT);
	assert.equal(far.slideshowControlsHideSeconds, 10);
	assert.equal(normalizeSettings({ slideshowControlsHideSeconds: 1.3 }).slideshowControlsHideSeconds, 1.5);
	assert.equal(normalizeSettings({ slideshowControlsBlur: '8' }).slideshowControlsBlur, 0, '数でなければ既定');
});

test('slideshowControlsIdleMs は隠すまでのミリ秒を返す。常に表示なら null、カスタムの 0 秒は 0', () => {
	assert.equal(slideshowControlsIdleMs({}), SLIDESHOW_CONTROLS_IDLE_MS);
	assert.equal(slideshowControlsIdleMs({ slideshowControlsHide: SLIDESHOW_CONTROLS_HIDE.DEFAULT, slideshowControlsHideSeconds: 9 }), SLIDESHOW_CONTROLS_IDLE_MS);
	assert.equal(slideshowControlsIdleMs({ slideshowControlsHide: SLIDESHOW_CONTROLS_HIDE.ALWAYS, slideshowControlsHideSeconds: 9 }), null);
	assert.equal(slideshowControlsIdleMs({ slideshowControlsHide: SLIDESHOW_CONTROLS_HIDE.CUSTOM, slideshowControlsHideSeconds: 1.5 }), 1500);
	assert.equal(slideshowControlsIdleMs({ slideshowControlsHide: SLIDESHOW_CONTROLS_HIDE.CUSTOM, slideshowControlsHideSeconds: 0 }), 0);
});

test('normalizeSettings は自動送りの間隔を選択肢かカスタムへ丸める', () => {
	assert.equal(normalizeSettings({}).slideshowInterval, 3);
	assert.equal(normalizeSettings({ slideshowInterval: 4 }).slideshowInterval, 4);
	assert.equal(normalizeSettings({ slideshowInterval: 5 }).slideshowInterval, 3);
	assert.equal(normalizeSettings({ slideshowInterval: '3' }).slideshowInterval, 3);
	assert.equal(normalizeSettings({ slideshowInterval: 'custom' }).slideshowInterval, 'custom');
});

test('normalizeSettings はカスタムの間隔を範囲と刻みへ寄せる', () => {
	assert.equal(normalizeSettings({ slideshowIntervalCustom: 7.3 }).slideshowIntervalCustom, 7.5);
	assert.equal(normalizeSettings({ slideshowIntervalCustom: 0 }).slideshowIntervalCustom, 1);
	assert.equal(normalizeSettings({ slideshowIntervalCustom: 99 }).slideshowIntervalCustom, 30);
	assert.equal(normalizeSettings({ slideshowIntervalCustom: '5' }).slideshowIntervalCustom, 5);
	assert.equal(normalizeSettings({ slideshowIntervalCustom: NaN }).slideshowIntervalCustom, 5);
});

test('normalizeSettings はループを真偽値だけ通し、既定は false', () => {
	assert.equal(normalizeSettings({}).slideshowLoop, false);
	assert.equal(normalizeSettings({ slideshowLoop: true }).slideshowLoop, true);
	assert.equal(normalizeSettings({ slideshowLoop: 'yes' }).slideshowLoop, false);
});

test('slideshowIntervalSeconds はカスタムのときだけ slideshowIntervalCustom の秒数を返す', () => {
	assert.equal(slideshowIntervalSeconds({ slideshowInterval: 2, slideshowIntervalCustom: 9 }), 2);
	assert.equal(slideshowIntervalSeconds({ slideshowInterval: 'custom', slideshowIntervalCustom: 9 }), 9);
});

test('normalizeSettings は recommendOnFollow を既定 true にし、真偽値だけを通す', () => {
	assert.equal(normalizeSettings({}).recommendOnFollow, true);
	assert.equal(normalizeSettings({ recommendOnFollow: false }).recommendOnFollow, false);
	assert.equal(normalizeSettings({ recommendOnFollow: 'no' }).recommendOnFollow, true);
});

test('normalizeSettings は prefetchNeighbor を既定 false にし、真偽値だけを通す', () => {
	assert.equal(normalizeSettings({}).prefetchNeighbor, false);
	assert.equal(normalizeSettings({ prefetchNeighbor: true }).prefetchNeighbor, true);
	assert.equal(normalizeSettings({ prefetchNeighbor: 'yes' }).prefetchNeighbor, false);
});

test('normalizeSettings はピックアップ非表示を真偽値へ丸める', () => {
	// 既定はオフ。壊れた保存値で勝手に隠れると、欄が消えた理由が分からなくなる
	assert.equal(normalizeSettings({}).hidePickup, false);
	assert.equal(normalizeSettings({ hidePickup: 'yes' }).hidePickup, false);
	assert.equal(normalizeSettings({ hidePickup: 1 }).hidePickup, false);
	assert.equal(normalizeSettings({ hidePickup: true }).hidePickup, true);
});

test('normalizeSettings はクリックで原寸表示を真偽値へ丸める', () => {
	// 既定はオフ。壊れた保存値で勝手に開くと、画像を押しただけで全画面になる
	assert.equal(normalizeSettings({}).clickZoom, false);
	assert.equal(normalizeSettings({ clickZoom: 'on' }).clickZoom, false);
	assert.equal(normalizeSettings({ clickZoom: 1 }).clickZoom, false);
	assert.equal(normalizeSettings({ clickZoom: true }).clickZoom, true);
});

test('normalizeSettings は知らないサイドバーの送り方を既定へ倒す', () => {
	assert.equal(normalizeSettings({ sidebarScroll: 'both' }).sidebarScroll, SIDEBAR_SCROLL.WHOLE);
	assert.equal(normalizeSettings({ sidebarScroll: 42 }).sidebarScroll, SIDEBAR_SCROLL.WHOLE);
});

test('normalizeSettings は知らない解像度を既定へ倒す', () => {
	assert.equal(normalizeSettings({ imageQuality: 'huge' }).imageQuality, IMAGE_QUALITY.REGULAR);
});

test('normalizeSettings は選択肢に無い先読み数を既定へ倒す', () => {
	assert.equal(normalizeSettings({ prefetch: 99 }).prefetch, 1);
	assert.equal(normalizeSettings({ prefetch: '3' }).prefetch, 1);
});

test('normalizeSettings は選択肢に無い Tab スキップの指定を既定へ倒す', () => {
	assert.equal(normalizeSettings({ gridTabSkip: 'everything' }).gridTabSkip, GRID_TAB_SKIP.NONE);
	assert.equal(normalizeSettings({ gridTabSkip: 3 }).gridTabSkip, GRID_TAB_SKIP.NONE);
});

test('normalizeSettings は Tab スキップの選択肢をそのまま通す', () => {
	assert.equal(normalizeSettings({ gridTabSkip: GRID_TAB_SKIP.BOTH }).gridTabSkip, GRID_TAB_SKIP.BOTH);
});

test('normalizeSettings は真偽値でない値を既定へ倒す', () => {
	assert.equal(normalizeSettings({ enabled: 'yes' }).enabled, true);
});

test('loadSettings は保存値と既定を混ぜて返す', async () => {
	const { area } = fakeArea({ imageQuality: IMAGE_QUALITY.ORIGINAL });
	const settings = await loadSettings({ area });
	assert.equal(settings.imageQuality, IMAGE_QUALITY.ORIGINAL);
	assert.equal(settings.prefetch, SETTINGS_DEFAULTS.prefetch);
});

test('loadSettings は storage が失敗しても既定を返す', async () => {
	const area = { get: async () => { throw new Error('no storage'); } };
	assert.deepEqual(await loadSettings({ area }), SETTINGS_DEFAULTS);
});

test('保存領域が無くても投げず、既定で動く', async () => {
	// area: null は「領域なし」。language-store と同じ意味で、既定の chrome.storage.sync へは落ちない
	assert.deepEqual(await loadSettings({ area: null }), SETTINGS_DEFAULTS);
	assert.equal(await saveSetting('enabled', false, { area: null }), false);
	assert.equal(await resetSettings({ area: null }), false);
});

test('saveSetting は 1 項目だけ書く', async () => {
	const { area, written } = fakeArea();
	await saveSetting('enabled', false, { area });
	assert.deepEqual(written, { enabled: false });
});

test('saveSetting は保存できたら true を返す', async () => {
	const { area } = fakeArea();
	assert.equal(await saveSetting('enabled', false, { area }), true);
});

test('saveSetting は保存に失敗したら false を返す', async () => {
	// 呼び出し側が画面に出せるよう、握りつぶさず成否を返すこと
	const area = { set: async () => { throw new Error('no storage'); } };
	assert.equal(await saveSetting('enabled', false, { area }), false);
});

test('saveSetting は SETTINGS_DEFAULTS に無いキーを書かず false を返す', async () => {
	// 知らないキーは読み出しで捨てられるだけなのに sync 領域の容量を食う
	const { area, written } = fakeArea();
	const warn = mock.method(console, 'warn', () => {});
	try {
		assert.equal(await saveSetting('noSuchKey', true, { area }), false);
		assert.equal(await saveSetting('toString', true, { area }), false);
		assert.deepEqual(written, {});
		assert.equal(warn.mock.callCount(), 2);
		assert.ok(String(warn.mock.calls[0].arguments[0]).startsWith(LOG_PREFIX));
	} finally {
		warn.mock.restore();
	}
});

test('normalizeSettings は知らない配色を既定 (OS に従う) へ倒す', () => {
	assert.equal(normalizeSettings({ popupTheme: 'むらさき' }).popupTheme, POPUP_THEMES.SYSTEM);
	assert.equal(normalizeSettings({}).popupTheme, POPUP_THEMES.SYSTEM);
});

test('normalizeSettings は配色の選択肢をそのまま通す', () => {
	assert.equal(normalizeSettings({ popupTheme: POPUP_THEMES.DARK }).popupTheme, POPUP_THEMES.DARK);
});

test('resetSettings は全項目を既定で書き戻す', async () => {
	// 1 項目ずつ消すのではなく既定を書く。読み出し側が欠けた項目を既定へ倒す実装なので
	// 消しても同じ結果になるが、書き戻す方が storage の中身と画面の表示が一致する
	const { area, written } = fakeArea({ enabled: false, popupTheme: POPUP_THEMES.LIGHT });
	assert.equal(await resetSettings({ area }), true);
	assert.deepEqual(written, { ...SETTINGS_DEFAULTS });
});

test('resetSettings は保存に失敗したら false を返す', async () => {
	const area = { set: async () => { throw new Error('no storage'); } };
	assert.equal(await resetSettings({ area }), false);
});

test('watchSettings は差し替えた storage の sync 領域から読み直す', async () => {
	// 既定の chrome.storage.sync へ戻ると、差し替えた領域に書いた値が届かない
	let listener = null;
	const { area } = fakeArea({ prefetch: 1 });
	const storage = {
		sync: area,
		onChanged: {
			addListener(fn) { listener = fn; },
			removeListener() { listener = null; },
		},
	};
	const received = [];
	const watch = watchSettings((settings) => received.push(settings), { storage });
	listener({}, 'sync');
	await flush();
	assert.equal(received.length, 1);
	assert.equal(received[0].prefetch, 1);
	// 別の領域の変更は無視する
	listener({}, 'local');
	await flush();
	assert.equal(received.length, 1);
	watch.dispose();
	assert.equal(listener, null);
});

test('watchSettings はコールバックが投げても unhandled rejection にせず warn に残す', async () => {
	let listener = null;
	const { area } = fakeArea();
	const storage = {
		sync: area,
		onChanged: {
			addListener(fn) { listener = fn; },
			removeListener() { listener = null; },
		},
	};
	const warn = mock.method(console, 'warn', () => {});
	const unhandled = [];
	const onUnhandled = (reason) => unhandled.push(reason);
	process.on('unhandledRejection', onUnhandled);
	try {
		const watch = watchSettings(() => { throw new Error('描画で落ちた'); }, { storage });
		listener({}, 'sync');
		await flush();
		assert.equal(warn.mock.callCount(), 1);
		assert.ok(String(warn.mock.calls[0].arguments[0]).startsWith(LOG_PREFIX));
		assert.equal(warn.mock.calls[0].arguments[1].message, '描画で落ちた');
		assert.deepEqual(unhandled, []);
		watch.dispose();
	} finally {
		process.off('unhandledRejection', onUnhandled);
		warn.mock.restore();
	}
});

test('watchSettings は storage.onChanged が無ければ何もしない dispose を返す', () => {
	// 拡張の外 (テストや紹介サイトの埋め込み) でも、購読の解除まで同じ形で呼べること
	for (const storage of [{}, { onChanged: undefined }]) {
		const watch = watchSettings(() => { throw new Error('呼ばれてはいけない'); }, { storage });
		assert.equal(typeof watch.dispose, 'function');
		assert.doesNotThrow(() => watch.dispose());
	}
});

test('normalizeSettings は知らない無限スクロールの指定を off へ倒す', () => {
	assert.equal(normalizeSettings({ infiniteScroll: 'sometimes' }).infiniteScroll, INFINITE_SCROLL.OFF);
	assert.equal(normalizeSettings({ infiniteScroll: true }).infiniteScroll, INFINITE_SCROLL.OFF);
});

test('normalizeSettings は無限スクロールの onReach と prefetch をそのまま通す', () => {
	for (const value of [INFINITE_SCROLL.ON_REACH, INFINITE_SCROLL.PREFETCH]) {
		assert.equal(normalizeSettings({ infiniteScroll: value }).infiniteScroll, value);
	}
});

/**
 * set に渡された組を 1 回ずつ記録する保存領域。(fakeArea の written は書いた分を混ぜてしまうため)
 * @param {object} [initial] 最初から入っている値
 * @returns {{area: object, store: object, patches: object[], reads: () => number}} 領域・中身・set の記録・get の回数
 */
function recordingArea(initial = {}) {
	const { area: inner, store } = fakeArea(initial);
	const patches = [];
	let reads = 0;
	const area = {
		async get(keys) { reads += 1; return inner.get(keys); },
		async set(patch) { patches.push({ ...patch }); return inner.set(patch); },
	};
	return { area, store, patches, reads: () => reads };
}

test('saveSetting は上下の幅が保存されていない値で左右の幅を変えても、上下の幅を変えない', async () => {
	// 上下の幅は保存されていなければ左右の幅として読む。左右だけを書くと上下まで変わってしまう
	const { area, patches } = recordingArea({ navZoneMode: SETTING_MODES.CUSTOM, navZoneSize: 30 });
	assert.equal(await saveSetting('navZoneSize', 20, { area }), true);
	assert.deepEqual(patches, [{ navZoneSize: 20, navZoneSizeVertical: 30 }]);
	assert.deepEqual(navZoneSizesOf(await loadSettings({ area })), { horizontal: 20, vertical: 30 });
});

test('saveSetting はモードが保存されていない値で幅を既定に戻しても、カスタムのままにする', async () => {
	const { area, patches } = recordingArea({ navZoneSize: 30 });
	await saveSetting('navZoneSize', 25, { area });
	assert.deepEqual(patches, [{ navZoneSize: 25, navZoneSizeVertical: 30, navZoneMode: SETTING_MODES.CUSTOM }]);
	const settings = await loadSettings({ area });
	assert.equal(settings.navZoneMode, SETTING_MODES.CUSTOM);
	assert.deepEqual(navZoneSizesOf(settings), { horizontal: 25, vertical: 30 });
});

test('saveSetting は何も保存していない人が左右の幅だけを変えても、上下の幅を既定のままにする', async () => {
	const { area, patches } = recordingArea();
	await saveSetting('navZoneMode', SETTING_MODES.CUSTOM, { area });
	await saveSetting('navZoneSize', 10, { area });
	assert.deepEqual(patches, [
		{ navZoneMode: SETTING_MODES.CUSTOM },
		{ navZoneSize: 10, navZoneSizeVertical: SETTINGS_DEFAULTS.navZoneSizeVertical },
	]);
});

test('saveSetting はモードの無い背景の濃さを 0 にしても、カスタムの 0 として残す', async () => {
	// モードが無いときの 0 は「テーマに合わせる」と読むので、濃さだけを書くとテーマの濃さに変わってしまう
	const { area, patches } = recordingArea({ backdropOpacity: 70 });
	await saveSetting('backdropOpacity', 0, { area });
	assert.deepEqual(patches, [{ backdropOpacity: 0, backdropMode: BACKDROP_MODES.CUSTOM }]);
	const settings = await loadSettings({ area });
	assert.equal(settings.backdropMode, BACKDROP_MODES.CUSTOM);
	assert.equal(settings.backdropOpacity, 0);
});

test('saveSetting は「テーマに合わせる」の 0 が残っている値でカスタムを選んでも、画面に出ていた濃さにする', async () => {
	const { area, patches } = recordingArea({ backdropOpacity: 0 });
	await saveSetting('backdropMode', BACKDROP_MODES.CUSTOM, { area });
	assert.deepEqual(patches, [{ backdropMode: BACKDROP_MODES.CUSTOM, backdropOpacity: SETTINGS_DEFAULTS.backdropOpacity }]);
	assert.equal((await loadSettings({ area })).backdropOpacity, SETTINGS_DEFAULTS.backdropOpacity);
});

test('saveSetting は読み替えで決まっていた項目を 1 回だけ一緒に書き、2 回目からは 1 項目だけ書く', async () => {
	const { area, patches } = recordingArea({ navZoneMode: SETTING_MODES.CUSTOM, navZoneSize: 30 });
	await saveSetting('navZoneSize', 20, { area });
	await saveSetting('navZoneSize', 15, { area });
	await saveSetting('navZoneSizeVertical', 10, { area });
	assert.deepEqual(patches.slice(1), [{ navZoneSize: 15 }, { navZoneSizeVertical: 10 }]);
});

test('saveSetting は全項目が保存されている値では 1 項目だけ書く', async () => {
	const { area, patches } = recordingArea({ ...SETTINGS_DEFAULTS });
	for (const [key, value] of [['navZoneSize', 10], ['backdropOpacity', 0], ['backdropMode', BACKDROP_MODES.CUSTOM], ['zoomZoneSize', 5]]) {
		await saveSetting(key, value, { area });
	}
	assert.deepEqual(patches, [{ navZoneSize: 10 }, { backdropOpacity: 0 }, { backdropMode: BACKDROP_MODES.CUSTOM }, { zoomZoneSize: 5 }]);
});

test('saveSetting は保存値を読めなくても 1 項目は書く', async () => {
	const patches = [];
	const area = {
		get: async () => { throw new Error('no storage'); },
		set: async (patch) => { patches.push(patch); },
	};
	assert.equal(await saveSetting('enabled', false, { area }), true);
	assert.deepEqual(patches, [{ enabled: false }]);
});

test('loadSettings は読み替えの要る古い形の値でも保存領域へ書かない', async () => {
	// 読むたびに書くと、content script の購読 (書く → onChanged → 読む) が止まらなくなる
	const { area, patches } = recordingArea({ navZoneSize: 30, backdropOpacity: 0, zoomZoneSize: 33 });
	const settings = await loadSettings({ area });
	assert.equal(settings.navZoneSizeVertical, 30);
	assert.deepEqual(patches, []);
});

test('watchSettings は最初の通知でだけ読み、以後は変更を重ね、保存領域へは書かない', async () => {
	let listener = null;
	const { area, patches, reads } = recordingArea({ navZoneSize: 30, prefetch: 1 });
	const storage = {
		sync: area,
		onChanged: {
			addListener(fn) { listener = fn; },
			removeListener() { listener = null; },
		},
	};
	const received = [];
	const watch = watchSettings((settings) => received.push(settings), { storage });
	listener({ prefetch: { oldValue: 0, newValue: 1 } }, 'sync');
	listener({ prefetch: { oldValue: 1, newValue: 3 }, unknownKey: { newValue: true } }, 'sync');
	listener({ navZoneSize: { oldValue: 30 } }, 'sync');
	await flush();
	await flush();
	assert.equal(reads(), 1);
	assert.deepEqual(patches, []);
	assert.deepEqual(received.map((one) => one.prefetch), [1, 3, 3]);
	assert.deepEqual(received.map((one) => one.navZoneSizeVertical), [30, 30, SETTINGS_DEFAULTS.navZoneSizeVertical]);
	watch.dispose();
});

test('watchSettings は最初に読めなければ何も渡さず、次の通知で読み直す', async () => {
	// 既定値を配ると、ビュワーや無限スクロールを切っていた人でも一時的に入ってしまう
	let listener = null;
	let fail = true;
	const { area: inner } = fakeArea({ prefetch: 3 });
	const area = {
		async get(keys) {
			if (fail) throw new Error('no storage');
			return inner.get(keys);
		},
	};
	const storage = { sync: area, onChanged: { addListener(fn) { listener = fn; }, removeListener() {} } };
	const received = [];
	watchSettings((settings) => received.push(settings), { storage });
	listener({}, 'sync');
	await flush();
	fail = false;
	listener({}, 'sync');
	await flush();
	assert.deepEqual(received.map((one) => one.prefetch), [3]);
});

test('watchSettings は読めなかった通知のあとも読み直しを続け、読めた値を手元に持つ', async () => {
	let listener = null;
	let failures = 2;
	let reads = 0;
	const { area: inner } = fakeArea({ enabled: false, prefetch: 3 });
	const area = {
		async get(keys) {
			reads += 1;
			if (failures > 0) {
				failures -= 1;
				throw new Error('no storage');
			}
			return inner.get(keys);
		},
	};
	const storage = { sync: area, onChanged: { addListener(fn) { listener = fn; }, removeListener() {} } };
	const received = [];
	watchSettings((settings) => received.push(settings), { storage });
	listener({ enabled: { newValue: false } }, 'sync');
	listener({ prefetch: { newValue: 3 } }, 'sync');
	await flush();
	await flush();
	assert.deepEqual(received, [], '読めていないのに設定を配っている');
	listener({ prefetch: { newValue: 3 } }, 'sync');
	listener({ prefetch: { oldValue: 3, newValue: 1 } }, 'sync');
	await flush();
	await flush();
	// 3 回目で読め、4 回目は手元の値へ重ねるだけ
	assert.equal(reads, 3);
	assert.deepEqual(received.map((one) => [one.enabled, one.prefetch]), [[false, 3], [false, 1]]);
});

test('watchSettings は sync 領域の無い storage では既定の chrome.storage.sync へ戻らず、何も渡さない', async () => {
	let listener = null;
	const original = globalThis.chrome;
	globalThis.chrome = { storage: { sync: fakeArea({ prefetch: 3 }).area } };
	try {
		const received = [];
		watchSettings((settings) => received.push(settings), { storage: { onChanged: { addListener(fn) { listener = fn; }, removeListener() {} } } });
		listener({}, 'sync');
		await flush();
		// 既定の領域 (prefetch: 3) を読んでいれば 3 が届く。読めない領域として扱い、既定値も配らない
		assert.deepEqual(received, []);
	} finally {
		globalThis.chrome = original;
	}
});
