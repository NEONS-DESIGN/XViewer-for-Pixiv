/**
 * 英語の文言カタログのうち、設定画面 (popup) だけが使う節。(theme / licenses / popup)
 * content script の束に入れないため en.js から分けてある。popup はこの節だけを読む。
 * 形は ja-popup.js と必ず揃える。ずれは test/i18n/catalog.test.js が落とす。
 */
export default {
	theme: {
		TO_LIGHT: 'Switch to light mode',
		TO_DARK: 'Switch to dark mode',
	},
	licenses: {
		disclaimer: {
			brief: 'An unofficial extension for pixiv. See the Licenses tab for details.',
			body: [
				'This is an unofficial extension developed using the pixiv platform. It is not created or distributed by pixiv Inc. It is not affiliated with, endorsed by, sponsored by, or approved by pixiv Inc.',
				'You use this extension entirely at your own risk.',
				'pixiv and its related services may revise, change, or discontinue features and content without notice, and this extension may stop working when that happens.',
			],
		},
		notes: {
			'Material Symbols': 'Icon shapes used throughout the interface',
			'Font Awesome Free': 'Brand logos in the share menu. Only the shapes are extracted from the SVG files; the shapes themselves are unmodified. Each logo is a trademark of its respective owner',
		},
	},
	popup: {
		TABS_LABEL: 'Switch what is shown',
		/**
		 * 既定の選択肢の見出しに印を付ける。
		 * @param {string} label 選択肢の見出し
		 * @returns {string} 印を付けた見出し
		 */
		withDefault: (label) => `${label} (default)`,
		/** 親の項目がオフなので操作できない項目を押したときの警告 */
		dependency: {
			/**
			 * 親のスイッチをオンにするよう促す。
			 * @param {string} label 親の項目の見出し
			 * @returns {string} 警告
			 */
			turnOn: (label) => `Turn on "${label}".`,
			/**
			 * 親の選択肢で「オフ」以外を選ぶよう促す。
			 * @param {string} label 親の項目の見出し
			 * @param {string} off 親の選択肢のうちオフに当たるものの見出し
			 * @returns {string} 警告
			 */
			chooseOther: (label, off) => `Choose something other than "${off}" in "${label}".`,
		},
		SAVE_FAILED: 'Could not save. Check your browser’s settings sync.',
		RESET_FAILED: 'Could not reset. Check your browser’s settings sync.',
		tabs: {
			settings: 'Settings',
			advanced: 'Advanced',
			license: 'Licenses',
		},
		licenseHeadings: {
			disclaimer: 'Disclaimer',
			project: 'License of this extension',
			thirdParty: 'Bundled third-party works',
		},
		reset: {
			label: 'Reset settings',
			description: 'Restores every setting, including the color theme, to its default.',
			cancel: 'Cancel',
			confirm: 'Reset',
		},
		headings: {
			viewer: 'Viewer',
			image: 'Images',
			userPage: 'User pages',
			controls: 'Controls',
			slideshow: 'Auto-advance',
			comments: 'Comments',
		},
		fields: {
			enabled: {
				label: 'Use the viewer',
				description: 'Turn this off to return to pixiv’s standard behavior.',
			},
			viewerOnUser: {
				label: 'Use on user pages',
				description: 'Show the viewer when you open an artwork from a user page’s artwork list.',
			},
			viewerOnHome: {
				label: 'Use on the home page',
				description: 'Show the viewer for artworks on pixiv’s home (Home / Illustrations / Manga tabs).',
			},
			viewerOnSearch: {
				label: 'Use on search results',
				description: 'Show the viewer when you open an artwork from search results (tag pages and the search screen).',
			},
			showSidebar: {
				label: 'Show the sidebar',
				description: 'Shows the caption, tags, like count, and comments beside the image. When off, a link to the artwork page appears next to the close button.',
			},
			sidebarScroll: {
				label: 'Sidebar scrolling',
				description: 'How the sidebar scrolls vertically.',
				comments: {
					label: 'Scroll comments only',
					description: 'Keeps the caption and tags in place and scrolls only the comment list.',
				},
				whole: {
					label: 'Scroll the whole sidebar',
					description: 'Scrolls the caption through to the comments as one column. Even with a long caption, you can read straight through to the comments.',
				},
			},
			recommendOnFollow: {
				label: 'Show recommended users after following',
				description: 'When you follow someone from the sidebar, pixiv\'s "Recommended users" panel appears at the bottom of the page. It opens behind the viewer, so close the viewer to use it.',
			},
			imageQuality: {
				label: 'Image resolution',
				description: 'The size of the images the viewer loads.',
				regular: {
					label: 'Standard (1200px long edge)',
					description: 'Lighter to load and suits everyday browsing.',
				},
				original: {
					label: 'Original',
					description: 'Sharper, but heavier to load.',
				},
			},
			prefetch: {
				label: 'Prefetch',
				description: 'Loading upcoming images ahead of time makes switching faster.',
				/**
				 * 先読みの「カスタム」の選択肢。枚数は選択肢の下に出るレンジで選ぶ。
				 * @param {number} min 選べる最小の枚数
				 * @param {number} max 選べる最大の枚数
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				custom: (min, max) => ({ label: 'Custom', description: `Choose how many images to prefetch each way, from ${min} to ${max}.` }),
				none: {
					label: 'Off',
					description: 'Loads on every switch. Uses less data.',
				},
				/**
				 * 先読みする枚数の選択肢。
				 * 文言を添字で手書きすると PREFETCH_CHOICES の並びを変えたときに黙ってずれるので、値から作る。
				 * @param {number} count 前後に先読みする枚数 (1 以上)
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				some: (count) => (count === 1
					? { label: '1 image each way', description: 'Loads only the adjacent image ahead.' }
					: {
						label: `${count} images each way`,
						description: `Loads ${count} images ahead in each direction. Smoother when browsing continuously.`,
					}),
			},
			prefetchCustom: {
				label: 'Images to prefetch',
				warning: 'Prefetching many images uses a lot of memory.',
			},
			sidebarWidth: {
				label: 'Sidebar width',
				description: 'Width of the sidebar shown on the right when the window is wide.',
				/**
				 * 選択肢の見出し。値から作る。
				 * @param {number} value 選択肢の値
				 * @returns {string} 見出し
				 */
				option: (value) => `${value}px`,
			},
			sidebarDrawerMax: {
				label: 'Pulled-out sidebar width',
				description: 'Maximum width, relative to the window, of the sidebar you pull out when the window is narrow (900px wide or less).',
				/**
				 * 選択肢の見出し。値から作る。
				 * @param {number} value 選択肢の値
				 * @returns {string} 見出し
				 */
				option: (value) => `${value}%`,
			},
			backdropMode: {
				label: 'Background darkness',
				description: 'How dark the black layer behind the image is. Lower values let the page behind show through.',
				theme: {
					label: 'Match the theme',
					description: '92% in dark mode, 88% in light mode.',
				},
				/**
				 * 「カスタム」の選択肢。値は選択肢の下に出るレンジで選ぶ。
				 * @param {number} min 選べる最小の値 (%)
				 * @param {number} max 選べる最大の値 (%)
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				custom: (min, max) => ({ label: 'Custom', description: `Choose the darkness from ${min}% to ${max}%.` }),
			},
			backdropOpacity: {
				label: 'Darkness',
				/**
				 * 値の読み方。レンジの今の値・目盛り・既定の選択肢の見出しに使う。
				 * @param {number} value 値 (%)
				 * @returns {string} 読み
				 */
				option: (value) => `${value}%`,
			},
			navZoneMode: {
				label: 'Edge click area width',
				description: 'Width of the edges used for edge-click navigation, relative to the image area. With Custom, you can set the left/right edges and the top/bottom edges separately.',
				/**
				 * 「カスタム」の選択肢。値は選択肢の下に出るレンジで選ぶ。
				 * @param {number} min 選べる最小の値 (%)
				 * @param {number} max 選べる最大の値 (%)
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				custom: (min, max) => ({ label: 'Custom', description: `Choose the left/right and top/bottom widths separately, from ${min}% to ${max}%.` }),
			},
			navZoneSize: {
				label: 'Left/right width',
				/**
				 * 値の読み方。レンジの今の値・目盛り・既定の選択肢の見出しに使う。
				 * @param {number} value 値 (%)
				 * @returns {string} 読み
				 */
				option: (value) => `${value}%`,
			},
			navZoneSizeVertical: {
				label: 'Top/bottom width',
				/**
				 * 値の読み方。レンジの今の値・目盛り・既定の選択肢の見出しに使う。
				 * @param {number} value 値 (%)
				 * @returns {string} 読み
				 */
				option: (value) => `${value}%`,
			},
			zoomZoneMode: {
				label: 'Actual-size click area width',
				description: 'Width of the left and right edges used to turn pages in actual-size view.',
				/**
				 * 「カスタム」の選択肢。値は選択肢の下に出るレンジで選ぶ。
				 * @param {number} min 選べる最小の値 (%)
				 * @param {number} max 選べる最大の値 (%)
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				custom: (min, max) => ({ label: 'Custom', description: `Choose the width from ${min}% to ${max}%.` }),
			},
			zoomZoneSize: {
				label: 'Width',
				/**
				 * 値の読み方。レンジの今の値・目盛り・既定の選択肢の見出しに使う。
				 * @param {number} value 値 (%)
				 * @returns {string} 読み
				 */
				option: (value) => `${value}%`,
			},
			commentPageSize: {
				label: 'Comments loaded at once',
				description: 'Number of comments loaded when an artwork opens and when you press "Show more". Applies from the next artwork you open.',
				/**
				 * 選択肢の見出し。値から作る。
				 * @param {number} value 選択肢の値
				 * @returns {string} 見出し
				 */
				option: (value) => `${value} comments`,
			},
			prefetchNeighbor: {
				label: 'Also prefetch the adjacent artwork',
				description: 'After an artwork finishes showing, prefetches just one artwork you may move to next with ↑ ↓. Moving is faster, but data is used even if you close without moving.',
			},
			clickZoom: {
				label: 'Click to view at actual size',
				description: 'Clicking the image opens it at actual size, filling the screen. (The same as a pixiv artwork page) Click the left or right edge or press the arrow keys to turn the page, and click again or press Esc to go back. This loads original-size images regardless of the resolution set above.',
			},
			hidePickup: {
				label: 'Hide the Pickup section',
				description: 'Hides the "Pickup" section on the profile home so the artwork grid is visible right away.',
			},
			infiniteScroll: {
				label: 'Infinite scroll',
				description: 'Replaces paging on the illustration and manga lists with continuous loading.',
				off: {
					label: 'Off',
					description: 'Keeps pixiv’s standard pager (1 2 3 …).',
				},
				onReach: {
					label: 'Load when you reach the bottom',
					description: 'Loads the next page once you reach the bottom. Uses less data, but you wait a moment.',
				},
				ahead: {
					label: 'Always keep one page ahead',
					description: 'Queues the next page one screen before the bottom, so you never wait.',
				},
			},
			closeOnBackdrop: {
				label: 'Click the background to close',
				description: 'Clicking outside the image closes the viewer. Turn this off if you close it by accident.',
			},
			navZones: {
				label: 'Click the edges to navigate',
				description: 'Click near the edges of the viewer to turn pages or switch artworks. The cursor turns into an arrow there.',
				off: {
					label: 'Off',
					description: 'Use only the arrow buttons and keys.',
				},
				horizontal: {
					label: 'Left/right: pages',
					description: 'Click the left or right edge to go to the previous or next page. Works on top of the image too.',
				},
				vertical: {
					label: 'Top/bottom: artworks',
					description: 'Click the top or bottom edge to go to the previous or next artwork. Turn pages with the arrow buttons.',
				},
				both: {
					label: 'Left/right: pages, top/bottom: artworks',
					description: 'Left and right turn pages, top and bottom switch artworks. The corners belong to left and right.',
				},
			},
			slideshow: {
				label: 'Auto-advance',
				description: 'Moves to the next page automatically at a set interval. A control bar appears below the viewer.',
				off: {
					label: 'Off',
					description: 'Advance by hand.',
				},
				work: {
					label: 'Within a work',
					description: 'Stops after the last page.',
				},
				sequence: {
					label: 'Continue to next work',
					description: 'After the last page, moves on to the next work.',
				},
			},
			slideshowInterval: {
				label: 'Interval',
				description: 'Time until the next page. Counted from when the image is shown.',
				/**
				 * 間隔の選択肢の見出し。
				 * @param {number} seconds 秒数
				 * @returns {string} 見出し
				 */
				option: (s) => `${s} s`,
				/**
				 * 間隔の「カスタム」の選択肢。秒数は選択肢の下に出るレンジで選ぶ。
				 * @param {number} min 選べる最小の秒数
				 * @param {number} max 選べる最大の秒数
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				custom: (min, max) => ({ label: 'Custom', description: `Choose from ${min} to ${max} seconds in 0.5-second steps.` }),
			},
			slideshowIntervalCustom: {
				label: 'Interval',
				option: (s) => `${s} s`,
			},
			slideshowLoop: {
				label: 'Loop',
				description: 'Returns to the start after the last one. Within a work, goes back to page 1; with next work, back to the first work in the list.',
			},
			slideshowControlsTransparency: {
				label: 'Control bar transparency',
				description: 'The higher the value, the more the image behind shows through the control bar’s background.',
				/**
				 * 値の読み方。レンジの今の値・目盛りに使う。
				 * @param {number} value 値
				 * @returns {string} 読み
				 */
				option: (value) => `${value}%`,
			},
			slideshowControlsBlur: {
				label: 'Control bar background blur',
				description: 'Blurs the image showing through the control bar. Stronger blur makes the buttons easier to make out.',
				/**
				 * 値の読み方。レンジの今の値・目盛りに使う。
				 * @param {number} value 値
				 * @returns {string} 読み
				 */
				option: (value) => `${value}px`,
			},
			slideshowButtonsTransparency: {
				label: 'Control bar button transparency',
				description: 'The higher the value, the more see-through the background of the buttons on the control bar.',
				/**
				 * 値の読み方。レンジの今の値・目盛りに使う。
				 * @param {number} value 値
				 * @returns {string} 読み
				 */
				option: (value) => `${value}%`,
			},
			slideshowButtonsBlur: {
				label: 'Control bar button background blur',
				description: 'Blurs whatever shows through the buttons.',
				/**
				 * 値の読み方。レンジの今の値・目盛りに使う。
				 * @param {number} value 値
				 * @returns {string} 読み
				 */
				option: (value) => `${value}px`,
			},
			slideshowControlsHide: {
				label: 'Time until the control bar hides',
				description: 'Hides the control bar when the mouse has not moved for this long. It comes back when you move the mouse.',
				always: {
					label: 'Always show',
					description: 'Never hides the control bar.',
				},
				/**
				 * 「カスタム」の選択肢。秒数は選択肢の下に出るレンジで選ぶ。
				 * @param {number} min 選べる最小の秒数
				 * @param {number} max 選べる最大の秒数
				 * @returns {{label: string, description: string}} 選択肢の文言
				 */
				custom: (min, max) => ({ label: 'Custom', description: `Choose from ${min} to ${max} seconds in 0.5-second steps. At 0 seconds, the bar appears only while the cursor is over its position.` }),
			},
			slideshowControlsHideSeconds: {
				label: 'Time',
				/**
				 * 値の読み方。レンジの今の値・目盛り・既定の選択肢の見出しに使う。
				 * @param {number} value 値
				 * @returns {string} 読み
				 */
				option: (value) => `${value} s`,
			},
			gridTabSkip: {
				label: 'Tab movement in the grid',
				description: 'What Tab skips when moving to the next artwork.',
				both: {
					label: 'Skip bookmark and title',
					description: 'On user pages, a card steps through thumbnail, bookmark, then title. Skipping them moves to the next artwork with a single Tab. On the home page and in search results, artist links are not skipped.',
				},
				title: {
					label: 'Skip the title only',
					description: 'The bookmark stays clickable in the grid.',
				},
				none: {
					label: 'Do not skip',
					description: 'Keeps pixiv’s standard order.',
				},
			},
		},
	},
};
