import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {validateExternalKeysDir} from './external-path.mjs';

const dir = validateExternalKeysDir(process.env.NSH_KEYS_DIR ?? process.argv[2]);

const nsh = (...args) => execFileSync('nsh', args, {stdio: 'inherit'});
const config = readFileSync('nsh.json', 'utf8');
const rootSecret = join(dir, 'root.secret');

mkdirSync(dir, {recursive: true, mode: 0o700});
nsh('keygen', join(dir, 'root'));
nsh('keygen', join(dir, 'release'));
// An installed app checks the certificate at every start, so it has to outlive the oldest server in use.
nsh('certify', '--root', rootSecret, '--key', join(dir, 'release.pub'), '--apps', JSON.parse(config).id, '--days', '7300', '-o', join(dir, 'release.cert'));

const root = readFileSync(join(dir, 'root.pub'), 'utf8').trim();
writeFileSync('nsh.json', config.replace(/"publicKey": "[^"]*"/, `"publicKey": "${root}"`).replace(/"roots": \[[^\]]*\]/, `"roots": ["${root}"]`));
console.log(`Keys written to ${dir}. Keep root.secret offline; commit only the public key now in nsh.json.`);
