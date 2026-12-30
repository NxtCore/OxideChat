import {describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {interfaceConfig} from '../scripts/interface-config.mjs';

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nshJson = JSON.parse(readFileSync(join(frontendDir, 'nsh.json'), 'utf8'));

describe('interfaceConfig', () => {
	test('locks down network, filesystem and webview hosts', () => {
		const staged = interfaceConfig(nshJson);
		expect(staged.capabilities.network.hosts).toEqual([]);
		expect(staged.capabilities.fs.read).toEqual([]);
		expect(staged.capabilities.fs.write).toEqual([]);
		expect(staged.capabilities.webview.hosts).toEqual([]);
	});

	test('keeps shell.run and every other capability as nsh.json has them', () => {
		const staged = interfaceConfig(nshJson);
		expect(staged.capabilities.host).toEqual(nshJson.capabilities.host);
		expect(staged.capabilities.host).toContain('shell.run');
		expect(staged.capabilities.windows).toEqual(nshJson.capabilities.windows);
		expect(staged.capabilities.openUrl).toEqual({schemes: ['https', 'http', 'mailto', 'tel']});
		expect(staged.capabilities.application).toBe(nshJson.capabilities.application);
		expect(staged.capabilities.clipboard).toBe(nshJson.capabilities.clipboard);
		expect(staged.capabilities.picker).toBe(nshJson.capabilities.picker);
		expect(staged.capabilities.audio).toBe(nshJson.capabilities.audio);
		expect(staged.capabilities.notifications).toBe(nshJson.capabilities.notifications);
	});

	test('does not mutate the input config', () => {
		const before = JSON.stringify(nshJson);
		interfaceConfig(nshJson);
		expect(JSON.stringify(nshJson)).toBe(before);
	});

	test('points relative paths one level up for the staging directory', () => {
		const staged = interfaceConfig(nshJson);
		expect(staged.theme).toBe('../theme.json');
		for (const key of Object.keys(nshJson.icon)) {
			expect(staged.icon[key]).toBe(`../${nshJson.icon[key]}`);
		}
		expect(staged.android.libraries).toEqual(nshJson.android.libraries.map(lib => `../${lib}`));
	});

	test('strips a leading ./ before prefixing', () => {
		const staged = interfaceConfig({...nshJson, theme: './theme.json'});
		expect(staged.theme).toBe('../theme.json');
	});

	test('does not set entry; the caller sets it from stageEntry', () => {
		const staged = interfaceConfig(nshJson);
		expect(staged.entry).toBeUndefined();
	});

	test('preserves non-path fields unchanged', () => {
		const staged = interfaceConfig(nshJson);
		expect(staged.name).toBe(nshJson.name);
		expect(staged.id).toBe(nshJson.id);
		expect(staged.version).toBe(nshJson.version);
		expect(staged.build).toBe(nshJson.build);
		expect(staged.schemes).toEqual(nshJson.schemes);
		expect(staged.window).toEqual(nshJson.window);
		expect(staged.tailwind).toEqual(nshJson.tailwind);
		expect(staged.web).toEqual(nshJson.web);
		expect(staged.features).toEqual(nshJson.features);
		expect(staged.updater).toEqual(nshJson.updater);
	});

	test('handles a config without optional fields', () => {
		const minimal = {name: 'Test', capabilities: {network: {hosts: ['*']}, fs: {read: ['*'], write: ['*']}, webview: {hosts: ['*']}, host: ['shell.run']}};
		const staged = interfaceConfig(minimal);
		expect(staged.capabilities.network.hosts).toEqual([]);
		expect(staged.capabilities.fs.read).toEqual([]);
		expect(staged.capabilities.fs.write).toEqual([]);
		expect(staged.capabilities.webview.hosts).toEqual([]);
		expect(staged.capabilities.host).toEqual(['shell.run']);
		expect(staged.entry).toBeUndefined();
		expect(staged.theme).toBeUndefined();
		expect(staged.icon).toBeUndefined();
	});
});
