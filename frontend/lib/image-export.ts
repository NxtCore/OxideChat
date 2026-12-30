import {Image, OffscreenCanvas} from 'nsh';
import {document, native, window} from './browser';
import {toPng as browserPng} from '../../legacy/utils/svgEdit';
import {imageSrcAllowed} from './image-src';
import {imageBlob} from './image-cache';
import {sessionAbortController} from '../../legacy/utils/inflight';

export function saveAs(url: string, filename: string) {
	Object.assign(document.createElement('a'), {href: url, download: filename}).click();
}

/** The file of a picture. Its original bytes, whatever their format: a PNG made on a canvas is often over the 8 MiB that NSH writes at once. */
export async function pictureFile(urls: string[], width: number, height: number): Promise<Blob> {
	if (urls.length !== 1) return toPng(urls, width, height);
	const controller = sessionAbortController();
	try {
		return await imageBlob(new URL(urls[0], window.location.origin).href, controller.signal);
	} finally {
		controller.abort();
	}
}

export async function toPng(urls: string[], width: number, height: number, background?: string): Promise<Blob> {
	if (!native) return browserPng(urls, width, height, background);
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d');
	if (background) {
		context.fillStyle = background;
		context.fillRect(0, 0, width, height);
	}
	const controller = sessionAbortController();
	const temporary: string[] = [];
	try {
		for (const url of urls) {
			if (!imageSrcAllowed(url, window.location.origin, true)) throw new Error('Invalid image source');
			let src = url;
			if (!/^(data|blob):/i.test(src)) {
				src = URL.createObjectURL(await imageBlob(url, controller.signal));
				temporary.push(src);
			}
			await Image.prefetch(src);
			controller.signal.throwIfAborted();
			context.drawImage(src, 0, 0, width, height);
		}
		const blob = await canvas.convertToBlob({type: 'image/png', scale: 1});
		controller.signal.throwIfAborted();
		return blob;
	} finally {
		controller.abort();
		for (const src of temporary) URL.revokeObjectURL(src);
	}
}
