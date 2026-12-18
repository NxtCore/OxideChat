import {randomBytes} from 'node:crypto';
import {setResponseHeader} from 'h3';

const SCRIPT_TAG_WITHOUT_NONCE = /<script\b(?![^>]*\bnonce=)/gi;

export default defineNitroPlugin(nitroApp => {
	nitroApp.hooks.hook('render:html', (html, {event}) => {
		const nonce = randomBytes(16).toString('base64');
		const attachNonce = (chunk: string) => chunk.replace(SCRIPT_TAG_WITHOUT_NONCE, `<script nonce="${nonce}"`);

		html.head = html.head.map(attachNonce);
		html.bodyPrepend = html.bodyPrepend.map(attachNonce);
		html.body = html.body.map(attachNonce);
		html.bodyAppend = html.bodyAppend.map(attachNonce);

		setResponseHeader(
			event,
			'Content-Security-Policy',
			[
				"default-src 'self'",
				"img-src 'self' data: blob:",
				"media-src 'self' blob:",
				"connect-src 'self' https://tweakcn.com http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://*.localhost:* https://*.localhost:* http://*.local:* https://*.local:*",
				"style-src 'self' 'unsafe-inline'",
				`script-src 'self' 'nonce-${nonce}'`,
				"font-src 'self' data:",
				"form-action 'self'",
				"base-uri 'self'",
				"object-src 'none'",
				"frame-ancestors 'none'",
			].join('; ')
		);
	});
});
