import {expect, test} from 'nsh/test';
import {isHandled} from '../lib/class-names.mjs';
import {cx} from '../lib/utils';

test('only classes without effect are still reported', () => {
	for (const name of ['max-h-[90vh]', 'overflow-y-auto', 'prose-sm', 'sr-only', '[&>svg]:h-full', 'w-(--reka-popover-trigger-width)']) {
		expect(isHandled(name)).toBe(true);
	}
	for (const name of ['w-[calc(100%-2rem)]', 'max-w-[65ch]', 'h-[min(460px,var(--reka-popover-content-available-height))]', 'no-such-class']) {
		expect(isHandled(name)).toBe(false);
	}
});

test('cx drops or translates what NSH does not know', () => {
	expect(cx('flex-shrink-0 overflow-y-auto')).toBe('shrink-0');
	expect(cx('max-h-[90vh]')).not.toContain('vh');
});
