// Builds and signs the interface a server ships to the apps: `node scripts/interface.mjs [directory]`.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {startNsh} from './nsh.mjs';
import {validateExternalFile} from './external-path.mjs';

// Absolute, because Bun on Windows fails to make a folder that exists when its path starts with `..`.
const out = resolve(process.argv[2] ?? '../legacy/public/app');
const key = validateExternalFile(process.env.NSH_RELEASE_KEY_FILE, 'NSH_RELEASE_KEY_FILE');
const cert = validateExternalFile(process.env.NSH_RELEASE_CERT_FILE, 'NSH_RELEASE_CERT_FILE');
const file = join(out, 'interface.nshpkg');

mkdirSync(out, {recursive: true});
// The same build for every version, or the apps would refuse the older interface of a server that is rolled back.
const code = await new Promise(done =>
	startNsh(['publish', 'main.tsx', '--key', key, '--cert', cert, '--build', '2', '--source-map', 'none', '-o', file]).on('close', done)
);
if (code) process.exit(code);
const interfaceFile = {
	version: JSON.parse(readFileSync('nsh.json', 'utf8')).version,
	runtime: execFileSync('nsh', ['--version'], {encoding: 'utf8'}).split(' ')[1],
	sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
};
writeFileSync(join(out, 'interface.json'), JSON.stringify(interfaceFile));
console.log(interfaceFile);
