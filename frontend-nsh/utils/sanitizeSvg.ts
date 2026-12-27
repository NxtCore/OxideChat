import DOMPurify from 'dompurify';

/**
 * Sanitize an SVG icon string for safe use with `v-html`.
 *
 * Restricts DOMPurify to the SVG profile, which strips event handler
 * attributes, `script` elements, and dangerous URL schemes while keeping
 * the SVG markup itself.
 */
export function sanitizeSvg(html: string): string {
	if (!html || !DOMPurify.isSupported) return '';
	return DOMPurify.sanitize(html, {USE_PROFILES: {svg: true, svgFilters: true}});
}
