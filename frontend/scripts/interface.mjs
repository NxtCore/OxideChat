// Builds and signs the interface a server ships to the apps: `node scripts/interface.mjs [directory]`.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {startNsh} from './nsh.mjs';
import {validateExternalFile} from './external-path.mjs';
import {interfaceConfig} from './interface-config.mjs';
import {stageEntry} from './staging.mjs';

// Absolute, because Bun on Windows fails to make a folder that exists when its path starts with `..`.
const out = resolve(process.argv[2] ?? '../legacy/public/app');
const key = validateExternalFile(process.env.NSH_RELEASE_KEY_FILE, 'NSH_RELEASE_KEY_FILE');
const cert = validateExternalFile(process.env.NSH_RELEASE_CERT_FILE, 'NSH_RELEASE_CERT_FILE');
const file = join(out, 'interface.nshpkg');
// Installed apps refuse a lower one: `DEFAULT_MINIMUM_BUILD` in host/src/updates/policy.rs.
const BUILD = '3';

mkdirSync(out, {recursive: true});

const staging = mkdtempSync(join(process.cwd(), '.interface-staging-'));
let code = 0;
try {
	const config = interfaceConfig(JSON.parse(readFileSync('nsh.json', 'utf8')));
	config.entry = stageEntry('main.tsx', staging);
	writeFileSync(join(staging, 'nsh.json'), JSON.stringify(config, null, '\t') + '\n');
	// The same build for every version, or the apps would refuse the older interface of a server that is rolled back.
	code = await new Promise(done =>
		startNsh(['publish', staging, '--key', key, '--cert', cert, '--build', BUILD, '--source-map', 'none', '-o', file]).on('close', done)
	);
} finally {
	rmSync(staging, {recursive: true, force: true});
}
if (code) process.exit(code);

const interfaceFile = {
	version: JSON.parse(readFileSync('nsh.json', 'utf8')).version,
	runtime: execFileSync('nsh', ['--version'], {encoding: 'utf8'}).split(' ')[1],
	sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
};
writeFileSync(join(out, 'interface.json'), JSON.stringify(interfaceFile));
console.log(interfaceFile);
