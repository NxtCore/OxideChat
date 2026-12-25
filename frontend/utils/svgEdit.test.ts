import {describe, expect, test} from 'bun:test';
import {partName, recolorSvg, svgColors} from './svgEdit';

const svg = `<svg><style>.a{fill:#ABC;color: #112233}</style><g id="fade"><path fill="#aabbcc" stroke='#112233'/><use href="#abc"/><path fill="url(#abc)" data-fill="#445566" stop-color="#fffc"/></g></svg>`;

describe('svg colours', () => {
	test('lists each colour once, the most used first, and ignores references', () => {
		expect(svgColors(svg + '<path fill="#abc"/>')).toEqual(['#aabbcc', '#112233']);
	});

	test('recolours short and long spellings and leaves references alone', () => {
		const changed = recolorSvg(svg, {'#aabbcc': '#ff0000'});
		expect(changed).toContain('fill:#ff0000;color: #112233');
		expect(changed).toContain('<path fill="#ff0000"');
		expect(changed).toContain('href="#abc"');
		expect(changed).toContain('url(#abc)');
	});

	test('rgb() colours count as the hex colour they stand for', () => {
		const rgb = '<path fill="rgb(170,187,204)"/><path style="stroke: RGB( 17 34 51 )"/><path fill="#aabbcc"/><path fill="rgb(10%,0%,0%)"/>';
		expect(svgColors(rgb)).toEqual(['#aabbcc', '#112233']);
		expect(recolorSvg(rgb, {'#aabbcc': '#ff0000'})).toStartWith('<path fill="#ff0000"/><path style="stroke: RGB( 17 34 51 )"/><path fill="#ff0000"/>');
	});

	test('two swapped colours do not overwrite each other', () => {
		expect(recolorSvg('<a fill="#111111"/><a fill="#222222"/>', {'#111111': '#222222', '#222222': '#111111'})).toBe('<a fill="#222222"/><a fill="#111111"/>');
	});
});

test('part names read like words', () => {
	expect(['s13-hero-title', 'planet_horizon', 'nightSky'].map(partName)).toEqual(['Hero title', 'Planet horizon', 'Night sky']);
});
