import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {interfaceConfig} from './interface-config.mjs';
import {startNsh} from './nsh.mjs';
import {stageEntry} from './staging.mjs';

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nativeTargets = new Set(['android', 'linux', 'macos', 'windows']);
const args = process.argv.slice(2);

function hasInternetPermission(permissions) {
	return permissions.some(permission => {
		const name = typeof permission === 'string' ? permission : permission?.name;
		return name === 'INTERNET' || name === 'android.permission.INTERNET';
	});
}

async function main() {
	if (args[0] !== 'package' || args[1] !== 'shell.tsx') {
		throw new Error('Usage: node scripts/package-native.mjs package shell.tsx --target android|linux|macos|windows [options]');
	}
	const targetIndex = args.indexOf('--target');
	const target = targetIndex === -1 ? undefined : args[targetIndex + 1];
	if (!nativeTargets.has(target)) throw new Error('Native packaging requires --target android, linux, macos or windows');

	process.chdir(frontendDir);
	const staging = join(frontendDir, '.nsh');
	mkdirSync(staging, {recursive: true});
	const config = interfaceConfig(JSON.parse(readFileSync(join(frontendDir, 'nsh.json'), 'utf8')));
	config.entry = stageEntry('shell.tsx', staging);
	config.dependencies = {'oxide-host': {path: '../host'}};
	const android = config.android ?? {};
	const permissions = Array.isArray(android.permissions) ? android.permissions : [];
	if (!hasInternetPermission(permissions)) permissions.push('android.permission.INTERNET');
	config.android = {...android, permissions};
	writeFileSync(join(staging, 'nsh.json'), JSON.stringify(config, null, '\t') + '\n');

	const code = await new Promise(done => {
		startNsh(['package', staging, ...args.slice(2)]).on('close', done);
	});
	if (code !== 0) process.exitCode = code ?? 1;
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
