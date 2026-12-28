/** DOMPurify profile for sanitizing SVG icon strings: SVG elements and filters only, no scripts or event handlers. */
export const SVG_SANITIZE_PROFILE = {USE_PROFILES: {svg: true, svgFilters: true}} as const;
