import type {EasterEgg} from '../../frontend/types/generated/EasterEgg';
import type {ComposerModel} from '../../frontend/types/presets';
import {isArena, providerModelId} from '../../frontend/utils/presets';

export const CHONKS: EasterEgg[] = ['le_chonk', 'nano', 'flash'];

/** Mistral fire-ramp palette for the Chonk cats (`E` blends into orange fur `o` while asleep). */
export const CHONK_PALETTE: Record<string, string> = {
	y: '#FFD800',
	a: '#FFAF00',
	o: '#FF8205',
	d: '#FA500F',
	r: '#E10500',
	c: '#FFF3D6',
	k: '#1C1917',
	E: '#1C1917',
	X: '#1C1917',
};

/** Pixel rows of each cat in Mistral's 5-band warm palette (`y`/`a`/`o`/`d`/`r`), cream (`c`), ink (`k`), awake eye (`E`), and eye/eyelid (`X`). */
export const CHONK_PIXELS: Record<EasterEgg, string[]> = {
	le_chonk: [
		'..yy.......yy.........',
		'..yryy...yyry.........',
		'.aaaaaaaaaaaaa........',
		'.aaadaadaadaaa....yy..',
		'.oooEEoooEEooo....aaa.',
		'.oooXXoooXXoooooo..oo.',
		'ooooccckcccooooooo.oo.',
		'ddddccccccdddrddrdddd.',
		'ddddccccccdddrddrddd..',
		'ddddccccccdddrddrddd..',
		'.rrrrccccrrrrrrrrrr...',
		'..rrccrrccrrrrrrrr....',
	],
	nano: [
		'.yy.......yy.',
		'.yryy...yyry.',
		'.aaaaaaaaaaa.',
		'.aaadadadaaa.',
		'oooEEoooEEooo',
		'oooXXoooXXooo',
		'oooccckcccooo',
		'.dddcccccddd.',
		'.rrrrrrrrrrr.',
		'..ccrrrrrcc..',
	],
	flash: [
		'............yy..yy..',
		'............yryyry..',
		'yyy........aaaaaaaa.',
		'..aaa.....aaadadaaa.',
		'...oooo...oooooEEoo.',
		'....oooooooooooXXoor',
		'....dddrddrdddddccc.',
		'....dddrddrdddddcc..',
		'....rrrrrrrrrrrrr...',
		'...rr..rr...rr..rr..',
		'..cc..cc.....cc..cc.',
	],
};

/** Alternate stride frame for running cats (tucked mid-gallop). */
export const CHONK_RUN_PIXELS: Partial<Record<EasterEgg, string[]>> = {
	flash: [
		'............yy..yy..',
		'............yryyry..',
		'.yyy.......aaaaaaaa.',
		'...aaa....aaadadaaa.',
		'...oooo...oooooEEoo.',
		'....oooooooooooXXoor',
		'....dddrddrdddddccc.',
		'....dddrddrdddddcc..',
		'....rrrrrrrrrrrrr...',
		'.....rr.rr.rr.rr....',
		'.....cc.cc.cc.cc....',
	],
};

const CHONK_IDS: [RegExp, EasterEgg][] = [
	[/mistral-large-4(?!\d)/, 'le_chonk'],
	[/mistral-5(-0)?-nano/, 'nano'],
	[/mistral-5(-0)?-flash/, 'flash'],
];

/** The cat behind a model of Mistral's Chonk family, by its provider model ID (`mistral-large-4`, `mistralai/mistral-5-nano`, ...), or `null`. */
export function chonkOf(model: ComposerModel | null | undefined): EasterEgg | null {
	if (!model || isArena(model.preset)) return null;
	const id = providerModelId(model).toLowerCase();
	return CHONK_IDS.find(([pattern]) => pattern.test(id))?.[1] ?? null;
}
