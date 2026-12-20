import {defineUiComponent} from '../define';
import {asString, quizQuestion} from '../values';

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
			const parsed = quizQuestion(q);
			if (!parsed) return;
			const block = [`${idx + 1}. **${parsed.question}**`];
			for (let oi = 0; oi < parsed.options.length; oi++) {
				block.push(`   - [${oi === parsed.answer ? 'x' : ' '}] ${parsed.options[oi]}`);
			}
			if (parsed.explanation) block.push(`   - ${parsed.explanation}`);
			lines.push(block.join('\n'));
		});
		return lines.join('\n\n');
	},
});
