import {defineUiComponent} from '../define';
import {asNumber, asString} from '../values';

export default defineUiComponent({
	name: 'Quiz',
	pack: 'core',
	group: 'study',
	props: ['title', 'bind', 'questions'],
	selfClosing: true,
	prompt: '<Quiz title="" questions={[{question: "", options: ["A", "B"], answer: 0, hint: "", explanation: ""}]} />',
	toMarkdown: ({props}) => {
		const rawQuestions = Array.isArray(props.questions) ? props.questions : [];
		const lines: string[] = [];
		const title = asString(props.title);
		if (title) lines.push(`#### ${title}`);
		rawQuestions.forEach((q, idx) => {
			if (!q || typeof q !== 'object' || Array.isArray(q)) return;
			const rec = q as Record<string, unknown>;
			const question = asString(rec.question);
			if (!question) return;
			const options = Array.isArray(rec.options) ? rec.options.map(o => asString(o)).filter(Boolean) : [];
			const rawAnswer = rec.answer;
			const answerIdx = typeof rawAnswer === 'string' ? options.findIndex(o => o === rawAnswer) : Math.trunc(asNumber(rawAnswer, -1));
			const block = [`${idx + 1}. **${question}**`];
			for (let oi = 0; oi < options.length; oi++) {
				block.push(`   - [${oi === answerIdx ? 'x' : ' '}] ${options[oi]}`);
			}
			const explanation = asString(rec.explanation);
			if (explanation) block.push(`   - ${explanation}`);
			lines.push(block.join('\n'));
		});
		return lines.join('\n\n');
	},
});
