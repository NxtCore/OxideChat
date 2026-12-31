export interface Change {
	start: number;
	end: number;
	text: string;
}

export function changedPart(before: string, after: string): Change {
	let start = 0;
	while (start < before.length && start < after.length && before[start] === after[start]) start++;
	let tail = 0;
	while (tail < before.length - start && tail < after.length - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
	while (start > 0 && before[start - 1] !== ' ') start--;
	while (tail > 0 && before[before.length - tail] !== ' ') tail--;
	return {start, end: before.length - tail, text: after.slice(start, after.length - tail)};
}

export interface Pieces {
	first: number;
	last: number;
	text: string;
}

export function coveringPieces(pieces: string[], change: Change): Pieces {
	let offset = 0;
	let first = -1;
	let last = -1;
	let prefix = '';
	let suffix = '';
	pieces.forEach((piece, index) => {
		const end = offset + piece.length;
		if (first === -1 && change.start < end) {
			first = index;
			prefix = piece.slice(0, change.start - offset);
		}
		if (first !== -1 && last === -1 && change.end <= end) {
			last = index;
			suffix = piece.slice(change.end - offset);
		}
		offset = end;
	});
	return {first, last, text: prefix + change.text + suffix};
}
