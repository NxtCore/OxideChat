// Runs `nsh` without its warnings about classes the port takes care of: `node scripts/nsh.mjs package main.tsx --target web`.
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {isHandled} from '../lib/class-names.mjs';

const file = fileURLToPath(import.meta.url);

export function startNsh(args, print = console.error) {
	const nsh = spawn('nsh', args, {cwd: join(file, '../..'), stdio: ['inherit', 'inherit', 'pipe']});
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
