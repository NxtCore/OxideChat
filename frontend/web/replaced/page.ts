export async function openPage(): Promise<never> {
	throw new Error('The browser has a page of its own');
}
