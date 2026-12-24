/**
 * 設定画面の定義表。
 * 構造 (並び・キー・kind・選択肢の値) はここが持ち、文言はカタログ (strings) から引く。
 * 項目を足すときは createSections (普段使う項目) か createAdvancedSections (細かい調整) へ 1 行足す。
 */
import {
	IMAGE_QUALITY,
	PREFETCH_CHOICES,
	PREFETCH_CUSTOM,
	PREFETCH_CUSTOM_RANGE,
	PREFETCH_CUSTOM_WARN_AT,
	PREFETCH_CUSTOM_SCALE_STEP,
	GRID_TAB_SKIP,
	SIDEBAR_SCROLL,
	INFINITE_SCROLL,
	NAV_ZONES,
	SLIDESHOW_MODES,
	SLIDESHOW_INTERVAL_CHOICES,
	SLIDESHOW_INTERVAL_CUSTOM,
	SLIDESHOW_INTERVAL_CUSTOM_RANGE,
	SLIDESHOW_INTERVAL_SCALE_STEP,
	SLIDESHOW_CONTROLS_HIDE,
	SLIDESHOW_CONTROLS_HIDE_RANGE,
	SLIDESHOW_CONTROLS_HIDE_SCALE_STEP,
	DEFAULT_SLIDESHOW_CONTROLS_HIDE_SECONDS,
	SLIDESHOW_CONTROLS_TRANSPARENCY_RANGE,
	SLIDESHOW_CONTROLS_TRANSPARENCY_SCALE_STEP,
	SLIDESHOW_CONTROLS_BLUR_RANGE,
	SLIDESHOW_CONTROLS_BLUR_SCALE_STEP,
	SETTING_MODES,
	ZONE_SIZE_RANGE,
	ZONE_SIZE_SCALE_STEP,
	DEFAULT_NAV_ZONE_SIZE,
	DEFAULT_ZOOM_ZONE_SIZE,
	SIDEBAR_WIDTH_CHOICES,
	SIDEBAR_DRAWER_MAX_CHOICES,
	BACKDROP_MODES,
	BACKDROP_OPACITY_RANGE,
	BACKDROP_OPACITY_SCALE_STEP,
	COMMENT_PAGE_SIZE_CHOICES,
	SETTINGS_DEFAULTS,
} from '../common/constants.js';

/** 画面の題名。拡張の名前をそのまま出す。言語に依らない。 */
export const TITLE = 'XViewer for Pixiv';

/**
 * タブの定義。順番がそのまま画面の並びと左右キーの順になる。
 * 設定は「普段使う項目」と「滅多に変えない細かい調整」の 2 枚に分け、読む画面 (ライセンス) を最後に置く。
 * @param {object} strings 文言のカタログ
 * @returns {readonly {id: string, label: string}[]} タブ
 */
export function createTabs(strings) {
	return Object.freeze([
		Object.freeze({ id: 'settings', label: strings.popup.tabs.settings }),
		Object.freeze({ id: 'advanced', label: strings.popup.tabs.advanced }),
		Object.freeze({ id: 'license', label: strings.popup.tabs.license }),
	]);
}

/**
 * 「設定を初期化」の定義。確認の行では「やめる」を左、「初期化する」を右に並べる。
 * role は data-role の接頭辞 (reset / reset-confirmation / reset-cancel / reset-confirm)。
 * @param {object} strings 文言のカタログ
 * @returns {object} 定義
 */
export function createResetField(strings) {
	return Object.freeze({ role: 'reset', ...strings.popup.reset });
}

/**
 * 親の項目の条件を作る。親がオフ (または off の値) のとき、その項目は非活性になり、押すと message が出る。
 * off を渡さなければ「親のスイッチがオン」、渡せば「親の選択肢が off 以外」を求める。
 * @param {string} key 親の設定キー
 * @param {object} strings 文言のカタログ
 * @param {{value: string|number, label: string}} [off] 親の選択肢 (レンジなら値) のうち「オフ」に当たるものの値と見出し
 * @returns {{key: string, off?: string|number, message: string}} 条件
 */
function requirement(key, strings, off) {
	const parent = strings.popup.fields[key].label;
	const dependency = strings.popup.dependency;
	return Object.freeze(off
		? { key, off: off.value, message: dependency.chooseOther(parent, off.label) }
		: { key, message: dependency.turnOn(parent) });
}

/**
 * 「ビュワーを使う」(enabled) に関係なく効く項目。ビュワーを開かなくても動くグリッドの機能。
 * これ以外の項目はビュワーを開いたときにしか使われないので、「ビュワーを使う」がオフなら非活性にする。
 */
const VIEWER_INDEPENDENT_KEYS = Object.freeze(['enabled', 'gridTabSkip', 'hidePickup', 'infiniteScroll']);

/**
 * 見出しごとの項目へ「ビュワーを使う」の条件を足す。子の項目にも足す。
 * 条件は外側の親 (ビュワーを使う) を先に並べる。警告は満たしていない最初の条件で出すので、
 * 両方オフのときは元の原因 (ビュワーを使う) を案内する。
 * @param {readonly object[]} sections 見出しごとの項目
 * @param {object} strings 文言のカタログ
 * @returns {readonly object[]} 条件を足した見出しごとの項目
 */
function requireViewer(sections, strings) {
	const needsViewer = requirement('enabled', strings);
	/**
	 * 項目 1 つ (と子) に条件を足す。requires は配列にそろえる。
	 * @param {object} field 項目の定義
	 * @returns {object} 条件を足した項目
	 */
	const withViewer = (field) => {
		const own = [field.requires ?? []].flat();
		const requires = VIEWER_INDEPENDENT_KEYS.includes(field.key)
			? own
			: [needsViewer, ...own.filter((one) => one.key !== needsViewer.key)];
		return Object.freeze({
			...field,
			requires: requires.length > 0 ? Object.freeze(requires) : undefined,
			children: field.children ? Object.freeze(field.children.map(withViewer)) : undefined,
		});
	};
	return Object.freeze(sections.map((section) => Object.freeze({ ...section, fields: Object.freeze(section.fields.map(withViewer)) })));
}

/**
 * レンジの下に添える目盛りの値を作る。両端は必ず含め、間は step の倍数を並べる。
 * (1-20 を 5 ごとなら 1 / 5 / 10 / 15 / 20)
 * @param {number} min 最小
 * @param {number} max 最大
 * @param {number} step 目盛りの間隔
 * @returns {readonly number[]} 目盛りの値 (昇順)
 */
export function rangeTicks(min, max, step) {
	const ticks = [min];
	for (let value = (Math.floor(min / step) + 1) * step; value < max; value += step) ticks.push(value);
	if (max > min) ticks.push(max);
	return Object.freeze(ticks);
}

/**
 * スイッチの項目を組み立てる。見出しと説明は設定キーと同じ名前の文言から引く。
 * @param {string} key 設定キー
 * @param {object} strings 文言のカタログ
 * @param {{requires?: object, children?: readonly object[]}} [extra] 足す指定 (親の条件・子の項目)
 * @returns {object} 項目の定義
 */
function toggleField(key, strings, extra = {}) {
	const { label, description } = strings.popup.fields[key];
	return Object.freeze({ kind: 'toggle', key, label, description, ...extra });
}

/**
 * 選択肢から選ぶ項目を組み立てる。見出しと説明は設定キーと同じ名前の文言から引く。
 * @param {string} key 設定キー
 * @param {readonly {value: string, label: string, description: string}[]} options 選択肢。並びがそのまま画面の並びになる
 * @param {object} strings 文言のカタログ
 * @param {{requires?: object, reveal?: object}} [extra] 足す指定 (親の条件・選んだときだけ下に出す項目)
 * @returns {object} 項目の定義
 */
function choiceField(key, options, strings, extra = {}) {
	const { label, description } = strings.popup.fields[key];
	return Object.freeze({
		kind: 'choice',
		key,
		label,
		description,
		options: Object.freeze(options.map((option) => Object.freeze(option))),
		...extra,
	});
}

/**
 * 先読みの選択肢を枚数から起こす。
 * 文言を添字で手書きすると PREFETCH_CHOICES の並びや値を変えたときに黙ってずれるので、値から作る。
 * @param {number} count 前後に先読みする枚数
 * @param {object} strings 文言のカタログ
 * @returns {{value: string, label: string, description: string}} 選択肢
 */
function prefetchOption(count, strings) {
	const f = strings.popup.fields.prefetch;
	const text = count === 0 ? f.none : f.some(count);
	return { value: String(count), ...text };
}

/**
 * 先読みの項目を組み立てる。PREFETCH_CHOICES の枚数に「カスタム」を足し、
 * カスタムを選んだときだけ選択肢の下に枚数のレンジ (prefetchCustom) を出す。
 * @param {object} strings 文言のカタログ
 * @returns {object} 項目の定義
 */
function prefetchField(strings) {
	const f = strings.popup.fields;
	const { min, max, step } = PREFETCH_CUSTOM_RANGE;
	return choiceField('prefetch', [
		...PREFETCH_CHOICES.map((count) => prefetchOption(count, strings)),
		{ value: PREFETCH_CUSTOM, ...f.prefetch.custom(min, max) },
	], strings, {
		reveal: Object.freeze({
			when: PREFETCH_CUSTOM,
			fields: Object.freeze([
				Object.freeze({
					kind: 'range',
					key: 'prefetchCustom',
					label: f.prefetchCustom.label,
					min,
					max,
					step,
					format: (count) => f.prefetch.some(count).label,
					scale: rangeTicks(min, max, PREFETCH_CUSTOM_SCALE_STEP),
					warnAt: PREFETCH_CUSTOM_WARN_AT,
					warning: f.prefetchCustom.warning,
				}),
			]),
		}),
	});
}

/**
 * 数値の段階の選択肢を値から起こす。既定の値の見出しには印を付ける。
 * 選択肢の説明は持たない。(何の数値かは項目の説明が伝える)
 * @param {string} key 設定キー
 * @param {readonly number[]} values 選べる値
 * @param {object} strings 文言のカタログ
 * @returns {{value: string, label: string, description: string}[]} 選択肢
 */
function numberOptions(key, values, strings) {
	return values.map((value) => {
		const label = strings.popup.fields[key].option(value);
		return {
			value: String(value),
			label: value === SETTINGS_DEFAULTS[key] ? strings.popup.withDefault(label) : label,
			description: '',
		};
	});
}

/**
 * 自動送りの間隔の項目を組み立てる。SLIDESHOW_INTERVAL_CHOICES の秒数に「カスタム」を足し、
 * カスタムを選んだときだけ選択肢の下に秒数のレンジ (slideshowIntervalCustom) を出す。
 * @param {object} strings 文言のカタログ
 * @param {object} requires 親の項目の条件 (requirement の戻り値)
 * @returns {object} 項目の定義
 */
function slideshowIntervalField(strings, requires) {
	const f = strings.popup.fields;
	const { min, max, step } = SLIDESHOW_INTERVAL_CUSTOM_RANGE;
	return choiceField('slideshowInterval', [
		...numberOptions('slideshowInterval', SLIDESHOW_INTERVAL_CHOICES, strings),
		{ value: SLIDESHOW_INTERVAL_CUSTOM, ...f.slideshowInterval.custom(min, max) },
	], strings, {
		requires,
		reveal: Object.freeze({
			when: SLIDESHOW_INTERVAL_CUSTOM,
			fields: Object.freeze([
				Object.freeze({
					kind: 'range',
					key: 'slideshowIntervalCustom',
					label: f.slideshowIntervalCustom.label,
					min,
					max,
					step,
					format: f.slideshowIntervalCustom.option,
					scale: rangeTicks(min, max, SLIDESHOW_INTERVAL_SCALE_STEP),
				}),
			]),
		}),
	});
}

/**
 * 数値の段階から選ぶ項目を組み立てる。
 * @param {string} key 設定キー
 * @param {readonly number[]} values 選べる値
 * @param {object} strings 文言のカタログ
 * @param {object} [requires] 親の項目の条件 (requirement の戻り値)
 * @returns {object} 項目の定義
 */
function numberChoiceField(key, values, strings, requires) {
	return choiceField(key, numberOptions(key, values, strings), strings, { requires });
}

/**
 * 「既定のまま / カスタム」から選び、カスタムのときだけ下にレンジを出す項目を組み立てる。
 * (背景の濃さ・クリック領域の幅) 先読みのカスタムと同じ形。
 * レンジは valueKeys の順に並べる。(画面端のクリック領域は左右と上下の 2 本)
 * @param {object} spec 項目の中身
 * @param {string} spec.modeKey モードの設定キー
 * @param {readonly (string|{key: string, requires?: object})[]} spec.valueKeys レンジの値の設定キー。
 *   requires を添えると、そのレンジだけに効く条件 (requirement の戻り値) を親の条件に足す
 * @param {{value: string, label: string, description: string}} spec.defaultOption 既定の側の選択肢 (見出しには既定の印を付ける)
 * @param {readonly {value: string, label: string, description: string}[]} [spec.middleOptions] 既定とカスタムの間に並べる選択肢
 * @param {string} spec.customValue カスタムを表すモードの値
 * @param {{min: number, max: number, step: number}} spec.range レンジの範囲
 * @param {number} spec.scaleStep 目盛りの間隔
 * @param {object} strings 文言のカタログ
 * @param {object} [requires] 親の項目の条件 (requirement の戻り値)
 * @returns {object} 項目の定義
 */
function modeRangeField({ modeKey, valueKeys, defaultOption, middleOptions = [], customValue, range, scaleStep }, strings, requires) {
	const f = strings.popup.fields;
	const { min, max, step } = range;
	return choiceField(modeKey, [
		{ ...defaultOption, label: strings.popup.withDefault(defaultOption.label) },
		...middleOptions,
		{ value: customValue, ...f[modeKey].custom(min, max) },
	], strings, {
		requires,
		reveal: Object.freeze({
			when: customValue,
			fields: Object.freeze(valueKeys.map((entry) => {
				const { key, requires: own } = typeof entry === 'string' ? { key: entry } : entry;
				const read = (value) => f[key].option(value);
				return Object.freeze({
					kind: 'range',
					key,
					label: f[key].label,
					requires: own,
					min,
					max,
					step,
					format: read,
					scale: rangeTicks(min, max, scaleStep),
					scaleFormat: read,
				});
			})),
		}),
	});
}

/**
 * 見出しの直下に単独で置くレンジの項目を組み立てる。
 * @param {string} key 設定キー
 * @param {{min: number, max: number, step: number}} range レンジの範囲
 * @param {number} scaleStep 目盛りの間隔
 * @param {object} strings 文言のカタログ
 * @param {readonly object[]} requires 親の項目の条件 (requirement の戻り値) の配列
 * @returns {object} 項目の定義
 */
function rangeField(key, { min, max, step }, scaleStep, strings, requires) {
	const f = strings.popup.fields[key];
	return Object.freeze({
		kind: 'range',
		key,
		label: f.label,
		description: f.description,
		requires,
		min,
		max,
		step,
		format: f.option,
		scale: rangeTicks(min, max, scaleStep),
		scaleFormat: f.option,
	});
}

/**
 * 詳細設定タブの「自動送り」の項目を組み立てる。(操作バーの見た目と隠し方)
 * 操作バーとその中のボタンのそれぞれに、透過度とぼかしのレンジを並べる。
 * ぼかしは地が透けていないと見えないので、対になる透過度が 0 の間は非活性にする。
 * @param {object} strings 文言のカタログ
 * @returns {readonly object[]} 項目の定義
 */
function slideshowControlsFields(strings) {
	const f = strings.popup.fields;
	const needsSlideshow = requirement('slideshow', strings, { value: SLIDESHOW_MODES.OFF, label: f.slideshow.off.label });
	const opaque = SLIDESHOW_CONTROLS_TRANSPARENCY_RANGE.min;
	/**
	 * 透過度とぼかしの対を作る。
	 * @param {string} transparencyKey 透過度の設定キー
	 * @param {string} blurKey ぼかしの設定キー
	 * @returns {object[]} 項目の定義
	 */
	const backgroundFields = (transparencyKey, blurKey) => {
		const needsTransparency = requirement(transparencyKey, strings, { value: opaque, label: f[transparencyKey].option(opaque) });
		return [
			rangeField(transparencyKey, SLIDESHOW_CONTROLS_TRANSPARENCY_RANGE, SLIDESHOW_CONTROLS_TRANSPARENCY_SCALE_STEP, strings, [needsSlideshow]),
			rangeField(blurKey, SLIDESHOW_CONTROLS_BLUR_RANGE, SLIDESHOW_CONTROLS_BLUR_SCALE_STEP, strings, [needsSlideshow, needsTransparency]),
		];
	};
	return Object.freeze([
		...backgroundFields('slideshowControlsTransparency', 'slideshowControlsBlur'),
		...backgroundFields('slideshowButtonsTransparency', 'slideshowButtonsBlur'),
		modeRangeField({
			modeKey: 'slideshowControlsHide',
			valueKeys: ['slideshowControlsHideSeconds'],
			defaultOption: {
				value: SLIDESHOW_CONTROLS_HIDE.DEFAULT,
				label: f.slideshowControlsHideSeconds.option(DEFAULT_SLIDESHOW_CONTROLS_HIDE_SECONDS),
				description: '',
			},
			middleOptions: [{ value: SLIDESHOW_CONTROLS_HIDE.ALWAYS, ...f.slideshowControlsHide.always }],
			customValue: SLIDESHOW_CONTROLS_HIDE.CUSTOM,
			range: SLIDESHOW_CONTROLS_HIDE_RANGE,
			scaleStep: SLIDESHOW_CONTROLS_HIDE_SCALE_STEP,
		}, strings, needsSlideshow),
	]);
}

/**
 * 詳細設定タブの定義表を組み立てる。形は createSections と同じ。
 * 滅多に変えない細かい調整 (数値の段階など) を置き、普段使う設定タブを短く保つ。
 * キーは createSections と重ねない。両方を合わせて SETTINGS_DEFAULTS と 1 対 1 にする。
 * @param {object} strings 文言のカタログ
 * @returns {readonly object[]} 見出しごとの項目
 */
export function createAdvancedSections(strings) {
	const h = strings.popup.headings;
	const f = strings.popup.fields;
	// サイドバーの見た目とコメント (サイドバーの中に出る) は、サイドバーを出すときだけ効く
	const needsSidebar = requirement('showSidebar', strings);
	return requireViewer([
		Object.freeze({
			heading: h.viewer,
			fields: Object.freeze([
				numberChoiceField('sidebarWidth', SIDEBAR_WIDTH_CHOICES, strings, needsSidebar),
				numberChoiceField('sidebarDrawerMax', SIDEBAR_DRAWER_MAX_CHOICES, strings, needsSidebar),
				modeRangeField({
					modeKey: 'backdropMode',
					valueKeys: ['backdropOpacity'],
					defaultOption: { value: BACKDROP_MODES.THEME, ...f.backdropMode.theme },
					customValue: BACKDROP_MODES.CUSTOM,
					range: BACKDROP_OPACITY_RANGE,
					scaleStep: BACKDROP_OPACITY_SCALE_STEP,
				}, strings),
			]),
		}),
		Object.freeze({
			heading: h.controls,
			fields: Object.freeze([
				modeRangeField({
					modeKey: 'navZoneMode',
					// 片方の向きだけで送るときは、使わない向きの幅を非活性にする
					valueKeys: [
						{ key: 'navZoneSize', requires: requirement('navZones', strings, { value: NAV_ZONES.VERTICAL, label: f.navZones.vertical.label }) },
						{ key: 'navZoneSizeVertical', requires: requirement('navZones', strings, { value: NAV_ZONES.HORIZONTAL, label: f.navZones.horizontal.label }) },
					],
					defaultOption: { value: SETTING_MODES.DEFAULT, label: f.navZoneSize.option(DEFAULT_NAV_ZONE_SIZE), description: '' },
					customValue: SETTING_MODES.CUSTOM,
					range: ZONE_SIZE_RANGE,
					scaleStep: ZONE_SIZE_SCALE_STEP,
				}, strings, requirement('navZones', strings, { value: NAV_ZONES.OFF, label: f.navZones.off.label })),
				modeRangeField({
					modeKey: 'zoomZoneMode',
					valueKeys: ['zoomZoneSize'],
					defaultOption: { value: SETTING_MODES.DEFAULT, label: f.zoomZoneSize.option(DEFAULT_ZOOM_ZONE_SIZE), description: '' },
					customValue: SETTING_MODES.CUSTOM,
					range: ZONE_SIZE_RANGE,
					scaleStep: ZONE_SIZE_SCALE_STEP,
				}, strings, requirement('clickZoom', strings)),
			]),
		}),
		Object.freeze({
			heading: h.slideshow,
			fields: slideshowControlsFields(strings),
		}),
		Object.freeze({
			heading: h.comments,
			fields: Object.freeze([
				numberChoiceField('commentPageSize', COMMENT_PAGE_SIZE_CHOICES, strings, needsSidebar),
			]),
		}),
	], strings);
}

/**
 * 設定画面の定義表を組み立てる。
 * **構造 (並び・キー・kind・選択肢の値) はここが持ち、文言はカタログから引く。**
 * 構造をカタログへ移さないこと。言語ごとに同じ構造が複製され、片方だけ直したずれが起きる。
 * キーは createAdvancedSections と合わせて、popupTheme を除く SETTINGS_DEFAULTS と 1 対 1 に対応させる。
 *
 * kind が 'toggle' ならスイッチ、'choice' なら選択肢、'range' なら単独のレンジ。
 * choice は reveal ({when, fields}) を持てる。選んだ値が when のときだけ、選択肢の下に fields を順に出す。
 * fields の各項目の kind は 'range' (min / max / step と、値の読み方 format、目盛り scale (と目盛りの読み方 scaleFormat) を持つ)。
 * どの項目も children (子の項目の配列) を持てる。子は親の下に字下げして常に出す。
 * requires ({key, off?, message} の配列) を持つ項目は、親の条件を 1 つでも満たさない間は非活性になり、押すと満たしていない最初の条件の message を出す。
 * 「ビュワーを使う」の条件は requireViewer が VIEWER_INDEPENDENT_KEYS 以外の全項目へ足す。
 * (子は親を requires に持つ。別のタブの親を持つ項目もある) reveal の各項目は親の choice の requires に従い、
 * 自分の requires (1 つ) を持てばそれを後ろに足す。
 * warnAt と warning を持つ range は、値が warnAt 以上のとき値を警告の色にし、下に warning を出す。
 * choice の値は select の都合で文字列にしてある。保存時の型は SETTINGS_DEFAULTS の既定値の型から
 * 描画側が導く (数値の項目なら Number() へ戻す) ので、ここに型の印は持たない。
 * @param {object} strings 文言のカタログ
 * @returns {readonly object[]} 見出しごとの項目
 */
export function createSections(strings) {
	const h = strings.popup.headings;
	const f = strings.popup.fields;
	const needsViewer = requirement('enabled', strings);
	const needsSidebar = requirement('showSidebar', strings);
	const needsSlideshow = requirement('slideshow', strings, { value: SLIDESHOW_MODES.OFF, label: f.slideshow.off.label });
	return requireViewer([
		Object.freeze({
			heading: h.viewer,
			fields: Object.freeze([
				toggleField('enabled', strings, {
					// ビュワーを使う画面。「ビュワーを使う」がオフのときはどれも効かないので、子として下に並べる
					children: Object.freeze(['viewerOnUser', 'viewerOnHome', 'viewerOnSearch']
						.map((key) => toggleField(key, strings, { requires: needsViewer }))),
				}),
				toggleField('showSidebar', strings, {
					children: Object.freeze([
						choiceField('sidebarScroll', [
							{ value: SIDEBAR_SCROLL.COMMENTS, ...f.sidebarScroll.comments },
							{ value: SIDEBAR_SCROLL.WHOLE, ...f.sidebarScroll.whole },
						], strings, { requires: needsSidebar }),
						// フォローボタンはサイドバーにあるので、サイドバーを出さない間は効かない
						toggleField('recommendOnFollow', strings, { requires: needsSidebar }),
					]),
				}),
			]),
		}),
		Object.freeze({
			heading: h.image,
			fields: Object.freeze([
				choiceField('imageQuality', [
					{ value: IMAGE_QUALITY.REGULAR, ...f.imageQuality.regular },
					{ value: IMAGE_QUALITY.ORIGINAL, ...f.imageQuality.original },
				], strings),
				prefetchField(strings),
				toggleField('prefetchNeighbor', strings),
				toggleField('clickZoom', strings),
			]),
		}),
		Object.freeze({
			heading: h.userPage,
			fields: Object.freeze([
				toggleField('hidePickup', strings),
				choiceField('infiniteScroll', [
					{ value: INFINITE_SCROLL.OFF, ...f.infiniteScroll.off },
					{ value: INFINITE_SCROLL.ON_REACH, ...f.infiniteScroll.onReach },
					{ value: INFINITE_SCROLL.PREFETCH, ...f.infiniteScroll.ahead },
				], strings),
			]),
		}),
		Object.freeze({
			heading: h.controls,
			fields: Object.freeze([
				toggleField('closeOnBackdrop', strings),
				choiceField('navZones', [
					{ value: NAV_ZONES.OFF, ...f.navZones.off },
					{ value: NAV_ZONES.HORIZONTAL, ...f.navZones.horizontal },
					{ value: NAV_ZONES.VERTICAL, ...f.navZones.vertical },
					{ value: NAV_ZONES.BOTH, ...f.navZones.both },
				], strings),
				choiceField('gridTabSkip', [
					{ value: GRID_TAB_SKIP.BOTH, ...f.gridTabSkip.both },
					{ value: GRID_TAB_SKIP.TITLE, ...f.gridTabSkip.title },
					{ value: GRID_TAB_SKIP.NONE, ...f.gridTabSkip.none },
				], strings),
			]),
		}),
		Object.freeze({
			heading: h.slideshow,
			fields: Object.freeze([
				choiceField('slideshow', [
					{ value: SLIDESHOW_MODES.OFF, ...f.slideshow.off },
					{ value: SLIDESHOW_MODES.WORK, ...f.slideshow.work },
					{ value: SLIDESHOW_MODES.SEQUENCE, ...f.slideshow.sequence },
				], strings),
				slideshowIntervalField(strings, needsSlideshow),
				toggleField('slideshowLoop', strings, { requires: needsSlideshow }),
			]),
		}),
	], strings);
}
