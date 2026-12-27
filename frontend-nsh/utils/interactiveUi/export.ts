import {window, document} from '../../lib/browser';
import {buildCsv} from '../../../frontend/utils/interactiveUi/values';

export function slugifyFilename(name: string, fallback: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 64);
	return slug || fallback;
}

function triggerDownload(url: string, filename: string): void {
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
}

export function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
	const csv = buildCsv(headers, rows);
	const blob = new Blob([`\uFEFF${csv}`], {type: 'text/csv;charset=utf-8'});
	const url = URL.createObjectURL(blob);
	triggerDownload(url, `${slugifyFilename(filename, 'data')}.csv`);
	URL.revokeObjectURL(url);
}

function resolveCssVars(value: string, styles: CSSStyleDeclaration, fallbackText: string): string {
	let out = value.replace(/var\((--[A-Za-z0-9_-]+)\)/g, (_, name: string) => styles.getPropertyValue(name).trim() || fallbackText);
	if (out.includes('currentColor')) {
		out = out.replace(/currentColor/g, fallbackText);
	}
	return out;
}

export function downloadSvgAsPng(svgEl: SVGSVGElement, filename: string, hostEl: HTMLElement): void {
	const styles = window.getComputedStyle(hostEl);
	const fallbackText = styles.getPropertyValue('--muted-foreground').trim() || styles.color || '#64748b';
	const background = styles.getPropertyValue('--card').trim() || styles.backgroundColor || '#ffffff';

	const rect = svgEl.getBoundingClientRect();
	const vb = svgEl.viewBox?.baseVal;
	const width = Math.max(1, Math.round(rect.width || vb?.width || 520));
	const height = Math.max(1, Math.round(rect.height || vb?.height || 210));

	const clone = svgEl.cloneNode(true) as SVGSVGElement;
	clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	clone.setAttribute('width', String(width));
	clone.setAttribute('height', String(height));

	const sourceEls = [svgEl, ...svgEl.querySelectorAll('*')];
	const cloneEls = [clone, ...clone.querySelectorAll('*')];
	for (let i = 0; i < cloneEls.length; i++) {
		const src = sourceEls[i];
		const dst = cloneEls[i]!;
		const fill = dst.getAttribute('fill');
		if (fill) dst.setAttribute('fill', resolveCssVars(fill, styles, fallbackText));
		const stroke = dst.getAttribute('stroke');
		if (stroke) dst.setAttribute('stroke', resolveCssVars(stroke, styles, fallbackText));
		const styleAttr = dst.getAttribute('style');
		if (styleAttr) dst.setAttribute('style', resolveCssVars(styleAttr, styles, fallbackText));
		if (src && dst.tagName.toLowerCase() === 'text') {
			const computed = window.getComputedStyle(src);
			dst.setAttribute('fill', computed.fill || fallbackText);
			dst.setAttribute('font-family', computed.fontFamily || 'sans-serif');
			dst.setAttribute('font-size', computed.fontSize || '11px');
			dst.setAttribute('font-weight', computed.fontWeight || '500');
		}
		if (src && dst.tagName.toLowerCase() === 'line' && dst.getAttribute('stroke') === 'currentColor') {
			dst.setAttribute('stroke', fallbackText);
		}
	}

	const serialized = new XMLSerializer().serializeToString(clone);
	const svgBlob = new Blob([serialized], {type: 'image/svg+xml;charset=utf-8'});
	const svgUrl = URL.createObjectURL(svgBlob);
	const img = new Image();
	img.onload = () => {
		const scale = 2;
		const canvas = document.createElement('canvas');
		canvas.width = width * scale;
		canvas.height = height * scale;
		const ctx = canvas.getContext('2d');
		if (!ctx) {
			URL.revokeObjectURL(svgUrl);
			return;
		}
		ctx.scale(scale, scale);
		ctx.fillStyle = background;
		ctx.fillRect(0, 0, width, height);
		ctx.drawImage(img, 0, 0, width, height);
		URL.revokeObjectURL(svgUrl);
		canvas.toBlob(blob => {
			if (!blob) return;
			const pngUrl = URL.createObjectURL(blob);
			triggerDownload(pngUrl, `${slugifyFilename(filename, 'chart')}.png`);
			URL.revokeObjectURL(pngUrl);
		}, 'image/png');
	};
	img.onerror = () => {
		URL.revokeObjectURL(svgUrl);
	};
	img.src = svgUrl;
}
