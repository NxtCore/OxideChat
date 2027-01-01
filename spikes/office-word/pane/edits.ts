import {changedPart, coveringPieces} from './replace.ts';
import {check, record, Skip, test} from './report.ts';

const sentence = 'The supplier shall deliver the goods to the agreed address within the period stated in the order and shall inform the customer without delay of any expected hold-up. ';
const LONG = `Clause 4 starts here. ${sentence.repeat(6)}The final amount is 1200 euros and is due in 30 days.`;
const LONG_AFTER = LONG.replace('due in 30 days', 'due within 14 days of the invoice');
const MIDDLE = 'Clause 3 lets the customer cancel within 30 days by letter.';
const MIDDLE_AFTER = MIDDLE.replace('30 days', '14 days');
const SEARCH_LENGTHS = [50, 200, 254, 255, 256, 300];

const has = (version: string) => Office.context.requirements.isSetSupported('WordApi', version);
const need = (version: string) => {
	if (!has(version)) throw new Skip(`Needs WordApi ${version}`);
};

const withoutMark = (text: string) => text.replace(/\r$/, '');

async function paragraphsAt(context: Word.RequestContext, starts: string[]): Promise<Word.Paragraph[]> {
	const paragraphs = context.document.body.paragraphs;
	paragraphs.load('items/text');
	await context.sync();
	return starts.map(start => {
		const found = paragraphs.items.find(paragraph => paragraph.text.startsWith(start));
		check(found, `No paragraph starts with "${start}"`);
		return found;
	});
}

async function paragraphAt(context: Word.RequestContext, start: string): Promise<Word.Paragraph> {
	const [found] = await paragraphsAt(context, [start]);
	return found!;
}

async function replaceTracked(context: Word.RequestContext, start: string, before: string, after: string) {
	need('1.4');
	const paragraph = await paragraphAt(context, start);
	context.document.load('changeTrackingMode');
	const pieces = paragraph.getRange('Content').getTextRanges([' '], false);
	pieces.load('items/text');
	await context.sync();
	const raw = pieces.items.map(piece => piece.text);
	const parts = raw.map((text, index) => (index === raw.length - 1 ? withoutMark(text) : text));
	check(parts.join('') === before, {problem: 'The word ranges do not add up to the paragraph', ranges: parts.length, joined: parts.join('').length, expected: before.length});
	const change = coveringPieces(parts, changedPart(before, after));
	const first = pieces.items[change.first];
	const last = pieces.items[change.last];
	check(first && last, change);
	const target = change.last === parts.length - 1 ? first.getRange('Start').expandTo(paragraph.getRange('End')) : first.expandTo(last);
	const previousMode = context.document.changeTrackingMode;
	context.document.changeTrackingMode = 'TrackAll';
	target.insertText(change.text, 'Replace');
	context.document.changeTrackingMode = previousMode;
	await context.sync();
	return {replaced: parts.slice(change.first, change.last + 1).join(''), with: change.text, lastRangeHasMark: raw.at(-1) !== parts.at(-1)};
}

async function texts(context: Word.RequestContext, paragraph: Word.Paragraph) {
	paragraph.load('text');
	const current = has('1.4') ? paragraph.getReviewedText('Current') : undefined;
	const original = has('1.4') ? paragraph.getReviewedText('Original') : undefined;
	const plain = has('1.7') ? paragraph.getText() : undefined;
	await context.sync();
	return {
		text: paragraph.text,
		current: current && withoutMark(current.value),
		original: original && withoutMark(original.value),
		getText: plain?.value,
		hasMark: current?.value.endsWith('\r'),
	};
}

export async function edits(): Promise<void> {
	const empty = await Word.run(async context => {
		context.document.body.load('text');
		await context.sync();
		return context.document.body.text.trim() === '';
	});
	if (!empty) {
		record('edit-document', 'skip', 'The document is not empty. Open a new, empty document and run the edit tests again.');
		return;
	}

	let ready = false;
	await test('edit-setup', () =>
		Word.run(async context => {
			const body = context.document.body;
			if (has('1.4')) context.document.changeTrackingMode = 'Off';
			body.insertParagraph('Clause 1 is a short paragraph.', 'End');
			body.insertParagraph('Clause 2 has a ', 'End').insertText('bold word', 'End').font.bold = true;
			body.insertParagraph(MIDDLE, 'End').getRange('Content').font.bold = false;
			const long = body.insertParagraph(LONG, 'End');
			long.getRange('Content').font.bold = false;
			body.insertParagraph('Clause 5 must stay as it is.', 'End').font.bold = false;
			await context.sync();
			ready = true;
			return {longParagraph: LONG.length};
		}),
	);
	if (!ready) return;

	const limits: Record<number, string> = {};
	for (const length of SEARCH_LENGTHS) {
		limits[length] = await Word.run(async context => {
			const paragraph = await paragraphAt(context, 'Clause 4');
			const found = paragraph.search(LONG.slice(0, length), {matchCase: true});
			found.load('items');
			await context.sync();
			return `${found.items.length} found`;
		}).catch((error: {code?: string}) => error.code ?? String(error));
	}
	record('search-length', 'info', limits);

	let stableId = '';
	await test('paragraph-id', () =>
		Word.run(async context => {
			need('1.6');
			const paragraph = await paragraphAt(context, 'Clause 4');
			paragraph.load('uniqueLocalId');
			await context.sync();
			stableId = paragraph.uniqueLocalId;
			check(stableId, 'The paragraph has no ID');
			context.document.body.paragraphs.getFirst().insertParagraph('Clause 0 was added above.', 'Before');
			await context.sync();
			const again = context.document.getParagraphByUniqueLocalId(stableId);
			again.load('text');
			await context.sync();
			check(again.text === LONG, 'The ID points to other text after an insert above');
			return 'The ID still finds the paragraph after an insert above it';
		}),
	);

	await test('held-paragraph', () =>
		Word.run(async context => {
			const search = async (paragraph: Word.Paragraph) => {
				const found = paragraph.search('bold word');
				found.load('items');
				await context.sync();
				return `${found.items.length} found`;
			};
			const held = await paragraphAt(context, 'Clause 2');
			const sameList = await search(held);
			await paragraphAt(context, 'Clause 5');
			const afterReload = await search(held).catch((error: {code?: string}) => error.code ?? String(error));
			record('held-paragraph-after-reload', 'info', {sameList, afterReload});
			return 'Checked';
		}),
	);

	let middleEdited = false;
	await test('tracked-edit-middle', () =>
		Word.run(async context => {
			const edit = await replaceTracked(context, 'Clause 3', MIDDLE, MIDDLE_AFTER);
			middleEdited = true;
			const read = await texts(context, await paragraphAt(context, 'Clause 3'));
			check(read.current === MIDDLE_AFTER && read.original === MIDDLE, {problem: 'The text after the edit is wrong', ...read});
			return edit;
		}),
	);

	let edited = false;
	await test('tracked-edit-long', () =>
		Word.run(async context => {
			const edit = await replaceTracked(context, 'Clause 4', LONG, LONG_AFTER);
			edited = true;
			return edit;
		}),
	);
	const needEdit = () => {
		if (!edited) throw new Skip('The tracked edit did not happen, so there is nothing to check');
	};

	await test('read-back', () =>
		Word.run(async context => {
			need('1.4');
			needEdit();
			const read = await texts(context, await paragraphAt(context, 'Clause 4'));
			record('read-back-variants', 'info', {
				textIsNewText: read.text === LONG_AFTER,
				textEnd: read.text.slice(-80),
				getTextIsNewText: read.getText === undefined ? 'not supported' : read.getText === LONG_AFTER,
				reviewedTextHasMark: read.hasMark,
			});
			check(read.current === LONG_AFTER, {problem: 'The reviewed text is not the new text', end: read.current?.slice(-80)});
			check(read.original === LONG, {problem: 'The original text changed', end: read.original?.slice(-80)});
			return 'getReviewedText returns the new and the original text';
		}),
	);

	await test('paragraph-id-after-edit', () =>
		Word.run(async context => {
			need('1.6');
			needEdit();
			check(stableId, 'There is no ID to check');
			const current = context.document.getParagraphByUniqueLocalId(stableId).getReviewedText('Current');
			await context.sync();
			check(withoutMark(current.value) === LONG_AFTER, {problem: 'The ID does not point to the edited paragraph', end: current.value.slice(-80)});
			return 'The ID still finds the paragraph after the edit';
		}),
	);

	await test('only-the-change-is-tracked', () =>
		Word.run(async context => {
			need('1.6');
			needEdit();
			const changes = context.document.body.getTrackedChanges();
			changes.load('items/type,items/text,items/author');
			await context.sync();
			const found = changes.items.map(change => ({type: change.type, text: change.text}));
			check(found.length > 0, 'Word reports no tracked change');
			check(
				found.every(change => change.text.length < 60),
				found,
			);
			return {changes: found, authorIsSet: Boolean(changes.items[0]?.author)};
		}),
	);

	await test('neighbours-unchanged', () =>
		Word.run(async context => {
			needEdit();
			const [short, bold, last] = await paragraphsAt(context, ['Clause 1', 'Clause 2', 'Clause 5']);
			const words = bold!.search('bold word');
			words.load('items/font/bold');
			await context.sync();
			check(short!.text === 'Clause 1 is a short paragraph.' && last!.text === 'Clause 5 must stay as it is.', {short: short!.text, last: last!.text});
			check(words.items[0]?.font.bold === true, 'The bold word is no longer bold');
			return 'Text and bold formatting around the edit are the same';
		}),
	);

	await test('reject', () =>
		Word.run(async context => {
			need('1.6');
			needEdit();
			const edits = await paragraphsAt(context, middleEdited ? ['Clause 3', 'Clause 4'] : ['Clause 4']);
			for (const paragraph of edits) paragraph.getRange('Content').getTrackedChanges().rejectAll();
			await context.sync();
			const read = await texts(context, await paragraphAt(context, 'Clause 4'));
			check(read.text === LONG, {problem: 'Rejecting did not restore the text', end: read.text.slice(-80)});
			return 'Rejecting restores the original text';
		}),
	);

	await test('leave-one-change', () =>
		Word.run(async context => {
			need('1.4');
			const paragraph = await paragraphAt(context, 'Clause 1');
			const word = paragraph.search('short');
			word.load('items');
			await context.sync();
			const found = word.items[0];
			check(found, 'The word "short" was not found');
			context.document.changeTrackingMode = 'TrackAll';
			found.insertText('brief', 'Replace');
			context.document.changeTrackingMode = 'Off';
			await context.sync();
			return 'Clause 1 now has one open change. Check by eye that Word shows it, then reject it with the Review tab.';
		}),
	);
}
