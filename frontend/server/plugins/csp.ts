import {randomBytes} from 'node:crypto';
import {setResponseHeader} from 'h3';

export default defineNitroPlugin(nitroApp => {
	nitroApp.hooks.hook('render:html', (_, {event}) => {
		const nonce = event.context.scriptNonce ?? randomBytes(16).toString('base64');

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
