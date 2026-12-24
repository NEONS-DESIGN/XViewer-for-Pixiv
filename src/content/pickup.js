/**
 * プロフィールのホームに出る「ピックアップ」欄を隠す。
 *
 * 隠すのは style を 1 枚差し込むだけで行い、要素を消したり属性を足したりはしない。
 * (React の描き直しに追従させ、ちらつかせないため)
 *
 * 欄が出るのはホームタブだけだが、content script は www.pixiv.net 全体で走るため、
 * 今のパスを呼び出し側 (main.js) から受け取り、ホームのときだけ効かせる。
 */
import { isProfileHome } from './page.js';
import { PICKUP_SECTION_SELECTOR } from '../common/constants.js';
import { createStyleHandle } from '../common/style-injector.js';

/** 差し込む style 要素の id。二重注入を防ぐ目印も兼ねる。 */
export const PICKUP_STYLE_ID = 'xviewer-hide-pickup';

/**
 * light DOM へ差し込む CSS。
 * pixiv 側の指定に競り負けないよう !important を付ける。
 * 他所の見た目は変えないので、規則はこの 1 本だけに留める。
 */
export const PICKUP_HIDE_CSS = `
${PICKUP_SECTION_SELECTOR} {
	display: none !important;
}
`;

/**
 * ピックアップ欄を隠す CSS の出し入れを受け持つ。
 * 作った時点では何もせず、sync() か setActive(true) で初めて差し込む。
 * 失敗しても欄が隠れないだけでページは読めるので、投げずに戻る。(style-injector が受ける)
 * @param {Document} doc 対象のドキュメント
 * @returns {{setActive: (active: boolean) => void, sync: (now: {enabled: boolean, path: string, isModal: boolean}) => void,
 *   isActive: () => boolean, dispose: () => void}} 出し入れ
 */
export function attachPickupHider(doc) {
	const style = createStyleHandle(doc, PICKUP_STYLE_ID, PICKUP_HIDE_CSS, 'pickup hide');
	/** 見えているページ (モーダルを開いている間はその後ろのページ) がプロフィールのホームか */
	let onHome = false;

	/**
	 * 隠すかどうかを切り替える。
	 * @param {boolean} active true で差し込み、false で外す
	 * @returns {void}
	 */
	function setActive(active) {
		if (active) style.show();
		else style.hide();
	}

	return {
		setActive,
		/**
		 * 設定と今のページに合わせる。
		 * モーダルを開いている間の URL は作品ページなので使わず、開く前に見ていたページで決める。
		 * @param {object} now 今の状態
		 * @param {boolean} now.enabled 欄を隠す設定か
		 * @param {string} now.path location.pathname
		 * @param {boolean} now.isModal 自分のモーダルを開いている最中か
		 * @returns {void}
		 */
		sync({ enabled, path, isModal }) {
			if (!isModal) onHome = isProfileHome(path);
			setActive(enabled && onHome);
		},
		isActive: style.isActive,
		dispose: style.dispose,
	};
}
