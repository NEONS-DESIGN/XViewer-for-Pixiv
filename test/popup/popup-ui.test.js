import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderPopup, resolveTheme } from '../../src/popup/popup-ui.js';
import { createSections, createAdvancedSections, rangeTicks } from '../../src/popup/sections.js';
import { SETTINGS_DEFAULTS, POPUP_THEMES, PREFETCH_CHOICES, PREFETCH_CUSTOM, PREFETCH_CUSTOM_RANGE } from '../../src/common/constants.js';
import { PROJECT_LICENSE, THIRD_PARTY } from '../../src/common/licenses.js';
import { SUPPORTED_LANGUAGES } from '../../src/common/language.js';
import { fakeElement, find, findRole, iconName } from '../helpers/dom.js';
import { fakePopupDoc, createPopupStrings } from '../helpers/popup.js';
import { LOCK_WARNING_MS } from '../../src/popup/field-lock.js';

/**
 * タグ名で要素を集める。
 * @param {object} node 探し始める要素
 * @param {string} tag タグ名
 * @returns {object[]} 見つかった要素
 */
function collect(node, tag) {
	const found = node.tag === tag ? [node] : [];
	for (const child of node.children ?? []) found.push(...collect(child, tag));
	return found;
}

/**
 * 手で進める偽のタイマ。本物のタイマを張ると、テストが終わってもプロセスが待たされる。
 * @returns {{setTimeout: Function, clearTimeout: Function, pending: () => Array<{fn: Function, ms: number}>, fire: () => void}} タイマ
 */
function fakeTimers() {
	const timers = new Map();
	let nextId = 1;
	return {
		setTimeout: (fn, ms) => {
			const id = nextId++;
			timers.set(id, { fn, ms });
			return id;
		},
		clearTimeout: (id) => { timers.delete(id); },
		pending: () => [...timers.values()],
		fire: () => {
			const due = [...timers.values()];
			timers.clear();
			for (const { fn } of due) fn();
		},
	};
}

/**
 * popup を組み立てる。
 * @param {object} [overrides] settings / 環境 / コールバック / タイマの差し替え
 * @returns {object} doc / root / changes / resets / timers をまとめたもの
 */
function build(overrides = {}) {
	const { settings = {}, rich = false, prefersLight = false, strings = createPopupStrings('ja'), timers = fakeTimers(), ...rest } = overrides;
	const doc = fakePopupDoc({ rich, prefersLight });
	const root = fakeElement('main');
	const changes = [];
	let resets = 0;
	const screen = renderPopup({
		doc,
		root,
		settings: { ...SETTINGS_DEFAULTS, ...settings },
		strings,
		onChange: (patch) => changes.push(patch),
		onReset: () => { resets += 1; },
		timers,
		...rest,
	});
	return { doc, root, changes, resets: () => resets, screen, timers };
}

test('定義表のキーは popupTheme を除く全設定と 1 対 1 に対応する', () => {
	// タイポしたキーで saveSetting が成功し、読み込み側は既定へ倒すので誰も気づけない。
	// 設定タブと詳細設定タブの両方を合わせて数える。(同じキーを両方へ置くと重複で落ちる)
	for (const lang of SUPPORTED_LANGUAGES) {
		const strings = createPopupStrings(lang);
		const keys = [...createSections(strings), ...createAdvancedSections(strings)]
			.flatMap((section) => section.fields)
			.flatMap(function walk(field) {
				return [field.key, ...(field.reveal?.fields ?? []).map((one) => one.key), ...(field.children ?? []).flatMap(walk)];
			});
		assert.equal(new Set(keys).size, keys.length, 'キーが重複している');
		assert.deepEqual(new Set([...keys, 'popupTheme']), new Set(Object.keys(SETTINGS_DEFAULTS)));
	}
});

test('先読みの選択肢は PREFETCH_CHOICES の値と並びから起こし、末尾にカスタムを置く', () => {
	const field = createSections(createPopupStrings('ja')).flatMap((section) => section.fields).find((one) => one.key === 'prefetch');
	assert.deepEqual(field.options.map((option) => option.value), [...PREFETCH_CHOICES.map(String), PREFETCH_CUSTOM]);
	for (const option of field.options) {
		assert.ok(option.label.length > 0 && option.description.length > 0, `${option.value} の文言が無い`);
	}
});

test('ビュワーの見出しに、ビュワーを使う画面のスイッチが 3 つ並ぶ', () => {
	const { root, changes } = build();
	for (const key of ['viewerOnUser', 'viewerOnHome', 'viewerOnSearch']) {
		const input = findRole(root, key);
		assert.equal(input.getAttribute('role'), 'switch', key);
		assert.equal(input.checked, true, key);
	}
	const home = findRole(root, 'viewerOnHome');
	home.checked = false;
	home.dispatch('change');
	assert.deepEqual(changes, [{ viewerOnHome: false }]);
});

test('設定タブの見出しは ビュワー / 画像 / ユーザーページ / 操作 / 自動送り の順に並ぶ', () => {
	const { root } = build();
	const headings = collect(findRole(root, 'panel-settings'), 'h2');
	assert.deepEqual(headings.map((heading) => heading.textContent), ['ビュワー', '画像', 'ユーザーページ', '操作', '自動送り']);
});

test('設定画面の見出し行にはタイトルとテーマの切り替えボタンが並ぶ', () => {
	// ボタンの data-role は設定キー (popupTheme)。app.js が保存の失敗後にこの値でフォーカスを戻す
	const { root } = build();
	assert.equal(collect(root, 'h1')[0].textContent, 'XViewer for Pixiv');
	assert.equal(findRole(root, 'popupTheme').tag, 'button');
});

test('チェックボックスは設定値で初期化される', () => {
	const { root } = build({ settings: { enabled: false, showSidebar: true, closeOnBackdrop: false } });
	assert.equal(findRole(root, 'enabled').checked, false);
	assert.equal(findRole(root, 'showSidebar').checked, true);
	assert.equal(findRole(root, 'closeOnBackdrop').checked, false);
});

test('ピックアップ非表示は既定でオフ、切り替えると onChange に届く', () => {
	// 既定がオンだと、入れた覚えのない人の画面から欄が消える
	const { root, changes } = build();
	const input = findRole(root, 'hidePickup');
	assert.equal(input.checked, false);
	input.checked = true;
	input.dispatch('change');
	assert.deepEqual(changes, [{ hidePickup: true }]);
});

test('前後の作品も先読みは既定でオフ、切り替えると onChange に届く', () => {
	const { root, changes } = build();
	const input = findRole(root, 'prefetchNeighbor');
	assert.equal(input.checked, false);
	input.checked = true;
	input.dispatch('change');
	assert.deepEqual(changes, [{ prefetchNeighbor: true }]);
});

test('チェックボックスを変えると そのキーで onChange に届く', () => {
	const { root, changes } = build({ settings: { enabled: true } });
	const input = findRole(root, 'enabled');
	input.checked = false;
	input.dispatch('change');
	assert.deepEqual(changes, [{ enabled: false }]);
});

test('チェックボックスはスイッチとして読み上げられる', () => {
	const { root } = build({ settings: { enabled: true } });
	// 見た目を pixiv 本体のスイッチに合わせてあるので、役割も switch で伝える
	assert.equal(findRole(root, 'enabled').getAttribute('role'), 'switch');
});

test('セレクトは設定値で初期化される', () => {
	const { root } = build({ settings: { imageQuality: 'original', gridTabSkip: 'none', prefetch: 1 } });
	assert.equal(findRole(root, 'imageQuality').value, 'original');
	assert.equal(findRole(root, 'gridTabSkip').value, 'none');
	assert.equal(findRole(root, 'prefetch').value, '1');
});

test('サイドバーのスクロールは選んだ値が onChange に届く', () => {
	const { root, changes } = build({ settings: { sidebarScroll: 'comments' } });
	const select = findRole(root, 'sidebarScroll');
	assert.equal(select.value, 'comments');
	select.value = 'whole';
	select.dispatch('change');
	assert.deepEqual(changes, [{ sidebarScroll: 'whole' }]);
});

test('先読みの変更は数値で onChange に届く', () => {
	// select の値は文字列。保存は数値で持つので、ここで戻さないと次回の読み込みで既定へ落ちる
	const { root, changes } = build();
	const select = findRole(root, 'prefetch');
	select.value = '0';
	select.dispatch('change');
	assert.deepEqual(changes, [{ prefetch: 0 }]);
});

test('選択肢に無い値が来たら既定へ倒して描く', () => {
	const { root } = build({ settings: { imageQuality: 'こわれた', prefetch: 99 } });
	assert.equal(findRole(root, 'imageQuality').value, SETTINGS_DEFAULTS.imageQuality);
	assert.equal(findRole(root, 'prefetch').value, String(SETTINGS_DEFAULTS.prefetch));
});

test('保存値が light なら data-theme は light になる', () => {
	const { doc } = build({ settings: { popupTheme: POPUP_THEMES.LIGHT } });
	assert.equal(doc.documentElement.dataset.theme, 'light');
});

test('保存値が system のときは OS の設定に従う', () => {
	const light = build({ settings: { popupTheme: POPUP_THEMES.SYSTEM }, prefersLight: true });
	assert.equal(light.doc.documentElement.dataset.theme, 'light');
	const dark = build({ settings: { popupTheme: POPUP_THEMES.SYSTEM }, prefersLight: false });
	assert.equal(dark.doc.documentElement.dataset.theme, 'dark');
});

test('保存値が壊れていてもダークで描ける', () => {
	const { doc } = build({ settings: { popupTheme: 'むらさき' } });
	assert.equal(doc.documentElement.dataset.theme, 'dark');
});

test('テーマのボタンは押すと何になるかを示す', () => {
	// ダーク表示中は「ライトにする」= 太陽。今の状態は画面の配色そのものが伝えている
	const { root } = build({ settings: { popupTheme: POPUP_THEMES.DARK } });
	const button = findRole(root, 'popupTheme');
	assert.equal(iconName(button.children[0]), 'lightMode');
	assert.equal(button.getAttribute('aria-label'), 'ライトモードに切り替える');
});

test('テーマのボタンを押すと配色とアイコンが入れ替わる', () => {
	const { doc, root } = build({ settings: { popupTheme: POPUP_THEMES.DARK } });
	const button = findRole(root, 'popupTheme');
	button.dispatch('click');
	assert.equal(doc.documentElement.dataset.theme, 'light');
	assert.equal(iconName(button.children[0]), 'darkMode');
	assert.equal(button.getAttribute('aria-label'), 'ダークモードに切り替える');
	button.dispatch('click');
	assert.equal(doc.documentElement.dataset.theme, 'dark');
	assert.equal(iconName(button.children[0]), 'lightMode');
});

test('テーマのボタンを押すと popupTheme が onChange に届く', () => {
	const { root, changes } = build({ settings: { popupTheme: POPUP_THEMES.DARK } });
	findRole(root, 'popupTheme').dispatch('click');
	assert.deepEqual(changes, [{ popupTheme: POPUP_THEMES.LIGHT }]);
});

test('system から切り替えると、今見えている配色の逆が保存される', () => {
	// OS がライトなら画面はライト。押したときに保存すべきはダーク
	const { root, changes } = build({ settings: { popupTheme: POPUP_THEMES.SYSTEM }, prefersLight: true });
	findRole(root, 'popupTheme').dispatch('click');
	assert.deepEqual(changes, [{ popupTheme: POPUP_THEMES.DARK }]);
});

test('初期化のボタンを押すと確認の行に置き換わる', () => {
	const { root } = build();
	findRole(root, 'reset').dispatch('click');
	assert.ok(findRole(root, 'reset-confirmation'));
	assert.equal(findRole(root, 'reset'), null);
	assert.equal(findRole(root, 'reset-cancel').textContent, 'やめる');
	assert.equal(findRole(root, 'reset-confirm').textContent, '初期化する');
});

test('確認の行ではフォーカスが やめる に当たる', () => {
	// 連打で 2 回目の入力が「初期化する」に落ちないようにする
	const { root } = build();
	findRole(root, 'reset').dispatch('click');
	assert.equal(findRole(root, 'reset-cancel').focused, true);
});

test('やめるを押すと元のボタンへ戻る', () => {
	const { root, resets } = build();
	findRole(root, 'reset').dispatch('click');
	findRole(root, 'reset-cancel').dispatch('click');
	assert.ok(findRole(root, 'reset'));
	assert.equal(findRole(root, 'reset-confirmation'), null);
	assert.equal(resets(), 0);
});

test('Escape で確認の行を取り消す', () => {
	const { root } = build();
	findRole(root, 'reset').dispatch('click');
	let prevented = false;
	findRole(root, 'reset-confirmation').dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.ok(findRole(root, 'reset'));
});

test('初期化するを押すと onReset が呼ばれる', () => {
	const { root, resets } = build();
	findRole(root, 'reset').dispatch('click');
	findRole(root, 'reset-confirm').dispatch('click');
	assert.equal(resets(), 1);
});

test('初期化するを素早く 2 回押しても onReset は 1 回だけ', () => {
	// 描き直しが済むまで確認の行は残る。2 回目で初期化の書き込みをもう 1 回走らせない
	const { root, resets } = build();
	findRole(root, 'reset').dispatch('click');
	const confirm = findRole(root, 'reset-confirm');
	confirm.dispatch('click');
	confirm.dispatch('click');
	assert.equal(resets(), 1);
});

test('1 回だけの制限は確認の行ごとで、開き直した行ではまた初期化できる', () => {
	const { root, resets } = build();
	findRole(root, 'reset').dispatch('click');
	findRole(root, 'reset-confirm').dispatch('click');
	findRole(root, 'reset-cancel').dispatch('click');
	findRole(root, 'reset').dispatch('click');
	findRole(root, 'reset-confirm').dispatch('click');
	assert.equal(resets(), 2);
});

test('選択肢を装飾できる環境では説明を選択肢の中へ入れる', () => {
	const { root } = build({ rich: true, settings: { imageQuality: 'regular' } });
	const select = findRole(root, 'imageQuality');
	const options = select.children.filter((child) => child.tag === 'option');
	assert.equal(options.length, 2);
	assert.equal(findRole(options[0], 'option-label').textContent, '標準 (長辺 1200px)');
	assert.ok(findRole(options[0], 'option-hint').textContent.length > 0);
	// 閉じた状態を自前で描くための入れ物
	assert.ok(select.children.some((child) => child.tag === 'button'));
});

test('装飾に対応しない環境では素の選択肢にして、説明をセレクトの下に出す', () => {
	const { root } = build({ rich: false, settings: { imageQuality: 'regular' } });
	const select = findRole(root, 'imageQuality');
	const options = select.children.filter((child) => child.tag === 'option');
	assert.equal(options.length, 2);
	assert.equal(options[0].textContent, '標準 (長辺 1200px)');
	assert.equal(findRole(options[0], 'option-label'), null);
	assert.ok(findRole(root, 'imageQuality-hint').textContent.length > 0);
});

test('装飾に対応しない環境では、下の説明が選び直しに追従する', () => {
	// 説明を固定にすると、選び直したときに手元の説明と実際の挙動が食い違う
	const { root } = build({ rich: false, settings: { imageQuality: 'regular' } });
	const select = findRole(root, 'imageQuality');
	const before = findRole(root, 'imageQuality-hint').textContent;
	select.value = 'original';
	select.dispatch('change');
	assert.notEqual(findRole(root, 'imageQuality-hint').textContent, before);
});

test('フィールド全体の説明は装飾の可否によらず出す', () => {
	for (const rich of [true, false]) {
		const { root } = build({ rich });
		assert.ok(findRole(root, 'imageQuality-description').textContent.length > 0, `rich=${rich}`);
	}
});

test('スイッチとセレクトは aria-describedby で説明文と結び付く', () => {
	// 読み上げ環境ではラベルしか聞こえず、説明文が届かない
	const { root } = build({ rich: true });
	const toggle = findRole(root, 'enabled');
	assert.equal(toggle.getAttribute('aria-describedby'), findRole(root, 'enabled-description').attributes.id);
	const select = findRole(root, 'imageQuality');
	assert.equal(select.getAttribute('aria-describedby'), findRole(root, 'imageQuality-description').attributes.id);
});

test('装飾に対応しない環境では、下の説明もセレクトの aria-describedby に入る', () => {
	const { root } = build({ rich: false });
	const select = findRole(root, 'imageQuality');
	const ids = select.getAttribute('aria-describedby').split(' ');
	assert.deepEqual(ids, [findRole(root, 'imageQuality-description').attributes.id, findRole(root, 'imageQuality-hint').attributes.id]);
});

test('セレクトの名前は見出し (h3) から aria-labelledby で引く', () => {
	// 見出しは label ではないので、結び付けないと読み上げに名前が無い。文言を二重に持たない
	const { root } = build();
	const select = findRole(root, 'imageQuality');
	const heading = collect(root, 'h3').find((one) => one.textContent === '画像の解像度');
	assert.equal(select.getAttribute('aria-labelledby'), heading.attributes.id);
	assert.equal(select.getAttribute('aria-label'), null);
});

test('notice を渡すと読み上げに届く一行が出る', () => {
	const { root } = build({ notice: '保存できませんでした' });
	const notice = findRole(root, 'notice');
	assert.equal(notice.textContent, '保存できませんでした');
	assert.equal(notice.getAttribute('role'), 'alert');
});

test('notice が無ければ一行は出さない', () => {
	const { root } = build();
	assert.equal(findRole(root, 'notice'), null);
});

test('非公式である旨の断りを必ず出す', () => {
	const { root } = build();
	const disclaimer = findRole(root, 'disclaimer');
	// pixiv の商標ガイドラインが求める 2 つの表記が両方揃っていること
	assert.match(disclaimer.textContent, /非公式/);
	assert.match(disclaimer.textContent, /作成・配布するものではありません/);
});

/* --- タブ ------------------------------------------------------------- */

test('タブは 設定 / 詳細設定 / ライセンス の 3 つ', () => {
	const { root } = build();
	const tabs = collect(root, 'button').filter((button) => button.getAttribute('role') === 'tab');
	assert.deepEqual(tabs.map((tab) => tab.textContent), ['設定', '詳細設定', 'ライセンス']);
});

test('開いた直後は設定タブが選ばれている', () => {
	const { root } = build();
	assert.equal(findRole(root, 'tab-settings').getAttribute('aria-selected'), 'true');
	assert.equal(findRole(root, 'tab-license').getAttribute('aria-selected'), 'false');
	assert.equal(findRole(root, 'panel-settings').hidden, false);
	assert.equal(findRole(root, 'panel-advanced').hidden, true);
	assert.equal(findRole(root, 'panel-license').hidden, true);
});

test('タブを押すと選択とパネルの表示が入れ替わる', () => {
	const { root } = build();
	findRole(root, 'tab-license').dispatch('click');
	assert.equal(findRole(root, 'tab-settings').getAttribute('aria-selected'), 'false');
	assert.equal(findRole(root, 'tab-license').getAttribute('aria-selected'), 'true');
	assert.equal(findRole(root, 'panel-settings').hidden, true);
	assert.equal(findRole(root, 'panel-license').hidden, false);
});

test('タブは aria-controls で自分のパネルを指す', () => {
	const { root } = build();
	for (const id of ['settings', 'advanced', 'license']) {
		const panelId = findRole(root, `panel-${id}`).attributes.id;
		assert.ok(panelId, `panel-${id} に id が無い`);
		assert.equal(findRole(root, `tab-${id}`).getAttribute('aria-controls'), panelId);
	}
});

test('Tab キーで止まるのは選択中のタブだけ', () => {
	// roving tabindex。並んだタブを順に踏まずにパネル本体へ入れるようにする
	const { root } = build();
	assert.equal(findRole(root, 'tab-settings').getAttribute('tabindex'), '0');
	assert.equal(findRole(root, 'tab-advanced').getAttribute('tabindex'), '-1');
	assert.equal(findRole(root, 'tab-license').getAttribute('tabindex'), '-1');
});

test('右キーで次のタブへ移り、フォーカスも付いてくる', () => {
	const { root } = build();
	findRole(root, 'tabs').dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
	assert.equal(findRole(root, 'tab-advanced').getAttribute('aria-selected'), 'true');
	assert.equal(findRole(root, 'tab-advanced').focused, true);
	findRole(root, 'tabs').dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
	assert.equal(findRole(root, 'tab-license').getAttribute('aria-selected'), 'true');
});

test('左キーは端で止まらず反対の端へ回る', () => {
	const { root } = build();
	findRole(root, 'tabs').dispatch('keydown', { key: 'ArrowLeft', preventDefault() {} });
	assert.equal(findRole(root, 'tab-license').getAttribute('aria-selected'), 'true');
});

test('Home と End で端のタブへ飛ぶ', () => {
	const { root } = build();
	findRole(root, 'tabs').dispatch('keydown', { key: 'End', preventDefault() {} });
	assert.equal(findRole(root, 'tab-license').getAttribute('aria-selected'), 'true');
	findRole(root, 'tabs').dispatch('keydown', { key: 'Home', preventDefault() {} });
	assert.equal(findRole(root, 'tab-settings').getAttribute('aria-selected'), 'true');
});

test('タブに関係ないキーは握りつぶさない', () => {
	const { root } = build();
	let prevented = false;
	findRole(root, 'tabs').dispatch('keydown', { key: 'a', preventDefault() { prevented = true; } });
	assert.equal(prevented, false);
	assert.equal(findRole(root, 'tab-settings').getAttribute('aria-selected'), 'true');
});

test('initialTab を渡すとそのタブが開いた状態で描く', () => {
	// 描き直しのたびに先頭へ戻ると、ライセンスを読んでいる途中で操作が続けられない
	const { root, screen } = build({ initialTab: 'license' });
	assert.equal(findRole(root, 'tab-license').getAttribute('aria-selected'), 'true');
	assert.equal(findRole(root, 'panel-settings').hidden, true);
	assert.equal(screen.currentTab(), 'license');
});

test('initialTab が無い・知らない id なら先頭のタブを開く', () => {
	assert.equal(build().screen.currentTab(), 'settings');
	assert.equal(build({ initialTab: 'unknown' }).screen.currentTab(), 'settings');
});

test('currentTab は切り替えに追従する', () => {
	const { root, screen } = build();
	findRole(root, 'tab-license').dispatch('click');
	assert.equal(screen.currentTab(), 'license');
});

test('パネル自身の tabindex は操作部品を持たないパネルだけ', () => {
	// 設定タブに付けると Tab の停止が 1 つ増え、最初のスイッチへ行くのに 1 回多く押す
	const { root } = build();
	assert.equal(findRole(root, 'panel-license').getAttribute('tabindex'), '0');
	assert.equal(findRole(root, 'panel-advanced').getAttribute('tabindex'), null);
	assert.equal(findRole(root, 'panel-settings').getAttribute('tabindex'), null);
});

test('タブの選択状態はクラスではなく aria-selected だけで持つ', () => {
	const { root } = build();
	findRole(root, 'tab-license').dispatch('click');
	for (const id of ['settings', 'advanced', 'license']) {
		assert.equal(findRole(root, `tab-${id}`).className, 'tab');
	}
});

test('タブを往復しても設定タブの状態は失われない', () => {
	// 切り替えで描き直していたら、確認の行もチェックの状態も消える
	const { root } = build({ settings: { enabled: false } });
	findRole(root, 'reset').dispatch('click');
	findRole(root, 'tab-license').dispatch('click');
	findRole(root, 'tab-settings').dispatch('click');
	assert.ok(findRole(root, 'reset-confirmation'), '確認の行が消えている');
	assert.equal(findRole(root, 'enabled').checked, false);
});

/* --- 詳細設定タブ ----------------------------------------------------- */

test('詳細設定タブの見出しは ビュワー / 操作 / 自動送り / コメント の順に並ぶ', () => {
	const { root } = build({ initialTab: 'advanced' });
	const headings = collect(findRole(root, 'panel-advanced'), 'h2');
	assert.deepEqual(headings.map((heading) => heading.textContent), ['ビュワー', '操作', '自動送り', 'コメント']);
});

test('数値の段階の選択肢は既定の値にだけ印が付く', () => {
	const fields = createAdvancedSections(createPopupStrings('ja')).flatMap((section) => section.fields);
	for (const field of fields.filter((one) => one.kind === 'choice' && !one.reveal)) {
		const marked = field.options.filter((option) => option.label.endsWith('(既定)'));
		assert.equal(marked.length, 1, `${field.key} の既定の印が 1 つではない`);
		assert.equal(marked[0].value, String(SETTINGS_DEFAULTS[field.key]), field.key);
	}
});

test('背景の濃さとクリック領域は「既定 / カスタム」から選び、カスタムのときだけレンジを出す', () => {
	const fields = createAdvancedSections(createPopupStrings('ja')).flatMap((section) => section.fields);
	const backdrop = fields.find((one) => one.key === 'backdropMode');
	assert.deepEqual(backdrop.options.map((option) => option.label), ['テーマに合わせる (既定)', 'カスタム']);
	assert.ok(backdrop.options[0].description.length > 0);
	assert.deepEqual(backdrop.reveal.fields.map((one) => [one.min, one.max, one.step]), [[0, 100, 10]]);
	const zoneRanges = { navZoneMode: ['navZoneSize', 'navZoneSizeVertical'], zoomZoneMode: ['zoomZoneSize'] };
	for (const [key, rangeKeys] of Object.entries(zoneRanges)) {
		const field = fields.find((one) => one.key === key);
		assert.deepEqual(field.options.map((option) => option.label), ['25% (既定)', 'カスタム'], key);
		assert.deepEqual(field.reveal.fields.map((one) => one.key), rangeKeys, key);
		for (const range of field.reveal.fields) {
			assert.deepEqual([range.min, range.max, range.step], [5, 35, 5], range.key);
			assert.deepEqual([...range.scale], [5, 10, 15, 20, 25, 30, 35], range.key);
		}
	}
	const { root } = build({ settings: { backdropMode: 'theme' } });
	const field = findRole(root, 'backdropOpacity-field');
	assert.equal(field.hidden, true);
	const select = findRole(root, 'backdropMode');
	select.value = 'custom';
	select.dispatch('change');
	assert.equal(field.hidden, false);
});

test('先読みのレンジの目盛りは 1 / 5 / 10 / 15 / 20、背景の濃さは 20% ごと', () => {
	const { root } = build({ settings: { prefetch: PREFETCH_CUSTOM, backdropMode: 'custom' } });
	const ticks = (key) => findRole(root, `${key}-field`).children.find((child) => child.className === 'range-scale').children;
	assert.deepEqual(ticks('prefetchCustom').map((tick) => tick.textContent), ['1', '5', '10', '15', '20']);
	assert.deepEqual(ticks('backdropOpacity').map((tick) => tick.textContent), ['0%', '20%', '40%', '60%', '80%', '100%']);
	// 位置は範囲に対する割合 (つまみの幅の差し引きは CSS)
	assert.equal(ticks('prefetchCustom')[1].style.getPropertyValue('--tick'), String(4 / 19));
	assert.equal(ticks('prefetchCustom').at(-1).style.getPropertyValue('--tick'), '1');
});

test('rangeTicks は両端を含め、間に step の倍数を並べる', () => {
	assert.deepEqual([...rangeTicks(1, 20, 5)], [1, 5, 10, 15, 20]);
	assert.deepEqual([...rangeTicks(0, 100, 20)], [0, 20, 40, 60, 80, 100]);
	assert.deepEqual([...rangeTicks(5, 35, 5)], [5, 10, 15, 20, 25, 30, 35]);
});

test('詳細設定の選択の変更は数値で onChange に届く', () => {
	const { root, changes } = build({ initialTab: 'advanced' });
	const select = findRole(root, 'sidebarWidth');
	assert.equal(select.value, String(SETTINGS_DEFAULTS.sidebarWidth));
	select.value = '512';
	select.dispatch('change');
	assert.deepEqual(changes, [{ sidebarWidth: 512 }]);
});

test('説明を持たない選択肢しかない項目は、非対応環境でも説明の行を足さない', () => {
	const { root } = build({ rich: false });
	assert.ok(!findRole(root, 'sidebarWidth-hint'));
	assert.ok(findRole(root, 'prefetch-hint'), '説明のある項目には出す');
});

/* --- 先読みのカスタム ------------------------------------------------- */

test('先読みのレンジはカスタムを選んでいるときだけ出る', () => {
	const off = build({ settings: { prefetch: 1 } });
	assert.equal(findRole(off.root, 'prefetchCustom-field').hidden, true);
	const on = build({ settings: { prefetch: PREFETCH_CUSTOM, prefetchCustom: 6 } });
	const range = findRole(on.root, 'prefetchCustom');
	assert.equal(findRole(on.root, 'prefetchCustom-field').hidden, false);
	assert.equal(range.value, '6');
	assert.equal(range.min, String(PREFETCH_CUSTOM_RANGE.min));
	assert.equal(range.max, String(PREFETCH_CUSTOM_RANGE.max));
	// 今の値 (output) は for でレンジを指す
	assert.equal(findRole(on.root, 'prefetchCustom-value').getAttribute('for'), range.attributes.id);
});

test('カスタムを選ぶと文字列のまま保存し、レンジが現れる。戻すと隠れる', () => {
	// 数値の項目でも 'custom' を Number() すると NaN になり、次回の読み込みで既定へ落ちる
	const { root, changes } = build({ settings: { prefetch: 1 } });
	const select = findRole(root, 'prefetch');
	const wrapper = findRole(root, 'prefetchCustom-field');
	select.value = PREFETCH_CUSTOM;
	select.dispatch('change');
	assert.deepEqual(changes, [{ prefetch: PREFETCH_CUSTOM }]);
	assert.equal(wrapper.hidden, false);
	select.value = '3';
	select.dispatch('change');
	assert.deepEqual(changes.at(-1), { prefetch: 3 });
	assert.equal(wrapper.hidden, true);
});

test('先読みのレンジは 20 枚まで。10 枚以上では値を警告の色にし、下に警告を出す', () => {
	const { root } = build({ settings: { prefetch: PREFETCH_CUSTOM, prefetchCustom: 9 } });
	const range = findRole(root, 'prefetchCustom');
	const output = findRole(root, 'prefetchCustom-value');
	const warning = findRole(root, 'prefetchCustom-warning');
	assert.equal(range.max, '20');
	assert.equal(warning.hidden, true);
	assert.equal(output.className.includes('is-warning'), false);
	assert.equal(range.getAttribute('aria-describedby'), null);
	range.value = '10';
	range.dispatch('input');
	assert.equal(warning.hidden, false, '動かしている間も追従する');
	assert.equal(warning.getAttribute('role'), 'status');
	assert.equal(warning.textContent, createPopupStrings('ja').popup.fields.prefetchCustom.warning);
	assert.equal(output.className.includes('is-warning'), true);
	assert.equal(range.getAttribute('aria-describedby'), 'prefetchCustom-warning');
	range.value = '3';
	range.dispatch('input');
	assert.equal(warning.hidden, true);
	assert.equal(output.className.includes('is-warning'), false);
});

test('保存されていた枚数が 10 以上なら、開いた時点で警告を出す', () => {
	const { root } = build({ settings: { prefetch: PREFETCH_CUSTOM, prefetchCustom: 15 } });
	assert.equal(findRole(root, 'prefetchCustom-warning').hidden, false);
});

test('レンジは動かす間は表示だけを変え、離したときに数値で 1 回保存する', () => {
	const { root, changes } = build({ settings: { prefetch: PREFETCH_CUSTOM, prefetchCustom: 2 } });
	const range = findRole(root, 'prefetchCustom');
	const output = findRole(root, 'prefetchCustom-value');
	assert.equal(output.textContent, '前後 2 枚');
	range.value = '8';
	range.dispatch('input');
	assert.equal(output.textContent, '前後 8 枚');
	assert.equal(range.getAttribute('aria-valuetext'), '前後 8 枚');
	assert.deepEqual(changes, [], '動かしている間は保存しない');
	range.dispatch('change');
	assert.deepEqual(changes, [{ prefetchCustom: 8 }]);
});

/**
 * 透過度のレンジをキーで動かせる状態で popup を組み立てる。
 * @param {object} [settings] 上書きする設定
 * @returns {object} build() の戻り値に、レンジと、キー 1 押し分の操作 press を足したもの
 */
function buildKeyRange(settings = {}) {
	const built = build({ settings: { slideshow: 'work', slideshowControlsTransparency: 40, ...settings } });
	const range = findRole(built.root, 'slideshowControlsTransparency');
	/**
	 * キーを押して値を動かす。(押しっぱなしの繰り返しも 1 回ごとにこの順で届く) keyup は送らない。
	 * @param {number} value 動いた後の値
	 * @param {string} [key] 押したキー
	 * @returns {void}
	 */
	const press = (value, key = 'ArrowRight') => {
		range.dispatch('keydown', { key });
		range.value = String(value);
		range.dispatch('input', { type: 'input' });
		range.dispatch('change', { type: 'change' });
	};
	return { ...built, range, press };
}

test('レンジのキーを押し続けている間は保存せず、離したときに最後の値を 1 回だけ保存する', () => {
	// 繰り返しのたびに保存すると、sync 領域の 1 分あたりの書き込み回数の上限に当たる
	const { root, changes, range, press } = buildKeyRange({ slideshowControlsTransparency: 0 });
	for (let value = 1; value <= 100; value += 1) press(value);
	assert.deepEqual(changes, []);
	assert.equal(findRole(root, 'slideshowControlsTransparency-value').textContent, '100%', '表示は追従する');
	range.dispatch('keyup', { key: 'ArrowRight' });
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 100 }]);
	range.dispatch('blur');
	assert.equal(changes.length, 1, '保存した後の blur では保存し直さない');
});

test('レンジのキーを押している間も、ほかの項目の非活性はすぐに追従する', () => {
	const { root, changes, press } = buildKeyRange({ slideshowControlsTransparency: 1 });
	const blur = findRole(root, 'slideshowControlsBlur');
	press(0, 'ArrowLeft');
	assert.equal(blur.getAttribute('aria-disabled'), 'true');
	press(1);
	assert.equal(blur.getAttribute('aria-disabled'), null);
	assert.deepEqual(changes, []);
});

test('keyup が来ないままフォーカスが外れたら、その時点の値を保存する', () => {
	const { changes, range, press } = buildKeyRange();
	press(41);
	press(42);
	range.dispatch('blur');
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 42 }]);
	range.dispatch('keyup', { key: 'ArrowRight' });
	assert.equal(changes.length, 1);
});

test('レンジのキー以外を押したら、キーを離す前でも保存する', () => {
	// Esc は設定画面ごと閉じるので、keyup も blur も届かないことがある
	const { changes, range, press } = buildKeyRange();
	press(41);
	range.dispatch('keydown', { key: 'Escape' });
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 41 }]);
});

test('レンジのキーを 2 つ重ねて押しても、値が変わった分だけを保存する', () => {
	const { changes, range, press } = buildKeyRange();
	press(41, 'ArrowRight');
	press(51, 'PageUp');
	range.dispatch('keyup', { key: 'ArrowRight' });
	range.dispatch('keyup', { key: 'PageUp' });
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 51 }]);
});

test('レンジのキーで値が変わらなかった・元へ戻ったときは保存しない', () => {
	const { changes, range, press } = buildKeyRange();
	range.dispatch('keydown', { key: 'ArrowRight' });
	range.dispatch('keyup', { key: 'ArrowRight' });
	press(41);
	press(40, 'ArrowLeft');
	range.dispatch('keyup', { key: 'ArrowLeft' });
	assert.deepEqual(changes, []);
	press(41);
	range.dispatch('keyup', { key: 'ArrowRight' });
	press(40, 'ArrowLeft');
	range.dispatch('keyup', { key: 'ArrowLeft' });
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 41 }, { slideshowControlsTransparency: 40 }], '比べる相手は最後に保存した値');
});

test('keyup を取りこぼしていても、マウスで動かした値は離したときに保存する', () => {
	const { changes, range, press } = buildKeyRange();
	press(41);
	range.dispatch('pointerdown', {});
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 41 }]);
	range.value = '70';
	range.dispatch('input', { type: 'input' });
	assert.equal(changes.length, 1);
	range.dispatch('change', { type: 'change' });
	assert.deepEqual(changes.at(-1), { slideshowControlsTransparency: 70 });
	assert.equal(changes.length, 2);
});

test('flush は保留中のレンジの値を保存へ渡し、無ければ何もしない', () => {
	const { changes, screen, press } = buildKeyRange();
	screen.flush();
	assert.deepEqual(changes, []);
	press(41);
	screen.flush();
	screen.flush();
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 41 }]);
});

/* --- 自動送り ------------------------------------------------- */

/**
 * 設定タブの項目を、カスタムの子も含めずキーで探す。
 * @param {string} key 設定キー
 * @returns {object} 項目の定義
 */
function settingsField(key) {
	return createSections(createPopupStrings('ja')).flatMap((section) => section.fields).find((one) => one.key === key);
}

test('自動送りの動きは 使わない / 作品の中だけ / 端で次の作品へ の 3 択', () => {
	const field = settingsField('slideshow');
	assert.equal(field.kind, 'choice');
	assert.deepEqual(field.options.map((option) => option.value), ['off', 'work', 'sequence']);
	const { root } = build();
	assert.equal(findRole(root, 'slideshow').value, 'off');
});

test('自動送りの間隔の選択肢は 2 / 3 / 4 / カスタムで、既定の 3 に印が付く', () => {
	const field = settingsField('slideshowInterval');
	assert.deepEqual(field.options.map((option) => option.value), ['2', '3', '4', 'custom']);
	const labels = Object.fromEntries(field.options.map((option) => [option.value, option.label]));
	assert.equal(labels['3'], createPopupStrings('ja').popup.withDefault('3 秒'));
	assert.equal(labels['2'], '2 秒');
});

test('自動送りのカスタムの間隔は 1〜30 を 0.5 刻みで選び、目盛りは 5 ごと', () => {
	const range = settingsField('slideshowInterval').reveal.fields[0];
	assert.equal(range.key, 'slideshowIntervalCustom');
	assert.deepEqual([range.min, range.max, range.step], [1, 30, 0.5]);
	assert.deepEqual([...range.scale], [1, 5, 10, 15, 20, 25, 30]);
});

test('自動送りの間隔とループは、自動送りが使わないのままだと非活性になる', () => {
	for (const key of ['slideshowInterval', 'slideshowLoop']) {
		const own = settingsField(key).requires.find((one) => one.key === 'slideshow');
		assert.equal(own.off, 'off', key);
	}
});

test('自動送りの間隔の選択は数値で、カスタムは文字列のまま保存する', () => {
	const { root, changes } = build({ settings: { slideshow: 'work', slideshowInterval: 2 } });
	const select = findRole(root, 'slideshowInterval');
	select.value = '3';
	select.dispatch('change');
	select.value = 'custom';
	select.dispatch('change');
	assert.deepEqual(changes, [{ slideshowInterval: 3 }, { slideshowInterval: 'custom' }]);
});

test('自動送りのカスタムの間隔のレンジを動かすと、小数のまま保存する', () => {
	const { root, changes } = build({ settings: { slideshow: 'work', slideshowInterval: 'custom' } });
	const range = findRole(root, 'slideshowIntervalCustom');
	range.value = '12.5';
	range.dispatch('input');
	range.dispatch('change');
	assert.deepEqual(changes, [{ slideshowIntervalCustom: 12.5 }]);
});

test('操作バーの透過度とぼかしは詳細設定タブにレンジで並び、説明が読み上げに結び付く', () => {
	const { root, changes } = build({ settings: { slideshow: 'work', slideshowControlsTransparency: 40 } });
	const transparency = findRole(root, 'slideshowControlsTransparency');
	assert.equal(transparency.type, 'range');
	assert.deepEqual([transparency.min, transparency.max, transparency.step, transparency.value], ['0', '100', '1', '40']);
	assert.equal(findRole(root, 'slideshowButtonsTransparency').step, '1');
	assert.ok(transparency.getAttribute('aria-describedby').includes('slideshowControlsTransparency'));
	assert.equal(findRole(root, 'slideshowControlsTransparency-value').textContent, '40%');
	transparency.value = '55';
	transparency.dispatch('change');
	const blur = findRole(root, 'slideshowControlsBlur');
	blur.value = '6';
	blur.dispatch('input');
	assert.equal(findRole(root, 'slideshowControlsBlur-value').textContent, '6px');
	blur.dispatch('change');
	assert.deepEqual(changes, [{ slideshowControlsTransparency: 55 }, { slideshowControlsBlur: 6 }]);
});

test('ぼかしは透過度が 0% の間は非活性で、透過度を上げると使える', () => {
	const { root } = build({ settings: { slideshow: 'work' } });
	const blur = findRole(root, 'slideshowControlsBlur');
	assert.equal(blur.getAttribute('aria-disabled'), 'true');
	blur.dispatch('pointerdown', { preventDefault() {} });
	assert.equal(findRole(root, 'slideshowControlsBlur-lock').textContent, '「操作バーの背景の透過度」で「0%」以外を選んでください。');
	const transparency = findRole(root, 'slideshowControlsTransparency');
	transparency.value = '5';
	transparency.dispatch('change');
	assert.equal(blur.getAttribute('aria-disabled'), null);
	// ボタンのぼかしは操作バーではなくボタンの透過度に従う
	const buttonBlur = findRole(root, 'slideshowButtonsBlur');
	assert.equal(buttonBlur.getAttribute('aria-disabled'), 'true');
	const buttonTransparency = findRole(root, 'slideshowButtonsTransparency');
	buttonTransparency.value = '30';
	buttonTransparency.dispatch('change');
	assert.equal(buttonBlur.getAttribute('aria-disabled'), null);
});

test('操作バーを隠すまでの時間は既定 / 常に表示 / カスタムで、カスタムのときだけ 0〜10 秒のレンジを出す', () => {
	const { root, changes } = build({ settings: { slideshow: 'work' } });
	const select = findRole(root, 'slideshowControlsHide');
	const range = findRole(root, 'slideshowControlsHideSeconds');
	const field = findRole(root, 'slideshowControlsHideSeconds-field');
	assert.equal(select.value, 'default');
	assert.equal(field.hidden, true);
	select.value = 'always';
	select.dispatch('change');
	assert.equal(field.hidden, true);
	select.value = 'custom';
	select.dispatch('change');
	assert.equal(field.hidden, false);
	assert.deepEqual([range.min, range.max, range.step, range.value], ['0', '10', '0.5', '3']);
	assert.deepEqual(changes, [{ slideshowControlsHide: 'always' }, { slideshowControlsHide: 'custom' }]);
});

test('操作バーの設定は、自動送りが使わないのままだと非活性になる', () => {
	const { root } = build();
	for (const key of ['slideshowControlsTransparency', 'slideshowControlsBlur', 'slideshowButtonsTransparency', 'slideshowButtonsBlur', 'slideshowControlsHide']) {
		assert.equal(findRole(root, key).getAttribute('aria-disabled'), 'true', key);
	}
});

test('詳細設定タブの文言は全言語にある', () => {
	for (const lang of SUPPORTED_LANGUAGES) {
		assert.ok(createPopupStrings(lang).popup.tabs.advanced.length > 0, `${lang} のタブ名が無い`);
	}
});

/* --- ライセンスタブ ---------------------------------------------------- */

test('ライセンスタブに第三者の成果物が並ぶ', () => {
	const { root } = build();
	const text = findRole(root, 'panel-license').textContent;
	for (const item of THIRD_PARTY) {
		assert.ok(text.includes(item.name), `${item.name} が無い`);
		assert.ok(text.includes(item.license), `${item.name} のライセンス名が無い`);
		assert.ok(text.includes(item.copyright), `${item.name} の権利者が無い`);
	}
});

test('第三者の成果物のライセンス名は本文へのリンクになっている', () => {
	// CC BY 4.0 の 3(a)(1)(C) 項はライセンスの URI (かハイパーリンク) の表示を求める
	const { root } = build();
	const links = collect(findRole(root, 'panel-license'), 'a');
	for (const item of THIRD_PARTY) {
		const link = links.find((candidate) => candidate.href === item.licenseUrl);
		assert.ok(link, `${item.name} のライセンス本文へのリンクが無い`);
		assert.equal(link.textContent, item.license);
	}
});

test('ライセンスタブにこの拡張自身のライセンスも出す', () => {
	const { root } = build();
	const text = findRole(root, 'panel-license').textContent;
	assert.ok(text.includes(PROJECT_LICENSE.name));
	assert.ok(text.includes(PROJECT_LICENSE.copyright));
});

test('免責の本文はライセンスタブにある', () => {
	const { root } = build();
	assert.ok(findRole(findRole(root, 'panel-license'), 'disclaimer'), '免責がライセンスタブの外にある');
});

test('設定タブの末尾には非公式である旨の 1 行が残る', () => {
	// タブを切り替えない利用者にも、非公式であることだけは届かせる
	const { root } = build();
	const brief = findRole(findRole(root, 'panel-settings'), 'disclaimer-brief');
	assert.ok(brief, '設定タブに 1 行が無い');
	assert.match(brief.textContent, /非公式/);
});

test('外部リンクは新しいタブで開き、参照元を渡さない', () => {
	const { root } = build();
	const links = collect(findRole(root, 'panel-license'), 'a');
	assert.ok(links.length > 0, 'リンクが 1 つも無い');
	for (const link of links) {
		assert.equal(link.getAttribute('target'), '_blank');
		assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
	}
});

test('描き直しても前の中身は残らない', () => {
	const { doc, root } = build();
	const before = collect(root, 'h2').length;
	renderPopup({ doc, root, settings: { ...SETTINGS_DEFAULTS }, strings: createPopupStrings('ja'), onChange() {}, onReset() {} });
	assert.equal(collect(root, 'h2').length, before);
});

test('resolveTheme は明示の選択を OS の設定より優先する', () => {
	const win = { matchMedia: () => ({ matches: true }) };
	assert.equal(resolveTheme(POPUP_THEMES.DARK, win), POPUP_THEMES.DARK);
	assert.equal(resolveTheme(POPUP_THEMES.LIGHT, { matchMedia: () => ({ matches: false }) }), POPUP_THEMES.LIGHT);
	assert.equal(resolveTheme(POPUP_THEMES.SYSTEM, win), POPUP_THEMES.LIGHT);
});

test('resolveTheme は matchMedia が無くてもダークを返す', () => {
	assert.equal(resolveTheme(POPUP_THEMES.SYSTEM, undefined), POPUP_THEMES.DARK);
	assert.equal(resolveTheme(POPUP_THEMES.SYSTEM, {}), POPUP_THEMES.DARK);
});

/* --- 英語のカタログ ----------------------------------------------------- */

test('英語のカタログで設定画面が英語になる', () => {
	const { root } = build({ strings: createPopupStrings('en') });
	assert.match(root.textContent, /Use the viewer/);
	assert.match(root.textContent, /Reset settings/);
	assert.match(root.textContent, /Licenses/);
	assert.match(root.textContent, /Settings/);
	assert.match(root.textContent, /Disclaimer/);
});

/* --- 親子と非活性 ---------------------------------------------------- */

/**
 * 項目の入れ物 (data-role の要素の親を上った .field) を探す。
 * @param {object} element 項目の中の要素
 * @returns {object} .field の要素
 */
function fieldOf(element) {
	let node = element;
	while (node && !String(node.className).split(' ').includes('field')) node = node.parent;
	return node;
}

test('ビュワーを使う画面の 3 つは「ビュワーを使う」の子として字下げした箱の中に並ぶ', () => {
	const { root } = build();
	const parent = fieldOf(findRole(root, 'enabled'));
	const box = parent.children.find((child) => child.className === 'field-children');
	assert.ok(box, '子の箱が無い');
	for (const key of ['viewerOnUser', 'viewerOnHome', 'viewerOnSearch']) {
		assert.equal(fieldOf(findRole(root, key)).parent, box, key);
	}
	// サイドバーのスクロールも「サイドバーを表示する」の子
	const sidebar = fieldOf(findRole(root, 'showSidebar'));
	assert.equal(fieldOf(findRole(root, 'sidebarScroll')).parent.parent, sidebar);
});

test('「ビュワーを使う」がオフなら子は非活性になり、押すと親をオンにするよう警告し、保存しない', () => {
	const { root, changes } = build({ settings: { enabled: false } });
	const home = findRole(root, 'viewerOnHome');
	assert.equal(home.getAttribute('aria-disabled'), 'true');
	assert.ok(fieldOf(home).className.includes('is-locked'));
	const warning = findRole(root, 'viewerOnHome-lock');
	assert.equal(warning.hidden, true);
	let prevented = false;
	home.dispatch('click', { preventDefault() { prevented = true; } });
	assert.equal(prevented, true, 'スイッチを切り替えさせない');
	assert.equal(warning.hidden, false);
	assert.equal(warning.textContent, '「ビュワーを使う」をオンにしてください。');
	assert.equal(warning.getAttribute('role'), 'status');
	assert.ok(home.getAttribute('aria-describedby').includes('viewerOnHome-lock'));
	// 止めきれずに change が来ても保存しない
	home.dispatch('change');
	assert.deepEqual(changes, []);
});

test('非活性の項目の警告は一定時間で消え、aria-describedby からも外れる', () => {
	const { root, timers } = build({ settings: { enabled: false } });
	const home = findRole(root, 'viewerOnHome');
	const warning = findRole(root, 'viewerOnHome-lock');
	home.dispatch('click', { preventDefault() {} });
	assert.equal(warning.hidden, false);
	assert.deepEqual(timers.pending().map(({ ms }) => ms), [LOCK_WARNING_MS]);
	// 続けて押したら消すまでの時間を延ばす (前の計時は捨てる)
	home.dispatch('click', { preventDefault() {} });
	assert.equal(timers.pending().length, 1);
	timers.fire();
	assert.equal(warning.hidden, true);
	assert.equal(warning.textContent, '');
	assert.ok(!(home.getAttribute('aria-describedby') ?? '').includes('viewerOnHome-lock'));
	assert.equal(home.getAttribute('aria-disabled'), 'true', '非活性のまま');
});

test('親をオンにするとその場で子が活性に戻り、警告も消える', () => {
	const { root, changes } = build({ settings: { enabled: false } });
	const user = findRole(root, 'viewerOnUser');
	user.dispatch('click', { preventDefault() {} });
	const enabled = findRole(root, 'enabled');
	enabled.checked = true;
	enabled.dispatch('change');
	assert.equal(user.getAttribute('aria-disabled'), null);
	assert.equal(findRole(root, 'viewerOnUser-lock').hidden, true);
	user.checked = false;
	user.dispatch('change');
	assert.deepEqual(changes, [{ enabled: true }, { viewerOnUser: false }]);
});

test('「サイドバーを表示する」がオフならサイドバーのスクロールと、詳細設定のサイドバー・コメントの項目が非活性', () => {
	const { root, changes } = build({ settings: { showSidebar: false } });
	for (const key of ['sidebarScroll', 'sidebarWidth', 'sidebarDrawerMax', 'commentPageSize']) {
		assert.equal(findRole(root, key).getAttribute('aria-disabled'), 'true', key);
	}
	const select = findRole(root, 'sidebarWidth');
	let prevented = false;
	select.dispatch('mousedown', { preventDefault() { prevented = true; } });
	assert.equal(prevented, true, '選択肢を開かせない');
	assert.equal(findRole(root, 'sidebarWidth-lock').textContent, '「サイドバーを表示する」をオンにしてください。');
	// 値が変わってしまっても戻して保存しない
	select.value = '512';
	select.dispatch('change');
	assert.equal(select.value, String(SETTINGS_DEFAULTS.sidebarWidth));
	assert.deepEqual(changes, []);
});

test('画面端のクリック領域は「使わない」のとき、原寸表示のクリック領域は「クリックで原寸表示」がオフのとき非活性 (レンジも)', () => {
	const { root } = build({ settings: { navZones: 'off', navZoneMode: 'custom', clickZoom: false, zoomZoneMode: 'custom' } });
	for (const key of ['navZoneMode', 'navZoneSize', 'navZoneSizeVertical', 'zoomZoneMode', 'zoomZoneSize']) {
		assert.equal(findRole(root, key).getAttribute('aria-disabled'), 'true', key);
	}
	findRole(root, 'navZoneSize').dispatch('pointerdown', { preventDefault() {} });
	assert.equal(findRole(root, 'navZoneSize-lock').textContent, '「画面端のクリックで送る」で「使わない」以外を選んでください。');
	findRole(root, 'zoomZoneMode').dispatch('keydown', { key: 'ArrowDown', preventDefault() {} });
	assert.equal(findRole(root, 'zoomZoneMode-lock').textContent, '「クリックで原寸表示」をオンにしてください。');
	// 親を選び直すと活性に戻る
	const navZones = findRole(root, 'navZones');
	navZones.value = 'horizontal';
	navZones.dispatch('change');
	assert.equal(findRole(root, 'navZoneMode').getAttribute('aria-disabled'), null);
	assert.equal(findRole(root, 'navZoneSize').getAttribute('aria-disabled'), null);
});

test('画面端のクリック領域の幅は、左右と上下のレンジを別々に出し、使わない向きのレンジだけ非活性にする', () => {
	const { root, changes } = build({ settings: { navZones: 'horizontal', navZoneMode: 'custom', navZoneSize: 10, navZoneSizeVertical: 30 } });
	assert.equal(find(findRole(root, 'navZoneSize-field'), '.label').textContent, '左右の幅');
	assert.equal(find(findRole(root, 'navZoneSizeVertical-field'), '.label').textContent, '上下の幅');
	assert.equal(findRole(root, 'navZoneSize').value, '10');
	assert.equal(findRole(root, 'navZoneSizeVertical').value, '30');
	// 左右だけで送るときは上下の幅を使わない
	assert.equal(findRole(root, 'navZoneSize').getAttribute('aria-disabled'), null);
	assert.equal(findRole(root, 'navZoneSizeVertical').getAttribute('aria-disabled'), 'true');
	findRole(root, 'navZoneSizeVertical').dispatch('pointerdown', { preventDefault() {} });
	assert.equal(findRole(root, 'navZoneSizeVertical-lock').textContent, '「画面端のクリックで送る」で「左右でページ送り」以外を選んでください。');
	const navZones = findRole(root, 'navZones');
	navZones.value = 'vertical';
	navZones.dispatch('change');
	assert.equal(findRole(root, 'navZoneSize').getAttribute('aria-disabled'), 'true');
	assert.equal(findRole(root, 'navZoneSizeVertical').getAttribute('aria-disabled'), null);
	navZones.value = 'both';
	navZones.dispatch('change');
	assert.equal(findRole(root, 'navZoneSize').getAttribute('aria-disabled'), null);
	assert.equal(findRole(root, 'navZoneSizeVertical').getAttribute('aria-disabled'), null);
	// 2 本はそれぞれの設定キーへ保存する
	const vertical = findRole(root, 'navZoneSizeVertical');
	vertical.value = '15';
	vertical.dispatch('change');
	assert.deepEqual(changes.at(-1), { navZoneSizeVertical: 15 });
	// カスタムでないときはどちらも隠す
	const mode = findRole(root, 'navZoneMode');
	mode.value = 'default';
	mode.dispatch('change');
	assert.equal(findRole(root, 'navZoneSize-field').hidden, true);
	assert.equal(findRole(root, 'navZoneSizeVertical-field').hidden, true);
});

test('サイドバーがオフなら「フォローしたときにおすすめユーザーを表示する」は非活性', () => {
	const { root } = build({ settings: { showSidebar: false } });
	assert.equal(findRole(root, 'recommendOnFollow').getAttribute('aria-disabled'), 'true');
	const sidebar = findRole(root, 'showSidebar');
	sidebar.checked = true;
	sidebar.dispatch('change');
	assert.equal(findRole(root, 'recommendOnFollow').getAttribute('aria-disabled'), null);
});

test('非活性でも Tab キーは止めない (フォーカスで移れる)', () => {
	const { root } = build({ settings: { showSidebar: false } });
	let prevented = false;
	findRole(root, 'sidebarScroll').dispatch('keydown', { key: 'Tab', preventDefault() { prevented = true; } });
	assert.equal(prevented, false);
	assert.equal(findRole(root, 'sidebarScroll-lock').hidden, true);
});

test('「ビュワーを使う」がオフなら、ビュワーを開かないと使われない項目はすべて非活性。グリッドの 3 つは外す', () => {
	const { root } = build({ settings: { enabled: false, prefetch: PREFETCH_CUSTOM } });
	const locked = [
		'viewerOnUser', 'viewerOnHome', 'viewerOnSearch', 'showSidebar', 'sidebarScroll', 'recommendOnFollow',
		'imageQuality', 'prefetch', 'prefetchCustom', 'prefetchNeighbor', 'clickZoom', 'closeOnBackdrop', 'navZones',
		'sidebarWidth', 'sidebarDrawerMax', 'backdropMode', 'navZoneMode', 'zoomZoneMode', 'commentPageSize',
		'slideshowControlsTransparency', 'slideshowControlsBlur', 'slideshowButtonsTransparency', 'slideshowButtonsBlur', 'slideshowControlsHide',
	];
	for (const key of locked) assert.equal(findRole(root, key).getAttribute('aria-disabled'), 'true', key);
	for (const key of ['enabled', 'gridTabSkip', 'hidePickup', 'infiniteScroll']) {
		assert.equal(findRole(root, key).getAttribute('aria-disabled'), null, key);
	}
});

test('定義表の項目は、グリッドの 3 つと「ビュワーを使う」以外すべて、最初の条件が「ビュワーを使う」', () => {
	const strings = createPopupStrings('ja');
	const fields = [...createSections(strings), ...createAdvancedSections(strings)]
		.flatMap((section) => section.fields)
		.flatMap(function walk(field) { return [field, ...(field.children ?? []).flatMap(walk)]; });
	for (const field of fields) {
		if (['enabled', 'gridTabSkip', 'hidePickup', 'infiniteScroll'].includes(field.key)) {
			assert.equal(field.requires, undefined, field.key);
		} else {
			assert.equal(field.requires[0].key, 'enabled', field.key);
		}
	}
});

test('親が 2 つともオフなら外側の親 (ビュワーを使う) を案内し、それをオンにすると内側の親を案内する', () => {
	const { root } = build({ settings: { enabled: false, showSidebar: false } });
	const scroll = findRole(root, 'sidebarScroll');
	scroll.dispatch('mousedown', { preventDefault() {} });
	const warning = findRole(root, 'sidebarScroll-lock');
	assert.equal(warning.textContent, '「ビュワーを使う」をオンにしてください。');
	const enabled = findRole(root, 'enabled');
	enabled.checked = true;
	enabled.dispatch('change');
	// まだサイドバーがオフなので非活性のまま。出ている警告も原因に合わせて書き換わる
	assert.equal(scroll.getAttribute('aria-disabled'), 'true');
	assert.equal(warning.textContent, '「サイドバーを表示する」をオンにしてください。');
	const sidebar = findRole(root, 'showSidebar');
	sidebar.checked = true;
	sidebar.dispatch('change');
	assert.equal(scroll.getAttribute('aria-disabled'), null);
});
