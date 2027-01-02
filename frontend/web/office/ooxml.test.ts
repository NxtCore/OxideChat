import {beforeAll, expect, test} from 'bun:test';
import {DOMParser} from 'linkedom';
import {isBlank, shownText, textBoxText} from './ooxml';

beforeAll(() => {
	Object.assign(globalThis, {DOMParser});
});

const run = (text: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const field = (text: string) => `<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr><w:sdtContent>${run(text)}</w:sdtContent></w:sdt>`;
const result = (body: string) => `<?xml version="1.0"?>
<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">
	<pkg:part pkg:name="/word/header1.xml"><pkg:xmlData><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p>${run('Header')}</w:p></w:hdr></pkg:xmlData></pkg:part>
	<pkg:part pkg:name="/word/document.xml"><pkg:xmlData><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body>${body}<w:sectPr/></w:body></w:document></pkg:xmlData></pkg:part>
</pkg:package>`;

test('the sample text of empty fields stands between the typed text', () => {
	const ooxml = result(`<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${field('Philadelphia, PA')}${run(' | ')}${field('705.555.0121')}</w:p>`);
	expect(shownText(ooxml)).toBe('Philadelphia, PA | 705.555.0121');
});

test('paragraphs, tabs and breaks stay apart, also in tables and block fields', () => {
	const cell = `<w:tbl><w:tr><w:tc><w:p>${run('Cell')}</w:p></w:tc></w:tr></w:tbl>`;
	const block = `<w:sdt><w:sdtPr/><w:sdtContent><w:p>${run('A')}<w:r><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r></w:p></w:sdtContent></w:sdt>`;
	expect(shownText(result(block + cell + '<w:p/>'))).toBe('A\tB\nC\nCell');
});

test('deleted words and text boxes are left out', () => {
	const box = `<mc:AlternateContent><mc:Choice><w:p>${run('Box')}</w:p></mc:Choice></mc:AlternateContent>`;
	expect(shownText(result(`<w:p><w:del><w:r><w:delText>old</w:delText></w:r></w:del><w:ins>${run('new')}</w:ins><w:r>${box}</w:r></w:p>`))).toBe('new');
});

test('only a line without any content is blank', () => {
	expect(isBlank(result('<w:p><w:pPr><w:pStyle w:val="Normal"/></w:pPr><w:bookmarkStart/><w:r><w:rPr><w:b/></w:rPr></w:r></w:p>'))).toBe(true);
	expect(isBlank(result('<w:p/>'))).toBe(true);
	for (const content of [run('Text'), field('Sample'), '<w:r><w:drawing/></w:r>', '<w:r><w:br w:type="page"/></w:r>', '<w:pPr><w:sectPr/></w:pPr>'])
		expect(isBlank(result(`<w:p>${content}</w:p>`))).toBe(false);
	expect(isBlank('no xml')).toBe(false);
});

test('each text box counts once, without the copy for old versions of Word', () => {
	const box = `<w:txbxContent><w:p>${run('Education')}</w:p><w:p>${field('20XX')}</w:p></w:txbxContent>`;
	const both = `<w:r><mc:AlternateContent><mc:Choice><w:drawing>${box}</w:drawing></mc:Choice><mc:Fallback><w:pict>${box}</w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
	expect(textBoxText(result(`<w:p>${run('Name')}${both}${both}</w:p>`))).toBe('Education\n20XX\n\nEducation\n20XX');
	expect(textBoxText(result(`<w:p>${run('Name')}</w:p>`))).toBe('');
});
