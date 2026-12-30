import {expect, test} from 'bun:test';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test.skipIf(process.platform === 'win32')('a terminated signer leaves the previous package and manifest untouched', () => {
	const out = mkdtempSync(join(tmpdir(), 'oxide-publish-'));
	try {
		const fake = join(out, 'nsh');
		writeFileSync(fake, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "nsh 0.11.1"; exit 0; fi\nkill -TERM $$\n', {mode: 0o755});
		writeFileSync(join(out, 'interface.nshpkg'), 'previous');
		writeFileSync(join(out, 'interface.json'), '{}');
		const child = Bun.spawnSync([process.execPath, 'scripts/interface.mjs', out], {
			cwd: join(import.meta.dir, '..'),
			env: {...process.env, PATH: `${out}:${process.env.PATH}`, NSH_RELEASE_KEY_FILE: fake, NSH_RELEASE_CERT_FILE: fake},
		});
		expect(child.exitCode).not.toBe(0);
		expect(child.stderr.toString()).toContain('NSH signing failed');
		expect(readFileSync(join(out, 'interface.nshpkg'), 'utf8')).toBe('previous');
		expect(readFileSync(join(out, 'interface.json'), 'utf8')).toBe('{}');
		expect(readdirSync(out).sort()).toEqual(['interface.json', 'interface.nshpkg', 'nsh']);
	} finally {
		rmSync(out, {recursive: true, force: true});
	}
});
