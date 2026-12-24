import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdFocus, isFocusVisible } from '../../../src/content/viewer/focus.js';
import { fakeDoc, fakeElement } from '../../helpers/dom.js';

/**
 * ダイアログ本体の中に、押すボタン・隣のボタン・入力欄を並べる。
 * @returns {{doc: object, dialog: object, button: object, next: object, input: object}} 一式
 */
function build() {
	const doc = fakeDoc();
	const root = fakeElement('div');
	const dialog = root.appendChild(fakeElement('div'));
	const [button, next, input] = ['button', 'button', 'textarea'].map((tag) => dialog.appendChild(fakeElement(tag)));
	return { doc, dialog, button, next, input };
}

test('無効にして外れたフォーカスは、有効に戻した後に戻せる', () => {
	const { doc, button } = build();
	for (const focusVisible of [true, false]) {
		button.focus({ focusVisible });
		const hold = holdFocus(doc, button);
		button.disabled = true;
		button.disabled = false;
		assert.equal(button.focused, false);
		hold.restore();
		assert.equal(button.focused, true);
		button.blur();
	}
});

test('戻すときは画面を送らない', () => {
	const { doc, button } = build();
	button.focus();
	const hold = holdFocus(doc, button);
	button.blur();
	let received = null;
	button.focus = (options) => { received = options; };
	hold.restore();
	assert.deepEqual(received, { preventScroll: true });
});

test('フォーカスが別の部品へ移っていたら、戻すことも移すこともしない', () => {
	const { doc, button, next, input } = build();
	button.focus({ focusVisible: true });
	const hold = holdFocus(doc, button);
	button.disabled = true;
	input.focus();
	button.disabled = false;
	hold.restore();
	hold.moveTo(next);
	assert.equal(input.focused, true);
});

test('木の外の部品にフォーカスがあるときも奪わない', () => {
	const { doc, button } = build();
	button.focus();
	const hold = holdFocus(doc, button);
	button.blur();
	doc.activeElement = fakeElement('input');
	hold.restore();
	assert.equal(button.focused, false);
	// どこにもフォーカスが無いとき、document は body を返す
	doc.activeElement = doc.body;
	hold.restore();
	assert.equal(button.focused, true);
});

test('ダイアログ本体へ落ちたフォーカスは、どこにも無いのと同じに扱う', () => {
	const { doc, dialog, button } = build();
	button.focus();
	const hold = holdFocus(doc, button);
	button.disabled = true;
	dialog.focus();
	button.disabled = false;
	hold.restore();
	assert.equal(button.focused, true);
});

test('無効にした部品がまだフォーカスを持っていても、別の部品へ移せる', () => {
	// disabled にしてもフォーカスが外れるのは次の描画。それより早く応答が届くことがある
	const { doc, button, next } = build();
	button.focus({ focusVisible: true });
	const hold = holdFocus(doc, button);
	hold.moveTo(next);
	assert.equal(next.focused, true);
});

test('覚えた時点でフォーカスが無ければ何もしない', () => {
	const { doc, button, next } = build();
	const hold = holdFocus(doc, button);
	hold.restore();
	hold.moveTo(next);
	assert.equal(button.focused, false);
	assert.equal(next.focused, false);
});

test('別の部品へ移すのは、覚えた時点で輪郭が出ていたときだけ', () => {
	const { doc, button, next } = build();
	button.focus({ focusVisible: false });
	const hold = holdFocus(doc, button);
	button.disabled = true;
	hold.moveTo(next);
	assert.equal(next.focused, false);
	// 移す先が無いときも落ちない
	hold.moveTo(null);
});

test('輪郭が出ているかを調べられないときは、出ていないものとして扱う', () => {
	const { button } = build();
	// 偽の DOM の matches は、輪郭の有無を決めずに置いたフォーカスでは投げる
	button.focus();
	assert.equal(isFocusVisible(button), false);
	button.blur();
	button.focus({ focusVisible: true });
	assert.equal(isFocusVisible(button), true);
	button.blur();
	assert.equal(isFocusVisible(button), false);
});

test('入れ物を渡すと、中の部品のフォーカスを覚えて指定した部品へ戻す', () => {
	const { doc, dialog, button, input } = build();
	button.focus({ focusVisible: false });
	const hold = holdFocus(doc, dialog);
	button.disabled = true;
	hold.restore(input);
	assert.equal(input.focused, true);
});
