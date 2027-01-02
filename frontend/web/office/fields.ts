/// <reference types="office-js" />

/** The kinds of form fields this version of Word can list. */
export function fieldTypes() {
	const {requirements} = Office.context;
	const types: `${Word.ContentControlType}`[] = ['RichText', 'PlainText'];
	if (requirements.isSetSupported('WordApi', '1.9')) types.push('DropDownList', 'ComboBox');
	if (requirements.isSetSupported('WordApiDesktop', '1.3')) types.push('DatePicker');
	return {types: types as Word.ContentControlType[]};
}

export const isEmpty = ({text, placeholderText}: Word.ContentControl) => !text.trim() || text === placeholderText;

/** The form fields nobody has filled in yet, each with the paragraphs it is in. */
export async function emptyFields(context: Word.RequestContext, bodies: Word.Body[]) {
	const all = bodies.map(body => body.getContentControls(fieldTypes()).load('items/text,items/placeholderText'));
	await context.sync();
	const found = all
		.flatMap(({items}) => items)
		.filter(isEmpty)
		.map(field => ({field, paragraphs: field.getRange('Whole').paragraphs.load('items/uniqueLocalId')}));
	if (found.length) await context.sync();
	return found.map(({field, paragraphs}) => ({field, paragraphs: paragraphs.items}));
}
