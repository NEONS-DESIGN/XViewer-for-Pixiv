import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createImageWarmer } from '../../../src/content/viewer/image-warmer.js';

const URL_A = 'https://i.pximg.net/img-master/img/a.jpg';
const URL_B = 'https://i.pximg.net/img-master/img/b.jpg';

/**
 * 枠と、作られた Image の記録を用意する。
 * @returns {{warmer: object, images: object[]}} 一式
 */
function setup() {
	const images = [];
	const warmer = createImageWarmer(() => {
		const image = { src: '', fetchPriority: 'auto' };
		images.push(image);
		return image;
	}, 'high');
	return { warmer, images };
}

test('Image を 1 つだけ作り、src を差し替えて使い回す', () => {
	const { warmer, images } = setup();
	warmer.warm('1', URL_A);
	warmer.warm('2', URL_B);
	assert.deepEqual(images, [{ src: URL_B, fetchPriority: 'high' }]);
	assert.equal(warmer.isWarming('2'), true);
	assert.equal(warmer.isWarming('1'), false);
});

test('CDN を指さない URL では Image を作らない', () => {
	const { warmer, images } = setup();
	for (const url of [null, undefined, '', 'https://example.com/a.jpg']) warmer.warm('1', url);
	assert.equal(images.length, 0);
	assert.equal(warmer.isWarming('1'), false);
});

test('keepOnly は同じ作品の分を残し、別の作品の分を止める', () => {
	const { warmer, images } = setup();
	warmer.warm('1', URL_A);
	warmer.keepOnly('1');
	assert.equal(images[0].src, URL_A);
	warmer.keepOnly('2');
	assert.equal(images[0].src, '');
	assert.equal(warmer.isWarming('1'), false);
});

test('空のまま stop しても落ちない', () => {
	assert.doesNotThrow(() => setup().warmer.stop());
});
