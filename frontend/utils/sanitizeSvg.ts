import DOMPurify from 'dompurify';
import {SVG_SANITIZE_PROFILE} from '../../legacy/utils/svgPolicy';

/**
 * Sanitize an SVG icon string for safe use with `v-html`.
 *
 * Restricts DOMPurify to the SVG profile, which strips event handler
 * attributes, `script` elements, and dangerous URL schemes while keeping
 * the SVG markup itself.
 */
export function sanitizeSvg(html: string): string {
	if (!html || !DOMPurify.isSupported) return '';
	return DOMPurify.sanitize(html, SVG_SANITIZE_PROFILE);
}
