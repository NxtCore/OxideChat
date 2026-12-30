export function imageSrcAllowed(src: string | undefined, origin: string, isNative: boolean): boolean {
	if (!src) return false;
	if (src.startsWith('blob:')) return true;
	if (/^data:image\//i.test(src)) return true;
	try {
		const url = new URL(src, origin);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
		return !isNative || url.origin === origin;
	} catch {
		return false;
	}
}
