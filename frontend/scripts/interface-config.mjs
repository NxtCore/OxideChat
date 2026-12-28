const up = path => `../${path.replace(/^\.\//, '')}`;

export function interfaceConfig(config) {
	const staged = JSON.parse(JSON.stringify(config));
	const capabilities = staged.capabilities ?? {};
	staged.capabilities = {
		...capabilities,
		network: {...capabilities.network, hosts: []},
		fs: {...capabilities.fs, read: [], write: []},
		webview: {...capabilities.webview, hosts: []},
	};
	if (staged.theme) staged.theme = up(staged.theme);
	if (staged.icon) for (const key of Object.keys(staged.icon)) staged.icon[key] = up(staged.icon[key]);
	if (staged.android?.libraries) staged.android.libraries = staged.android.libraries.map(up);
	return staged;
}
