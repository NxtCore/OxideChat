import type {Locator} from '@playwright/test';
import {ONE_PIXEL_PNG} from './constants';

export async function pasteImage(target: Locator, text = ''): Promise<boolean> {
	return target.evaluate(
		(element, {bytes, text}) => {
			const clipboardData = new DataTransfer();
			clipboardData.items.add(new File([new Uint8Array(bytes)], 'pasted.png', {type: 'image/png'}));
			if (text) clipboardData.setData('text/plain', text);
			return !element.dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true}));
		},
		{bytes: [...ONE_PIXEL_PNG], text}
	);
}
