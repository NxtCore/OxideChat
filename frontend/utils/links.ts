export const OXIDECHAT_GITHUB = 'https://github.com/NxtCore/OxideChat';
export const OMNIFERENCE_GITHUB = 'https://github.com/Henrik-3/omniference';

const DOCS_LANGUAGES = ['en', 'de'];

export function docsUrl(language?: string) {
	const lang = DOCS_LANGUAGES.includes(language ?? '') ? language : 'en';
	return `https://docs.nxtcore.app/oxidechat/${lang}/introduction`;
}
