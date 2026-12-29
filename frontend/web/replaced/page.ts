// Replaces `lib/page.ts`, which gives the native apps a page and brings an HTML parser for it: the browser has both.
export async function openPage(): Promise<never> {
	throw new Error('The browser has a page of its own');
}
