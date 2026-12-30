const page = globalThis as any;

const PAGE = '/code-preview.html';

/**
 * Shows untrusted HTML in `frame`, a sandboxed iframe. The page it loads has a Content-Security-Policy of its own
 * (`frontend/web/nginx.conf`) that runs inline scripts without an origin and without network access. A `srcdoc` or
 * `blob:` document would have the app's policy instead, which blocks them.
 */
export function showCodePreview(frame: any, html: string) {
	frame.onload = () => {
		frame.onload = null;
		frame.contentWindow?.postMessage(html, '*');
	};
	frame.src = new URL(PAGE, page.location.origin).href;
}

/** Shows untrusted HTML in a tab of its own, inside the same sandbox. */
export function openCodePreview(html: string, title: string) {
	const tab = page.open('', '_blank');
	if (!tab) return;
	tab.opener = null;
	tab.document.title = title;
	const frame = tab.document.createElement('iframe');
	frame.setAttribute('sandbox', 'allow-scripts allow-forms');
	frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff';
	showCodePreview(frame, html);
	tab.document.body.append(frame);
}
