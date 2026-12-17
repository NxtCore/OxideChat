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

/**
 * The cat behind a model of the Mistral "Chonk" family, or `null`.
 * shortcut: the IDs of Nano and Flash are not published yet, so any model whose ID or name says "chonk" counts; add their IDs once known.
 */
export function chonkOf(model: ComposerModel | null | undefined): EasterEgg | null {
	if (!model || isArena(model.preset)) return null;
	const name = model.level?.model?.display_name ?? model.preset?.base_model?.display_name ?? model.display_name;
	const text = `${providerModelId(model)} ${name}`.toLowerCase();
	if (!text.includes('chonk') && !text.includes('mistral-large-4')) return null;
	if (text.includes('nano')) return 'nano';
	if (text.includes('flash')) return 'flash';
	return 'le_chonk';
}
