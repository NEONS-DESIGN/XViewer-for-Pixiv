/**
 * 日時を部品 (年・月・日・時・分) に分ける。並べ方と区切りは言語ごとのカタログが決める。
 */
import { DISPLAY_TIME_ZONE } from '../common/constants.js';

/**
 * 作った Intl.DateTimeFormat の使い回し。ロケールと月・日の形をキーにする。
 */
const formatters = new Map();

/**
 * 条件に合う Intl.DateTimeFormat を返す。無ければ作って覚える。
 * (作るのは重く、カタログは使わない言語の分も読まれるので、最初に使うときまで作らない)
 * @param {string} locale ロケール (ja-JP など)
 * @param {'numeric'|'2-digit'|'short'} month 月の形
 * @param {'numeric'|'2-digit'} day 日の形
 * @returns {Intl.DateTimeFormat} 書式。時刻は 24 時間の 2 桁
 */
function formatterFor(locale, month, day) {
	const key = `${locale}/${month}/${day}`;
	let formatter = formatters.get(key);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat(locale, {
			timeZone: DISPLAY_TIME_ZONE,
			year: 'numeric',
			month,
			day,
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23',
		});
		formatters.set(key, formatter);
	}
	return formatter;
}

/**
 * 日時を部品に分ける。時刻は 24 時間の 2 桁。
 * @param {Date} date 日時
 * @param {string} locale ロケール (ja-JP など)
 * @param {'numeric'|'2-digit'|'short'} month 月の形。(short は月名の短縮形)
 * @param {'numeric'|'2-digit'} day 日の形
 * @returns {Record<string, string>} year / month / day / hour / minute などの部品
 */
export function dateParts(date, locale, month, day) {
	return Object.fromEntries(formatterFor(locale, month, day).formatToParts(date).map(({ type, value }) => [type, value]));
}
