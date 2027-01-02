/** A line a model adds as a paragraph, without the marks for headings and bullets of the chat. */
export interface AddedLine {
	text: string;
	/** A style of Word; without one, the paragraph looks like the one it is added to. */
	style?: 'Normal' | 'ListBullet' | `Heading${number}`;
	/** It goes one level deeper than the list item it is added to. */
	isDeeper?: boolean;
}

const numberOf = (list: string | undefined) => (list && /\p{N}/u.test(list) ? list.replace(/[().]+$/, '') : undefined);

/** Word numbers list items on its own, so a bullet or number typed in front of one would show twice. A number without a mark behind it may be text, as in "3.5 litres", unless it continues the numbers of the list. */
function withoutMark(text: string, list: string) {
	const [mark, number, end] = text.match(/^(?:[-*•–▪]|\(?(\d+(?:\.\d+)*)([.):]?))\s+/) ?? [''];
	const own = numberOf(list);
	const isText = number && (!own || !(end || (number.includes('.') && number.split('.')[0] === own.split('.')[0])));
	return isText ? text : text.slice(mark!.length);
}

/** Reads an added line; `list` is the number or bullet of the list item it is added to. */
export function readLine(line: string, {isHeading, list}: {isHeading: boolean; list?: string}): AddedLine {
	const text = line.trim();
	if (list) return {text: withoutMark(text, list), ...(/^(\t| {2,})/.test(line) ? {isDeeper: true} : {})};
	const heading = text.match(/^(#{1,6})\s+(.*)$/);
	if (heading) return {text: heading[2]!, style: `Heading${heading[1]!.length}`};
	const bullet = text.match(/^[-*•]\s+(.*)$/);
	if (bullet) return {text: bullet[1]!, style: 'ListBullet'};
	return {text, ...(isHeading ? {style: 'Normal' as const} : {})};
}

/** Leaves out the number of a list item, which a model may repeat in `old_text` although it is no part of the text. */
export function withoutNumber(typed: string, list: string | undefined, text: string) {
	const number = numberOf(list);
	if (!number || text.startsWith(number) || !typed.startsWith(number)) return typed;
	return typed.slice(number.length).replace(/^[):.]?\s+/, '');
}

/** The same for the start of `new_text`, where a model may also type another number. */
export const withoutTypedMark = (typed: string, list: string | undefined, text: string) =>
	numberOf(list) && typed.slice(0, 3) !== text.slice(0, 3) ? withoutMark(typed, list!) : typed;

/** Puts an item on a line of its own that a model typed with its number behind the text of the one before it. */
export const withItemsOnLines = (typed: string, list: string | undefined, text: string) =>
	numberOf(list)?.includes('.') && !typed.includes('\n')
		? typed.replace(/(?<=[.!?;])\s+(?=(\d+(?:\.\d+)+)[.:)]?\s)/, (space, number) => (text.includes(number) ? space : '\n'))
		: typed;

/** Whether a line behind a list item has the number of that item, so that it is meant to take its place. */
export function takesPlace(line: string | undefined, list: string | undefined, typed: string) {
	const number = numberOf(list);
	return !!number && !typed.trimStart().startsWith(number) && line?.trim().match(/^\(?(\d+(?:\.\d+)*)[.):]?\s/)?.[1] === number;
}
