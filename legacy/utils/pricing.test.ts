import {expect, test} from 'bun:test';
import type {PriceSheet} from '../types/generated/PriceSheet';
import {draftFromSheet, sheetFromDraft} from './pricing';

test('editing a price keeps the video rates the editor does not show', () => {
	const sheet: PriceSheet = {input: 0, output: 0, per_video_second: 0.4, video_rates: [{resolution: '4k', per_second: 0.6}]};
	const draft = draftFromSheet(sheet);
	draft.rates.input = '1';
	expect(sheetFromDraft(draft)).toEqual({...sheet, input: 1});
});
