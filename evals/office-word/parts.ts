import {
	CommentRangeEnd,
	CommentRangeStart,
	CommentReference,
	DeletedTextRun,
	Document,
	ExternalHyperlink,
	FootnoteReferenceRun,
	HeadingLevel,
	InsertedTextRun,
	LevelFormat,
	Paragraph,
	Table,
	TableCell,
	TableRow,
	TextRun,
	WidthType,
	type IPropertiesOptions,
	type ParagraphChild,
} from 'docx';

const DATE = '2026-11-02T09:00:00Z';
const WIDTH = 9026;

export type Block = Paragraph | Table;

export const run = (text: string, style: {bold?: boolean; italics?: boolean; color?: string; size?: number} = {}) => new TextRun({text, ...style});
export const p = (...children: (string | ParagraphChild)[]) => new Paragraph({children: children.map(child => (typeof child === 'string' ? run(child) : child)), spacing: {after: 120}});
export const title = (text: string) => new Paragraph({text, heading: HeadingLevel.TITLE});
export const h1 = (text: string) => new Paragraph({text, heading: HeadingLevel.HEADING_1});
export const h2 = (text: string) => new Paragraph({text, heading: HeadingLevel.HEADING_2});
export const styled = (style: string, text: string) => new Paragraph({style, children: [run(text)]});
export const numbered = (text: string, level = 0) => new Paragraph({numbering: {reference: 'clauses', level}, children: [run(text)]});
export const bullet = (text: string, level = 0) => new Paragraph({numbering: {reference: 'bullets', level}, children: [run(text)]});
export const link = (text: string, url: string) => new ExternalHyperlink({link: url, children: [new TextRun({text, style: 'Hyperlink'})]});
export const footnote = (id: number) => new FootnoteReferenceRun(id);

let revision = 100;
export const inserted = (text: string, author: string) => new InsertedTextRun({text, id: revision++, author, date: DATE});
export const deleted = (text: string, author: string) => new DeletedTextRun({text, id: revision++, author, date: DATE});

export const commented = (id: number, ...children: ParagraphChild[]): ParagraphChild[] => [new CommentRangeStart(id), ...children, new CommentRangeEnd(id), new TextRun({children: [new CommentReference(id)]})];
export const comment = (id: number, author: string, text: string) => ({id, author, initials: author.slice(0, 2), date: new Date(DATE), children: [new Paragraph(text)]});

export function table(rows: string[][]): Table {
	const width = Math.floor(WIDTH / rows[0]!.length);
	return new Table({
		columnWidths: rows[0]!.map(() => width),
		width: {size: width * rows[0]!.length, type: WidthType.DXA},
		rows: rows.map(
			(cells, index) =>
				new TableRow({
					tableHeader: index === 0,
					children: cells.map(text => new TableCell({width: {size: width, type: WidthType.DXA}, children: [new Paragraph({children: [run(text, {bold: index === 0})]})]})),
				}),
		),
	});
}

const heading = (size: number) => ({run: {font: 'Arial', size, bold: true}, paragraph: {spacing: {before: 240, after: 120}, keepNext: true}});
const levels = (format: (typeof LevelFormat)[keyof typeof LevelFormat], texts: string[]) =>
	texts.map((text, level) => ({level, format, text, style: {paragraph: {indent: {left: 567 * (level + 1), hanging: 567}}}}));

export function document(blocks: Block[], extra: Partial<IPropertiesOptions> & {headers?: object; footers?: object} = {}): Document {
	const {headers, footers, styles, ...rest} = extra;
	return new Document({
		creator: 'Office evaluation',
		styles: {
			...styles,
			default: {document: {run: {font: 'Arial', size: 22}}, title: heading(40), heading1: heading(30), heading2: heading(25)},
		},
		numbering: {
			config: [
				{reference: 'clauses', levels: levels(LevelFormat.DECIMAL, ['%1.', '%1.%2', '%1.%2.%3'])},
				{reference: 'bullets', levels: levels(LevelFormat.BULLET, ['•', '–', '▪'])},
			],
		},
		...rest,
		sections: [{headers, footers, children: blocks}],
	});
}
