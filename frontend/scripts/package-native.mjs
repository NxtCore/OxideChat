import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {interfaceConfig} from './interface-config.mjs';
import {startNsh} from './nsh.mjs';
import {stageEntry} from './staging.mjs';

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Per target, the package NSH generates for the app and the Rust target whose crates it links. */
const nativeTargets = new Map([
	['android', ['android', 'aarch64-linux-android']],
	['ios', ['ios-app', 'aarch64-apple-ios']],
	['ios-simulator', ['ios-app', 'aarch64-apple-ios-sim']],
	['linux', ['linux-app', 'x86_64-unknown-linux-gnu']],
	['macos', ['macos-app', 'aarch64-apple-darwin']],
	['windows', ['windows-app', 'x86_64-pc-windows-msvc']],
]);
const args = process.argv.slice(2);

function hasInternetPermission(permissions) {
	return permissions.some(permission => {
		const name = typeof permission === 'string' ? permission : permission?.name;
		return name === 'INTERNET' || name === 'android.permission.INTERNET';
	});
}

const runNsh = nshArgs => new Promise(done => startNsh(nshArgs).on('close', done));

/** Writes the licences of everything `target` contains into the staged app, in place of the empty list in `lib/licenses.ts`. */
async function stageLicenses(target, staging) {
	// Generates the Rust packages of the app, which `nsh package` then reuses.
	const code = await runNsh(['build', staging, '--out', join(staging, 'build')]);
	if (code !== 0) throw new Error(`nsh build failed (${code ?? 'interrupted'})`);
	const [name, rustTarget] = nativeTargets.get(target);
	const manifest = join(staging, '.nsh/rust-describe', name, 'Cargo.toml');
	const licenses = execFileSync('bun', ['../scripts/third-party-licenses.ts', 'app', manifest, rustTarget], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit']});
	writeFileSync(join(staging, 'licenses.ts'), `export const licenses: [string, string][] = ${licenses};\n`);
	const entry = join(staging, 'entry.tsx');
	const source = readFileSync(entry, 'utf8');
	if (!source.includes("'../lib/licenses'")) throw new Error('shell.tsx does not import ./lib/licenses');
	writeFileSync(entry, source.replace("'../lib/licenses'", "'./licenses'"));
}

async function main() {
	if (args[0] !== 'package' || args[1] !== 'shell.tsx') {
		throw new Error(`Usage: bun scripts/package-native.mjs package shell.tsx --target ${[...nativeTargets.keys()].join('|')} [options]`);
	}
	const targetIndex = args.indexOf('--target');
	const target = targetIndex === -1 ? undefined : args[targetIndex + 1];
	if (!nativeTargets.has(target)) throw new Error(`Native packaging requires --target ${[...nativeTargets.keys()].join(', ')}`);

	process.chdir(frontendDir);
	const staging = join(frontendDir, '.nsh');
	mkdirSync(staging, {recursive: true});
	const config = interfaceConfig(JSON.parse(readFileSync(join(frontendDir, 'nsh.json'), 'utf8')));
	if (target === 'ios' || target === 'ios-simulator') {
		if (args.some(arg => /^(--id|--build)(=|$)/.test(arg))) {
			throw new Error('The iOS shell must use the ID and build in nsh.json to load signed interfaces.');
		}
		delete config.android;
	} else if (target === 'android') {
		const android = config.android ?? {};
		const permissions = Array.isArray(android.permissions) ? android.permissions : [];
		if (!hasInternetPermission(permissions)) permissions.push('android.permission.INTERNET');
		config.android = {...android, permissions};
	}
	config.entry = stageEntry('shell.tsx', staging);
	config.dependencies = {'oxide-host': {path: '../host'}};
	writeFileSync(join(staging, 'nsh.json'), JSON.stringify(config, null, '\t') + '\n');

	await stageLicenses(target, staging);
	const code = await runNsh(['package', staging, ...args.slice(2)]);
	if (code !== 0) process.exitCode = code ?? 1;
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
