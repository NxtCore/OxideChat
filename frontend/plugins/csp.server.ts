import {randomBytes} from 'node:crypto';

export default defineNuxtPlugin(({ssrContext}) => {
	if (!ssrContext) return;

	const nonce = randomBytes(16).toString('base64');
	ssrContext.event.context.scriptNonce = nonce;
	ssrContext.head.hooks.hook('tags:resolve', ({tags}) => {
		for (const tag of tags) {
			if (tag.tag === 'script' && !tag.props.src) tag.props.nonce = nonce;
		}
	});
});
