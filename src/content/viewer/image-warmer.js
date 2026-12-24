/**
 * 作品 1 つ分の 1 枚目を、表示より先に読んでおく枠。
 * Image を 1 つだけ持ち、src を差し替えて使い回す。画面には出さない。
 * 同じ文書で同じ URL を読むので、表示する側の img は読みかけ・読み終わりの分をそのまま使う。
 */
import { assignImageSrc } from '../../common/image-source.js';
import { safeCdnUrl } from '../../pixiv/endpoints.js';

/**
 * @typedef {object} ImageWarmer
 * @property {(workId: string, url: string|null|undefined) => void} warm 読み始める。前の分は止める。CDN を指さない URL は何もしない
 * @property {(workId: string) => void} keepOnly 指定した作品の分だけを残し、別の作品の分なら止める
 * @property {(workId: string) => boolean} isWarming 指定した作品の分を読ませているか
 * @property {() => void} stop 読み込みを止めて空にする
 */

/**
 * 枠を作る。
 * @param {() => HTMLImageElement} createImage Image の工場
 * @param {'high'|'low'} priority 読み込みの優先度 (fetchPriority)
 * @returns {ImageWarmer}
 */
export function createImageWarmer(createImage, priority) {
	/** @type {HTMLImageElement|null} */
	let image = null;
	/** @type {string|null} 読ませている作品の ID */
	let warmedId = null;

	/**
	 * 読み込みを止めて空にする。
	 * @returns {void}
	 */
	function stop() {
		if (warmedId === null) return;
		assignImageSrc(image, '');
		warmedId = null;
	}

	return {
		warm(workId, url) {
			const safe = safeCdnUrl(url);
			if (!safe) return;
			if (!image) {
				image = createImage();
				image.fetchPriority = priority;
			}
			assignImageSrc(image, safe);
			warmedId = String(workId);
		},
		keepOnly(workId) {
			if (warmedId !== String(workId)) stop();
		},
		isWarming: (workId) => warmedId === String(workId),
		stop,
	};
}
