import {Packer} from 'docx';
import path from 'node:path';
import {files, type EvalFile} from './files.ts';

const out = path.join(import.meta.dir, 'files');

function paragraphs(xml: string): string[] {
	const decode = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
	return [...xml.matchAll(/<w:p[ >].*?<\/w:p>/gs)].map(([paragraph]) => decode([...paragraph.matchAll(/<w:t(?: [^>]*)?>(.*?)<\/w:t>/gs)].map(match => match[1]).join('')));
}

function checkTasks(file: EvalFile, texts: string[]): void {
	for (const task of file.tasks) {
		if (task.select && !texts.includes(task.select)) throw new Error(`${file.name}/${task.id}: the selection is not a paragraph`);
		if (!task.answer && !task.changes && !task.review) throw new Error(`${file.name}/${task.id}: nothing says what is correct`);
		for (const change of task.changes ?? []) {
			const start = change.under ? texts.indexOf(change.under) + 1 : 0;
			const found = texts.slice(start).filter(text => text.includes(change.from)).length;
			if (change.under ? !texts[start]?.includes(change.from) : found !== 1) throw new Error(`${file.name}/${task.id}: "${change.from}" was found ${found} times`);
		}
	}
}

for (const file of files) {
	const target = path.join(out, `${file.name}.docx`);
	await Bun.write(target, await Packer.toBuffer(file.build()));
	const xml = await Bun.$`unzip -p ${target} word/document.xml`.quiet().text();
	const texts = paragraphs(xml);
	checkTasks(file, texts);
	console.log(`${file.name}: ${texts.join('').length} characters, ${file.tasks.length} tasks`);
}
await Bun.write(path.join(import.meta.dir, 'tasks.json'), `${JSON.stringify(files.map(({name, about, tasks}) => ({file: `files/${name}.docx`, about, tasks})), null, '\t')}\n`);
