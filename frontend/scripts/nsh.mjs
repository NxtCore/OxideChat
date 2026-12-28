// Runs `nsh` without its warnings about classes the port takes care of: `node scripts/nsh.mjs package main.tsx --target web`.
import {spawn} from 'node:child_process';
import {existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {isHandled} from '../lib/class-names.mjs';

const file = fileURLToPath(import.meta.url);

function compareVersions(a, b) {
	const pa = a.split('.').map(Number);
	const pb = b.split('.').map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

function newestNdk(sdk) {
	const dir = join(sdk, 'ndk');
	if (!existsSync(dir)) return null;
	const versions = readdirSync(dir, {withFileTypes: true})
		.filter(entry => entry.isDirectory())
		.map(entry => entry.name)
		.sort(compareVersions);
	return versions.at(-1) ?? null;
}

export function ndkLlvmBin(env) {
	if (env.LIBCLANG_PATH) return null;
	const ndk = env.ANDROID_NDK_HOME ?? env.ANDROID_NDK_ROOT;
	if (ndk) return join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin');
	const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
	if (!sdk) return null;
	const version = newestNdk(sdk);
	return version ? join(sdk, 'ndk', version, 'toolchains/llvm/prebuilt/windows-x86_64/bin') : null;
}

export function childEnv(args, env, platform) {
	if (platform !== 'win32') return env;
	if (env.LIBCLANG_PATH) return env;
	if (args[0] !== 'package') return env;
	const targetIndex = args.indexOf('--target');
	if (targetIndex === -1 || args[targetIndex + 1] !== 'android') return env;
	const bin = ndkLlvmBin(env);
	if (!bin || !existsSync(bin)) return env;
	return {...env, PATH: `${bin};${env.PATH ?? ''}`};
}

export function startNsh(args, print = console.error) {
	const nsh = spawn('nsh', args, {
		cwd: join(file, '../..'),
		stdio: ['inherit', 'inherit', 'pipe'],
		env: childEnv(args, process.env, process.platform),
	});
	createInterface({input: nsh.stderr}).on('line', line => {
		const unknown = /unknown class `(.*)`/.exec(line);
		if (!unknown || !isHandled(unknown[1])) print(line);
	});
	nsh.on('error', error => {
		console.error(`nsh did not start: ${error.message}`);
		process.exit(1);
	});
	return nsh;
}

if (process.argv[1] === file) startNsh(process.argv.slice(2)).on('close', code => process.exit(code ?? 1));
