/// <reference types="office-js" />
import {findText} from './changes';
import {groupBy, MAX_CHARACTERS, noParagraph, plainRows, plainText, shortId, wholeCharacter} from './paragraphs';
import type {WordParagraph} from './paragraphs';
import {findParagraphs, withParts} from './parts';
import type {TextPart} from './parts';
import {readParagraphs} from './readParagraphs';

/** Word is asked for the place of each one, so a document with very many comes in parts. */
const MAX_ENTRIES = 100;
const MAX_QUOTE = 300;
/** Word refuses to search for longer texts. */
const MAX_SEARCH = 255;

const HOW_TO_APPLY =
	'To apply a comment, do what it asks with word_edit: id is its paragraph and old_text is about, which the new text replaces. Do that without asking the user again when they want it applied.';

const quote = (text: string, length = MAX_QUOTE) => (text.length > length ? `${text.slice(0, wholeCharacter(text, length))}…` : text);
/** Word gives comments long IDs in braces. */
const commentId = (id: string) => id.replace(/[{}]/g, '').slice(0, 8).toLowerCase();
const dayOf = (date: Date | string) => new Date(date).toISOString().slice(0, 10);

async function commentsOf(context: Word.RequestContext, comments: Word.Comment[]) {
	const places = comments.map(comment => {
		const range = comment.getRange();
		return {
			text: range.getReviewedText('Current'),
			paragraph: range.paragraphs.getFirst().load('uniqueLocalId'),
			replies: comment.replies.load('items/authorName,items/content'),
		};
	});
	await context.sync();
	return comments.map(({id, authorName, creationDate, content, resolved}, index) => {
		const {text, paragraph, replies} = places[index]!;
		return {
			id: commentId(id),
			author: authorName,
			date: dayOf(creationDate),
			text: quote(content, MAX_CHARACTERS / MAX_ENTRIES),
			about: quote(plainText(text.value)),
			paragraph: shortId(paragraph.uniqueLocalId),
			resolved,
			...(replies.items.length ? {replies: replies.items.map(reply => ({author: reply.authorName, text: quote(reply.content)}))} : {}),
		};
	});
}

/** The changes grouped by paragraph, as one often replaces words and so counts as two. */
async function changesOf(context: Word.RequestContext, changes: {change: Word.TrackedChange; part?: string}[]) {
	const places = changes.map(({change}) => change.getRange().paragraphs.getFirst().load('uniqueLocalId'));
	await context.sync();
	const byParagraph = groupBy(
		changes.map(({change, part}, index) => ({change, part, paragraph: places[index]!})),
		({paragraph}) => paragraph.uniqueLocalId
	);
	const groups = [...byParagraph.values()].map(group => ({group, text: group[0]!.paragraph.getReviewedText('Current')}));
	await context.sync();
	return groups.map(({group, text}) => ({
		paragraph: shortId(group[0]!.paragraph.uniqueLocalId),
		...(group[0]!.part ? {in: group[0]!.part} : {}),
		text_now: quote(plainText(text.value)),
		changes: group.map(({change: {author, date, type, text: changed}}) => ({
			author,
			date: dayOf(date),
			[type === 'Added' ? 'added' : type === 'Deleted' ? 'deleted' : 'formatted']: quote(plainText(changed)),
		})),
	}));
}

/** The comments, and the tracked changes nobody has accepted or rejected yet, in parts. */
export async function readReview({offset}: {offset?: number}) {
	const start = Math.max(0, Math.trunc(offset ?? 0) || 0);
	const read = async (context: Word.RequestContext, parts: TextPart[]) => {
		const {body} = context.document;
		const comments = body.getComments().load('items/id,items/authorName,items/content,items/resolved,items/creationDate');
		const tracked = [{name: undefined, body}, ...parts].map(part => ({
			name: part.name,
			changes: part.body.getTrackedChanges().load('items/author,items/date,items/text,items/type'),
		}));
		await context.sync();
		const changes = tracked.flatMap(({name, changes: {items}}) => items.map(change => ({change, part: name})));
		const total = comments.items.length + changes.length;
		const end = start + MAX_ENTRIES;
		const shownComments = comments.items.slice(start, end);
		const shownChanges = changes.slice(Math.max(0, start - comments.items.length), Math.max(0, end - comments.items.length));
		return {
			comments: shownComments.length ? await commentsOf(context, shownComments) : [],
			tracked_changes: shownChanges.length ? await changesOf(context, shownChanges) : [],
			...(shownComments.some(({resolved}) => !resolved) ? {note: HOW_TO_APPLY} : {}),
			...(end < total ? {next_offset: end} : {}),
		};
	};
	return (await withParts(read)).result;
}

interface CommentArgs {
	id?: string;
	text?: string;
	passage?: string;
	resolve?: boolean;
}

/** Answers or resolves a comment, or adds one to a paragraph or the words of it in `passage`. */
export async function writeComment({id = '', text = '', passage, resolve}: CommentArgs, isRunning: () => boolean) {
	if (!isRunning()) throw new Error('The user stopped the reply before this comment. Nothing was changed.');
	const wanted = String(id).replace(/[{}]/g, '').trim().toLowerCase();
	const answered = await Word.run(async context => {
		const comments = context.document.body.getComments().load('items/id,items/content');
		await context.sync();
		const found = comments.items.filter(comment => wanted && (commentId(comment.id) === wanted || comment.id.replace(/[{}]/g, '').toLowerCase() === wanted));
		if (found.length !== 1) return undefined;
		if (!text.trim() && !resolve) throw new Error('Give the answer as text, or set resolve to true.');
		if (text.trim()) found[0]!.reply(text.trim());
		if (resolve) found[0]!.resolved = true;
		await context.sync();
		return {id: wanted, comment: quote(found[0]!.content), ...(text.trim() ? {reply: text.trim()} : {}), ...(resolve ? {resolved: true} : {})};
	});
	if (answered) return answered;
	if (!text.trim()) throw new Error(`The document has no comment ${id}. Read the comments again for current IDs.`);
	return addComment(wanted, text.trim(), passage);
}

async function addComment(id: string, text: string, passage: string | undefined) {
	const {paragraphs} = await readParagraphs();
	const found = paragraphs.filter(({uniqueLocalId}) => id && [shortId(uniqueLocalId), uniqueLocalId.toLowerCase()].includes(id));
	if (found.length !== 1) throw new Error(noParagraph(id));
	const isIn = (cell: WordParagraph) => !!passage?.trim() && plainText(cell.text).includes(passage.trim());
	const {uniqueLocalId, part, text: raw} = plainRows(paragraphs).get(found[0]!)?.find(isIn) ?? found[0]!;
	if (part && /header|footer|note/.test(part)) throw new Error(`Word allows no comments in a ${part}. Nothing was changed. Tell the user.`);
	const current = plainText(raw);
	const {start, end} = passage?.trim() ? findText(current, passage) : {start: 0, end: current.length};
	const words = current.slice(start, end);
	return Word.run(async context => {
		const {paragraph} = (await findParagraphs(context, [{uniqueId: uniqueLocalId, part}]))[0]!;
		const isSearched = !!passage?.trim() && words.length <= MAX_SEARCH && !/[\n\t^]/.test(words);
		const ranges = isSearched ? paragraph.search(words, {matchCase: true}).load('items') : undefined;
		await context.sync();
		const range = ranges?.items.length === 1 ? ranges.items[0]! : paragraph.getRange('Content');
		const comment = range.insertComment(text).load('id');
		await context.sync();
		return {id: commentId(comment.id), text, about: quote(ranges?.items.length === 1 ? words : current)};
	});
}
