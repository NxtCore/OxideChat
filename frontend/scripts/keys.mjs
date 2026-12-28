// Makes the keys once: `keys/release.*` sign the interfaces, and the app trusts what `keys/root.secret` certified.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';

const nsh = (...args) => execFileSync('nsh', args, {stdio: 'inherit'});
const config = readFileSync('nsh.json', 'utf8');

if (existsSync('keys/root.secret')) throw new Error('keys/ has keys already. Apps built with them accept no others.');
mkdirSync('keys', {recursive: true});
nsh('keygen', 'keys/root');
nsh('keygen', 'keys/release');
// An installed app checks the certificate at every start, so it has to outlive the oldest server in use.
nsh('certify', '--root', 'keys/root.secret', '--key', 'keys/release.pub', '--apps', JSON.parse(config).id, '--days', '7300', '-o', 'keys/release.cert');

const root = readFileSync('keys/root.pub', 'utf8').trim();
writeFileSync('nsh.json', config.replace(/"publicKey": "[^"]*"/, `"publicKey": "${root}"`).replace(/"roots": \[[^\]]*\]/, `"roots": ["${root}"]`));
