export interface HighlightSegment {
	text: string;
	highlighted: boolean;
}

const HIGHLIGHT_START = '\u0002';
const HIGHLIGHT_END = '\u0003';

export function splitHighlightSegments(text: string): HighlightSegment[] {
	if (!text) return [];
	const segments: HighlightSegment[] = [];
	let current = '';
	let depth = 0;
	const flush = () => {
		if (!current) return;
		const highlighted = depth > 0;
		const last = segments[segments.length - 1];
		if (last && last.highlighted === highlighted) {
			last.text += current;
		} else {
			segments.push({text: current, highlighted});
		}
		current = '';
	};
	for (const char of text) {
		if (char === HIGHLIGHT_START) {
			flush();
			depth++;
		} else if (char === HIGHLIGHT_END) {
			if (depth > 0) {
				flush();
				depth--;
			}
		} else {
			current += char;
		}
	}
	flush();
	return segments;
}
