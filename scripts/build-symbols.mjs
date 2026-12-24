/**
 * Material Symbols と Font Awesome (ブランドロゴ) から必要な図形だけを抜き出し、
 * 自前で描いた図形と混ぜて icon-shapes.js を生成する。
 * 生成物はコミットする。src/ を素の import で読めるようにするため。
 * 図形は文字列ではなく要素名と属性の組で持つ。実行時に innerHTML を使わず組み立てるため。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseSvgElements } from './svg-elements.mjs';
import { ROOT_DIR } from './paths.mjs';

// 入力と出力はルートからの相対パスなので、カレントをルートへ移してから使う
process.chdir(ROOT_DIR);

/** 抜き出す図形。左がコード側の名前、右が Material Symbols のファイル名。 */
const ICON_SOURCES = {
	close: 'close-fill',
	chevronLeft: 'chevron_left-fill',
	chevronRight: 'chevron_right-fill',
	favorite: 'favorite-fill',
	personAdd: 'person_add-fill',
	personCheck: 'how_to_reg-fill',
	visibility: 'visibility-fill',
	comment: 'comment-fill',
	play: 'play_arrow-fill',
	pause: 'pause-fill',
	skipPrevious: 'skip_previous-fill',
	skipNext: 'skip_next-fill',
	repeat: 'repeat-fill',
	timer: 'timer-fill',
	openInNew: 'open_in_new-fill',
	error: 'error-fill',
	info: 'info-fill',
	share: 'share-fill',
	link: 'link-fill',
	expandMore: 'keyboard_arrow_down-fill',
	expandLess: 'keyboard_arrow_up-fill',
	lightMode: 'light_mode-fill',
	darkMode: 'dark_mode-fill',
	mood: 'mood-fill',
	sidebarOpen: 'right_panel_open-fill',
	sidebarClose: 'right_panel_close-fill',
};

/**
 * Font Awesome Free の brands から抜き出す図形。SNS のロゴは Material Symbols に無い。
 * Pawoo は Mastodon インスタンスなので mastodon のロゴを使う。
 */
const BRAND_SOURCES = {
	brandX: 'x-twitter',
	brandFacebook: 'facebook',
	brandMastodon: 'mastodon',
};

/**
 * Material Symbols に無い図形。自前で描いてここに置く。
 *
 * like: pixiv の「いいね」は枠の無い顔 (目 2 つ + 笑った口) で、ハートはブックマークを指す。
 *       pixiv と同じ形を比率だけ合わせて描き起こしたもの。
 *       塗りは svg 側の fill=currentColor に任せ、口だけ線で描く。
 * 原本の SVG と同じく文字列で書き、同じ分解 (parseSvgElements) の検査を通してから混ぜる。
 */
const CUSTOM_SHAPES = {
	like: {
		viewBox: '0 0 24 24',
		markup: [
			'<circle cx="4" cy="8" r="4"/>',
			'<circle cx="20" cy="8" r="4"/>',
			'<path d="M7.05 14.95c2.73 2.73 7.17 2.73 9.9 0" fill="none" stroke="currentColor"',
			' stroke-width="4" stroke-linecap="round"/>',
		].join(''),
	},
};

/** 原本の置き場。 */
const SOURCE_DIR = 'node_modules/@material-symbols/svg-400/rounded';

/** ブランドロゴの原本の置き場。 */
const BRAND_SOURCE_DIR = 'node_modules/@fortawesome/fontawesome-free/svgs/brands';

/** 生成先。 */
const OUTPUT_PATH = 'src/common/icon-shapes.js';

/** Font Awesome Free の package.json。出典の見出しに版を書くために読む。 */
const BRAND_PACKAGE_JSON = 'node_modules/@fortawesome/fontawesome-free/package.json';

/** 生成物の改行。リポジトリの作業ツリーの改行 (CRLF) に揃える。 */
const OUTPUT_EOL = '\r\n';

/**
 * SVG の中のコメント。Font Awesome は各ファイルの先頭に帰属のコメントを持つ。
 * 帰属は生成物の先頭のコメント (header) と NOTICE に書いてあるので、図形データには残さない。
 * (残すと parseSvgElements が要素の並びとして読めずに止まる)
 */
const SVG_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

/**
 * SVG から viewBox と中身を取り出す。
 * @param {string} svg SVG の中身
 * @param {string} source 読み込み元 (エラー表示用)
 * @returns {{viewBox: string, elements: Array<{tag: string, attrs: Record<string, string>}>}} 図形
 * @throws {Error} svg 要素か viewBox が見つからないとき、中身を要素の並びに分解できないとき
 *   (パッケージの更新で形式が変わった等)
 */
function extract(svg, source) {
	if (!/<svg[\s>]/.test(svg)) {
		throw new Error(`${source} に <svg> がありません`);
	}
	// viewBox は原本ごとに違う (Material Symbols は 0 -960 960 960、Font Awesome は 0 0 448 512 等)。
	// 既定値で埋めると単位の合わない枠に置かれ、アイコンが空に見えるまま生成が成功してしまう
	const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1];
	if (!viewBox) {
		throw new Error(`${source} に viewBox がありません (パッケージの更新で形式が変わっていないか)`);
	}
	const markup = svg
		.replace(SVG_COMMENT_PATTERN, '')
		.replace(/^[\s\S]*?<svg[^>]*>/, '')
		.replace(/<\/svg>\s*$/, '')
		.trim();
	return { viewBox, elements: parseSvgElements(markup, source) };
}

/**
 * 原本の SVG を読み、名前ごとの図形にする。
 * @param {Record<string, string>} sources 左がコード側の名前、右がファイル名 (拡張子なし)
 * @param {string} dir 原本の置き場
 * @returns {Promise<Record<string, {viewBox: string, elements: Array<{tag: string, attrs: Record<string, string>}>}>>} 図形
 * @throws {Error} 原本が読めない・形式が違うとき
 */
async function loadShapes(sources, dir) {
	const entries = await Promise.all(Object.entries(sources).map(async ([name, file]) => {
		const path = `${dir}/${file}.svg`;
		let svg;
		try {
			svg = await readFile(path, 'utf8');
		} catch (error) {
			throw new Error(`${path} を読めません (npm install 済みか、パッケージの更新で名前が変わっていないか): ${error.message}`);
		}
		return [name, extract(svg, path)];
	}));
	return Object.fromEntries(entries);
}

/**
 * 自前の図形を要素の組に分ける。原本から読む図形と同じ検査を通す。
 * @returns {Record<string, {viewBox: string, elements: Array<{tag: string, attrs: Record<string, string>}>}>} 図形
 * @throws {Error} 中身を要素の並びに分解できないとき
 */
function loadCustomShapes() {
	return Object.fromEntries(Object.entries(CUSTOM_SHAPES).map(([name, { viewBox, markup }]) => (
		[name, { viewBox, elements: parseSvgElements(markup, `CUSTOM_SHAPES.${name}`) }]
	)));
}

/**
 * 生成物に書き出す、入れ子まで凍らせる関数。
 * Object.freeze は一段目しか凍らせないので、elements や attrs を誤って書き換えると以後のすべてのアイコンが変わる。
 */
const DEEP_FREEZE_SOURCE = `/**
 * 入れ子まで凍らせる。図形データを誤って書き換えると、以後のすべてのアイコンが変わるため。
 * @template T
 * @param {T} value 凍らせる値
 * @returns {T} 同じ値
 */
function deepFreeze(value) {
	if (value !== null && typeof value === 'object') {
		for (const child of Object.values(value)) deepFreeze(child);
		Object.freeze(value);
	}
	return value;
}
`;

/**
 * 生成物の先頭に付ける注意書きと出典。名前と版は表とパッケージから組むので、図形を足し引きしても古くならない。
 * @param {string} brandVersion Font Awesome Free の版
 * @returns {string} 先頭のコメント
 */
function header(brandVersion) {
	const brandMajor = brandVersion.split('.')[0];
	return [
		'/**',
		' * 生成物。手で編集しない。scripts/build-symbols.mjs で作り直す。',
		' * 図形の出典:',
		' * - Material Symbols (Rounded, weight 400, FILL 1) / Apache-2.0',
		' *   https://github.com/google/material-design-icons',
		` * - Font Awesome Free ${brandMajor} の brands (${Object.keys(BRAND_SOURCES).join(' / ')}) / CC BY 4.0`,
		' *   https://fontawesome.com/license/free',
		` * ただし CUSTOM_SHAPES にある図形 (${Object.keys(CUSTOM_SHAPES).join(' / ')}) だけは自前で描いたもの。`,
		' */',
		'',
	].join('\n');
}

/**
 * 名前ごとの図形の表を 1 つにまとめる。
 * @param {Array<Record<string, object>>} groups 原本ごとの表 (Material Symbols / Font Awesome / 自前)
 * @returns {Record<string, object>} まとめた表
 * @throws {Error} 同じ名前が 2 つの表にあるとき (黙って片方を捨てない)
 */
function mergeShapes(groups) {
	const merged = {};
	for (const group of groups) {
		for (const [name, shape] of Object.entries(group)) {
			if (Object.hasOwn(merged, name)) throw new Error(`図形の名前 ${name} が重なっています`);
			merged[name] = shape;
		}
	}
	return merged;
}

/**
 * Font Awesome Free の版を読む。
 * @returns {Promise<string>} 版 ("7.3.1" など)
 * @throws {Error} package.json が読めないとき
 */
async function readBrandVersion() {
	try {
		return JSON.parse(await readFile(BRAND_PACKAGE_JSON, 'utf8')).version;
	} catch (error) {
		throw new Error(`${BRAND_PACKAGE_JSON} を読めません (npm install 済みか): ${error.message}`);
	}
}

/** 名前で引く表の定数名。図形ごとの定数名と重なってはいけない。 */
const TABLE_NAME = 'ICON_SHAPES';

/**
 * 名前で引く表に入れない図形の名前。定数だけを書き出す。
 * 表は content script の束へ丸ごと入るので、設定画面だけが名前つきで import する図形はここへ書く。
 */
const TABLE_EXCLUDED_NAMES = Object.freeze(['lightMode', 'darkMode']);

/** 図形ごとの定数名の頭。 */
const SHAPE_CONSTANT_PREFIX = 'ICON_';

/**
 * esbuild などに「呼び出しに副作用が無い」と伝える注記。
 * 使われない図形の定数を束から落とせるよう、凍らせる呼び出しの前に付ける。
 */
const PURE_ANNOTATION = '/* @__PURE__ */';

/**
 * 図形の名前 (camelCase) を定数名にする。
 * @param {string} name 図形の名前 ("chevronLeft" など)
 * @returns {string} 定数名 ("ICON_CHEVRON_LEFT" など)
 */
function constantName(name) {
	return SHAPE_CONSTANT_PREFIX + name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

/**
 * 図形ごとの定数と、名前で引く表の書き出しを組む。
 * 図形を 1 つずつ別の定数にするので、使う図形だけを名前つきで import した束には残りの図形が入らない。
 * TABLE_EXCLUDED_NAMES の図形は定数だけを書き出し、表には入れない。
 * @param {Record<string, object>} shapes 名前ごとの図形
 * @returns {string} 生成物の本体
 * @throws {Error} 定数名が重なるとき (表の名前とも、図形どうしでも)、表に入れない図形の名前が図形に無いとき
 */
function shapeExports(shapes) {
	const names = Object.keys(shapes);
	const constants = names.map(constantName);
	for (const name of TABLE_EXCLUDED_NAMES) {
		if (!names.includes(name)) throw new Error(`表に入れない図形 ${name} が図形の中にありません`);
	}
	const seen = new Set([TABLE_NAME]);
	for (const [index, constant] of constants.entries()) {
		if (seen.has(constant)) throw new Error(`図形 ${names[index]} の定数名 ${constant} が重なっています`);
		seen.add(constant);
	}
	const declarations = names.map((name, index) => [
		`/** ${name} の図形。 */`,
		`export const ${constants[index]} = ${PURE_ANNOTATION} deepFreeze(${JSON.stringify(shapes[name], null, '\t')});`,
	].join('\n'));
	const tableNames = names.filter((name) => !TABLE_EXCLUDED_NAMES.includes(name));
	const table = [
		`/** 名前 (createIcon に渡すキー) から図形を引く表。設定画面だけが使う図形 (${TABLE_EXCLUDED_NAMES.join(' / ')}) は入れない。 */`,
		`export const ${TABLE_NAME} = ${PURE_ANNOTATION} Object.freeze({`,
		...tableNames.map((name) => `\t${name}: ${constantName(name)},`),
		'});',
	].join('\n');
	return `${declarations.join('\n\n')}\n\n${table}\n`;
}

/**
 * icon-shapes.js を生成する。
 * @returns {Promise<number>} 生成した図形の数
 */
async function build() {
	const shapes = mergeShapes([
		await loadShapes(ICON_SOURCES, SOURCE_DIR),
		await loadShapes(BRAND_SOURCES, BRAND_SOURCE_DIR),
		loadCustomShapes(),
	]);
	const source = `${header(await readBrandVersion())}\n${DEEP_FREEZE_SOURCE}\n${shapeExports(shapes)}`;
	await writeFile(OUTPUT_PATH, source.replace(/\r?\n/g, OUTPUT_EOL), 'utf8');
	return Object.keys(shapes).length;
}

try {
	const count = await build();
	console.log(`generated ${OUTPUT_PATH} (${count} icons)`);
} catch (error) {
	// 素の例外のまま落とすとスタックトレースだけが出て、どの原本が無いのか読み取りにくい
	console.error(`[build-symbols] ${error?.message ?? error}`);
	process.exit(1);
}
