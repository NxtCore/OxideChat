import type {EasterEgg} from '~/types/generated/EasterEgg';
import type {ComposerModel} from '~/types/presets';
import {isArena, providerModelId} from '~/utils/presets';

export const CHONKS: EasterEgg[] = ['le_chonk', 'nano', 'flash'];

/** Pixel rows of each cat: `o` outline, `b` fur, `p` nose and ears, `E` eye only while awake, `X` eye always. */
export const CHONK_PIXELS: Record<EasterEgg, string[]> = {
	le_chonk: [
		'.....o..........o.......',
		'....opo........opo......',
		'...obbboooooooobbbo.....',
		'..obbbbbbbbbbbbbbbbo....',
		'.obbbEEbbbbbbbEEbbbbo...',
		'.obbbXXbbbbbbbXXbbbbbo..',
		'obbbbbbbbbpbbbbbbbbbbbo.',
		'obbbbbbbbbbbbbbbbbbbbbbo',
		'obbbbbbbbbbbbbbbbbbbbbbo',
		'obbbbbbbbbbbbbbbbbbbbbbo',
		'.obbbbbbbbbbbbbbbbbbbbo.',
		'..oooooooooooooooooooo..',
	],
	nano: ['.o.....o.', 'opo...opo', 'obbooobbo', 'obEbbbEbo', 'obXbpbXbo', 'obbbbbbbo', '.obbbbbo.', '..ooooo..'],
	flash: [
		'..............o.o.',
		'.............opopo',
		'oo..........obbbbo',
		'.ooooooooooobbEbbo',
		'..obbbbbbbbbbbXbpo',
		'..obbbbbbbbbbbbbo.',
		'..obbbbbbbbbbbbo..',
		'.obo.obo...obo.obo',
		'oo..oo.....oo..oo.',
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
