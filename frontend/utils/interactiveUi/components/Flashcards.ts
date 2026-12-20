import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Flashcards',
	pack: 'core',
	group: 'study',
	props: ['title', 'bind', 'cards'],
	selfClosing: true,
	prompt: '<Flashcards title="" cards={[{front: "", back: ""}]} />',
	toMarkdown: ({props}) => {
		const rawCards = Array.isArray(props.cards) ? props.cards : [];
		const lines: string[] = [];
		const title = asString(props.title);
		if (title) lines.push(`#### ${title}`);
		const cardLines: string[] = [];
		for (const card of rawCards) {
			if (!card || typeof card !== 'object' || Array.isArray(card)) continue;
			const rec = card as Record<string, unknown>;
			const front = asString(rec.front) || asString(rec.question) || asString(rec.term);
			const back = asString(rec.back) || asString(rec.answer) || asString(rec.definition);
			if (front || back) cardLines.push(`- **${front}** — ${back}`);
		}
		if (cardLines.length > 0) lines.push(cardLines.join('\n'));
		return lines.join('\n\n');
	},
});
