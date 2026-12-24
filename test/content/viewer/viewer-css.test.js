import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStripped, block, variable } from '../../helpers/css.js';
import { VIEWER_CSS_SETTINGS } from '../../../src/common/constants.js';

/**
 * viewer.css だけの約束事。CSS はテストで実行できないので、文字列として読んで見張る。
 * tokens.css との関係 (共通トークンの再定義・スクロールバー) はここでは見ない。
 */

/** ビュワーの Shadow DOM の規則。 */
const viewer = await readStripped('src/content/viewer/viewer.css');

test('ビュワーのフォーカスの輪郭は 1 本にまとめる', () => {
	// 部品ごとに :focus-visible を書くと、新しく足したリンクやボタンだけ輪郭が抜け、
	// ブラウザ既定の白っぽい 1px が出る。
	// 共通の 1 本にしておけば、部品が増えても自動で揃う
	const selectors = [...viewer.matchAll(/([^{}]*:focus-visible[^{}]*)\{/g)]
		.map((match) => match[1].replace(/\s+/g, ' ').trim());
	assert.deepEqual(selectors.sort(), [
		// 輪郭を出さない例外 (Tab の巡回先ではないダイアログ本体。モーダルと原寸表示の 2 つ)
		'.overlay:focus, .overlay:focus-visible, .zoom:focus, .zoom:focus-visible',
		// 内側に出す例外 (項目の縁が隣と接しているメニュー)
		'.share-item:focus-visible, .ugoira-rate-item:focus-visible, .slideshow-speed-option:focus-visible',
		// 共通
		':focus-visible',
	]);
	// 値は --focus-ring から引く。none はダイアログ本体だけ
	const outlines = [...new Set(viewer.match(/outline:[^;]+;/g) ?? [])].sort();
	assert.deepEqual(outlines, ['outline: none;', 'outline: var(--focus-ring);']);
});

test('原寸表示は画像を縮めない', () => {
	// .stage img の max-width: 100% をそのまま浴びると「原寸」にならない。
	// 打ち消しを消してしまわないよう、ここで固定する
	const body = block(viewer, '.zoom-image');
	assert.ok(body.includes('max-width: none'), '横の縮小を打ち消していない');
	assert.ok(body.includes('max-height: none'), '縦の縮小を打ち消していない');
	assert.ok(body.includes('cursor: zoom-out'), '押すと戻ることをカーソルで示す');
});

test('原寸表示のクリック領域は左右で同じ幅', () => {
	// 前と次で幅が違うと、同じ端を押しているつもりで押し損ねる。
	// 幅は 1 つの変数から引き、左右の規則は位置とカーソルだけを持つ
	// 既定はホスト (:host) が持つ。設定 zoomZoneSize の上書きがホストの style に入るため
	assert.ok(block(viewer, ':host').includes('--zoom-zone-width:'), '幅の変数が無い');
	assert.ok(!block(viewer, '.zoom').includes('--zoom-zone-width:'), '.zoom が幅を持つとホストの上書きが効かない');
	assert.ok(block(viewer, '.zoom-zone').includes('width: var(--zoom-zone-width)'), '幅を変数から引いていない');
	for (const selector of ['.zoom-zone-prev', '.zoom-zone-next']) {
		assert.ok(!block(viewer, selector).includes('width:'), `${selector} が自前の幅を持っている`);
	}
});

test('設定で上書きする CSS 変数は全てホスト (:host) で既定を持つ', () => {
	// 上書きはホストの style に入る。子の規則で同じ変数を宣言するとそちらが勝ち、設定が効かない
	const host = block(viewer, ':host');
	for (const { property } of Object.values(VIEWER_CSS_SETTINGS)) {
		assert.ok(host.includes(`${property}:`), `${property} の既定が :host に無い`);
	}
});

test('幕の濃さはテーマごとに --backdrop-alpha だけを差し替える', () => {
	// ライトで --backdrop を丸ごと書き直すと、ホストの style で上書きした濃さが効かなくなる
	assert.equal(variable(block(viewer, ':host'), '--backdrop'), 'rgba(0, 0, 0, var(--backdrop-alpha))');
	const light = block(viewer, ":host([data-theme='light'])");
	assert.ok(light.includes('--backdrop-alpha:'), 'ライトの濃さが無い');
	assert.ok(!/--backdrop:/.test(light), 'ライトが --backdrop を書き直している');
});

test('自動送りの帯の地は設定の透過度とぼかしに従い、中のボタンは別の濃さ・透過度・ぼかしを持つ', () => {
	// 帯の要素そのものに掛けると、中のボタンのぼかしが後ろの画像へ届かない
	assert.ok(!block(viewer, '.slideshow-controls').includes('backdrop-filter'));
	assert.ok(!block(viewer, '.slideshow-controls[data-idle]').includes('opacity'));
	const bar = block(viewer, '.slideshow-controls::before');
	assert.ok(bar.includes('color-mix(in srgb, var(--control-bg), transparent var(--slideshow-controls-transparency))'));
	assert.ok(bar.includes('backdrop-filter: blur(var(--slideshow-controls-blur))'));
	// 地を透かしたときだけ効く縁。ボタンの地と同じ色でないと、不透明なときにも見えてしまう
	assert.ok(block(viewer, '.slideshow-controls svg').includes('drop-shadow(0 0 1px var(--slideshow-button-bg))'));
	assert.ok(viewer.includes('.slideshow-speed {\n\tbackground: color-mix(in srgb, var(--slideshow-button-bg), transparent var(--slideshow-buttons-transparency));\n\tbackdrop-filter: blur(var(--slideshow-buttons-blur));'));
	assert.ok(block(viewer, ":host([data-theme='light'])").includes('--slideshow-button-bg:'), 'ライトのボタンの色が無い');
});

test('端に着いて送れない領域は、押すと閉じる余白と違うカーソルにする', () => {
	// 既定のカーソルのままだと、押しても何も起きない端と、押すと閉じる余白の見分けが付かない
	assert.equal(variable(block(viewer, ':host'), '--cursor-blocked'), 'not-allowed');
	assert.ok(block(viewer, ".stage[data-nav-zone='idle'],\n.stage[data-nav-zone='idle'] *").includes('cursor: var(--cursor-blocked)'), '画面端の領域');
	assert.ok(block(viewer, '.zoom-zone:disabled').includes('cursor: var(--cursor-blocked)'), '原寸表示の領域');
	assert.ok(!block(viewer, '.stage').includes('cursor:'), '余白は既定のカーソル (指定なし) のまま');
});

test('hidden は共通の 1 本で、display をクラスで書いた部品 (うごイラの操作の帯など) にも勝つ', () => {
	// Shadow DOM には UA の [hidden] が効かないうえ、display: flex をクラスで書くと隠れない。
	// 部品ごとに [hidden] を足す書き方にすると、足し忘れた部品だけ再生前から見えてしまう
	assert.ok(block(viewer, '[hidden]').includes('display: none !important'));
	assert.ok(!/\.[\w-]+\[hidden\]\s*\{/.test(viewer), '部品ごとの [hidden] の規則を書かない');
});

test('うごイラの失敗表示は、操作の帯が出ているときだけ帯の上へ逃がす', () => {
	// 失敗のほとんどは再生前 (帯が hidden)。帯が無いのに浮かせると、下に何も無いのに文言だけ浮く
	const body = block(viewer, '.ugoira-controls:not([hidden]) ~ .pane-error');
	assert.ok(body.includes('var(--ugoira-controls-height)'));
	assert.throws(() => block(viewer, '.ugoira > .pane-error'), '帯の有無を見ずに上げる規則を残さない');
});

test('自動送りがオンの間は、下端の失敗表示とうごイラの帯を自動送りの帯の上へ逃がす', () => {
	// 逃がす距離は帯の高さから 1 か所で決める
	const clearance = variable(block(viewer, '.stage'), '--slideshow-clearance');
	assert.ok(clearance?.includes('var(--slideshow-controls-height)'), '逃がす距離が帯の高さを見ていない');
	assert.ok(block(viewer, '.stage[data-slideshow] .pane-error').includes('bottom: var(--slideshow-clearance)'), '失敗表示を逃がしていない');
	const ugoira = block(viewer, '.stage[data-slideshow] .ugoira');
	assert.equal(variable(ugoira, '--ugoira-controls-bottom'), 'var(--slideshow-clearance)', 'うごイラの帯を逃がしていない');
	// 2 つは詳細度が同じなので後ろが勝つ。うごイラの帯が出ているときは、その上へ逃がす規則を勝たせる
	assert.ok(
		viewer.indexOf('.stage[data-slideshow] .pane-error {') < viewer.indexOf('.ugoira-controls:not([hidden]) ~ .pane-error {'),
		'うごイラの帯の上へ逃がす規則より後ろに置くと、帯の裏へ潜る',
	);
});

test('自動送りの帯は消え終わったら押せなくし、動きを減らす設定ではフェードと進捗の線を止める', () => {
	const idle = block(viewer, '.slideshow-controls[data-idle]');
	assert.ok(block(viewer, '.slideshow-controls[data-idle]::before,\n.slideshow-controls[data-idle] > *').includes('opacity: 0'), '淡く消えない');
	assert.ok(idle.includes('visibility: hidden'), '見えないボタンが押せてしまう');
	assert.ok(block(viewer, '.slideshow-progress[data-running]').includes('var(--slideshow-duration)'), '線の伸びる時間を変数から引いていない');
	const reduced = block(viewer, '@media (prefers-reduced-motion: reduce)');
	assert.ok(reduced.includes('.slideshow-controls::before') && reduced.includes('.slideshow-controls > *'), 'フェードを止めていない');
	assert.ok(reduced.includes('.slideshow-progress'), '進捗の線を止めていない');
});

test('浮いている部品の影の色は通知と同じトークンから引く', () => {
	assert.equal(variable(block(viewer, ':host'), '--menu-shadow'), '0 8px 24px var(--notice-shadow)');
	assert.equal(variable(block(viewer, ":host([data-theme='light'])"), '--menu-shadow'), undefined, 'ライトの濃さは --notice-shadow が持つ');
});

test('シークバーの軌道は再生済み・読み込み済み・未読を変数で塗り分ける', () => {
	for (const selector of ['.ugoira-seek::-webkit-slider-runnable-track', '.ugoira-seek::-moz-range-track']) {
		const body = block(viewer, selector);
		for (const name of ['--seek-played', '--seek-loaded', '--seek-buffer', '--seek-rest']) {
			assert.ok(body.includes(name), `${selector} が ${name} を使っていない`);
		}
	}
	// 軌道の色はテーマで変える (白地で白い軌道は見えない)
	const light = block(viewer, ":host([data-theme='light'])");
	assert.ok(light.includes('--seek-buffer:') && light.includes('--seek-rest:'));
});

test('原寸表示の幕は透けない', () => {
	// --backdrop (92%) をそのまま使うと、背後のサイドバーの文字が読めてしまう。
	// 原寸表示は画像だけを見るための画面なので不透明にする
	assert.ok(block(viewer, '.zoom').includes('background: var(--zoom-backdrop)'), '専用の幕を使っていない');
	const value = variable(block(viewer, ':host'), '--zoom-backdrop');
	assert.ok(value, '--zoom-backdrop が無い');
	assert.ok(!/rgba|hsla|transparent/.test(value), `--zoom-backdrop が透ける値 (${value})`);
});

test('原寸表示の通知はスクロールに流されず、画面に貼り付く', () => {
	// 置き場はスクロールする .zoom の中にあるので、absolute のままだと画像と一緒に流れる
	assert.ok(block(viewer, '.zoom > .notice-area').includes('position: fixed'), '通知の置き場が fixed でない');
	// 先祖に transform / filter / contain があると fixed の基準が画面でなくなる
	for (const selector of ['.overlay', '.zoom']) {
		const body = block(viewer, selector);
		for (const property of ['transform:', 'filter:', 'contain:', 'will-change:', 'perspective:']) {
			assert.ok(!body.includes(property), `${selector} が ${property} を持つと fixed が画面基準にならない`);
		}
	}
});

test('コメントの投稿者アイコンのリンクはアイコンの大きさに留める', () => {
	// .comment-item は flex で、既定の align-items: stretch のままだとリンクが本文の高さまで伸び、
	// アイコンの下の余白を押しても投稿者ページへ飛んでしまう
	assert.ok(block(viewer, '.comment-avatar-link').includes('align-self: flex-start'), 'リンクが行の高さまで伸びる');
});

test('地の無いボタンの枠・地・字体は共通の 1 本が外し、個別の規則より前に置く', () => {
	// 個別の規則が font-size などを後ろで上書きする。共通の 1 本が後ろに来ると font: inherit が上書きを消す
	const header = /\n((?:\.[\w-]+,\n)+\.[\w-]+) \{\n\tborder: 0;\n\tbackground: transparent;\n\tfont: inherit;\n\tcursor: pointer;\n\}/.exec(viewer);
	assert.ok(header, '共通の規則が無い');
	const selectors = header[1].split(',\n');
	assert.ok(selectors.length > 1);
	const before = viewer.slice(0, header.index);
	const after = viewer.slice(header.index + header[0].length);
	for (const selector of selectors) {
		assert.ok(!before.includes(`\n${selector} {`), `${selector} の個別の規則が共通の規則より前にある`);
		if (!after.includes(`\n${selector} {`)) continue;
		assert.ok(!/font: inherit|background: transparent/.test(block(after, selector)), `${selector} が共通の宣言を書き直している`);
	}
});

test('画像がまだ無いアバターは、作者・コメント・返信の入力欄のどれも中身を隠す', () => {
	// 規則に入れ忘れると、読み込みに失敗したときに壊れた画像の印が出る
	const rule = [...viewer.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((match) => match[1].includes('.author-avatar.is-pending'));
	const selectors = rule[1].split(',').map((one) => one.trim());
	assert.deepEqual(selectors, ['.author-avatar.is-pending', '.comment-avatar.is-pending', '.comment-form-avatar.is-pending']);
	assert.ok(rule[2].includes('visibility: hidden'));
});
