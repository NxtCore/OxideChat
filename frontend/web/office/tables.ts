/// <reference types="office-js" />
import {tracked} from './editParagraph';
import {shortId} from './paragraphs';
import {findParagraphs} from './parts';
import type {Place} from './parts';

async function rowOf(context: Word.RequestContext, cell: Place) {
	context.document.load('changeTrackingMode');
	const [found] = await findParagraphs(context, [cell]);
	return found!.paragraph.parentTableCell.parentRow;
}

/** Adds rows beside the one with this cell, and returns their IDs and their texts as Word has them. Rows behind a header row are added in front of the next one, whose look they take over. */
export async function addRows(cell: Place, at: 'Before' | 'After', rows: string[][]) {
	return Word.run(async context => {
		const row = (await rowOf(context, cell)).load('cellCount,isHeader');
		const next = row.getNextOrNullObject().load('cellCount');
		await context.sync();
		const width = rows[0]!.length;
		const isBehindHeader = at === 'After' && row.isHeader && !next.isNullObject && next.cellCount === width;
		let added: Word.TableRowCollection | undefined;
		try {
			if (row.cellCount !== width) throw new Error('The row has other cells than its text');
			await tracked(context, () => {
				added = isBehindHeader ? next.insertRows('Before', rows.length, rows) : row.insertRows(at, rows.length, rows);
			});
		} catch (error) {
			console.warn('Word added no row', error);
			throw new Error(
				'Word cannot add a row here, as in a table with merged cells. Nothing was changed. Tell the user to add the row by hand, and give its text in the chat.'
			);
		}
		added!.load('items/values');
		await context.sync();
		const first = added!.items.map(({cells}) => cells.getFirst().body.paragraphs.getFirst().load('uniqueLocalId'));
		await context.sync();
		return added!.items.map(({values}, index) => ({id: shortId(first[index]!.uniqueLocalId), text: values[0]!.join(' | ')}));
	});
}

export async function removeRow(cell: Place) {
	await Word.run(async context => {
		const row = await rowOf(context, cell);
		await context.sync();
		await tracked(context, () => row.delete());
	});
}
