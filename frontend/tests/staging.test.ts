import {afterAll, describe, expect, test} from 'bun:test';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {stageEntry} from '../scripts/staging.mjs';

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const testRoot = mkdtempSync(join(tmpdir(), 'oxidechat-staging-'));

afterAll(() => rmSync(testRoot, {recursive: true, force: true}));

function freshStaging() {
	const dir = mkdtempSync(join(testRoot, 'staging-'));
	return dir;
}

function writeEntry(content: string) {
	const dir = mkdtempSync(join(testRoot, 'entry-'));
	const file = join(dir, 'main.tsx');
	writeFileSync(file, content);
	return file;
}

describe('stageEntry', () => {
	test('copies asset imports into the staging directory and rewrites them to local paths', () => {
		// Use the real woff2 from the frontend as the asset.
		const woff2 = join(frontendDir, 'node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2');
		const staging = freshStaging();
		const entry = writeEntry(`import './node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2';\nimport App from './app';\n`);
		// stageEntry resolves assets against cwd; run from frontendDir.
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			const name = stageEntry(entry, staging);
			expect(name).toBe('entry.tsx');
			const written = readFileSync(join(staging, name), 'utf8');
			expect(written).toContain(`import './outfit-latin-wght-normal.woff2';`);
			expect(written).toContain(`import App from '../app';`);
			// The asset was copied into the staging directory.
			const copied = readFileSync(join(staging, 'outfit-latin-wght-normal.woff2'));
			const original = readFileSync(woff2);
			expect(copied.equals(original)).toBe(true);
		} finally {
			process.chdir(previous);
		}
	});

	test('rewrites relative code imports with ../ prefix', () => {
		const staging = freshStaging();
		const entry = writeEntry(
			[
				`import {mount} from 'nsh';`,
				`import App from './app';`,
				`import {startHead} from './lib/nuxt';`,
				`import './stores/budgetStore';`,
				`import * as base from 'nsh/base';`,
				``,
				`const x = 1;`,
			].join('\n')
		);
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			stageEntry(entry, staging);
			const written = readFileSync(join(staging, 'entry.tsx'), 'utf8');
			expect(written).toContain(`import {mount} from 'nsh';`);
			expect(written).toContain(`import App from '../app';`);
			expect(written).toContain(`import {startHead} from '../lib/nuxt';`);
			expect(written).toContain(`import '../stores/budgetStore';`);
			expect(written).toContain(`import * as base from 'nsh/base';`);
			expect(written).toContain(`const x = 1;`);
		} finally {
			process.chdir(previous);
		}
	});

	test('rewrites dynamic imports with ../ prefix', () => {
		const staging = freshStaging();
		const entry = writeEntry(`usePage(await (await import('./lib/page')).openPage());\n`);
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			stageEntry(entry, staging);
			const written = readFileSync(join(staging, 'entry.tsx'), 'utf8');
			expect(written).toContain(`import('../lib/page')`);
			expect(written).not.toContain(`import('./lib/page')`);
		} finally {
			process.chdir(previous);
		}
	});

	test('leaves bare specifiers and non-import lines unchanged', () => {
		const staging = freshStaging();
		const entry = writeEntry(
			[
				`import {mount, Scroll, View} from 'nsh';`,
				`import {Checkbox} from 'nsh/base';`,
				``,
				`// A comment with import('./fake') inside`,
				`const s = "import './not-an-import'";`,
			].join('\n')
		);
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			stageEntry(entry, staging);
			const written = readFileSync(join(staging, 'entry.tsx'), 'utf8');
			expect(written).toContain(`import {mount, Scroll, View} from 'nsh';`);
			expect(written).toContain(`import {Checkbox} from 'nsh/base';`);
			// Lines that are not import statements at the start are unchanged.
			expect(written).toContain(`// A comment with import('./fake') inside`);
			expect(written).toContain(`const s = "import './not-an-import'";`);
		} finally {
			process.chdir(previous);
		}
	});

	test('accepts a custom entry file name', () => {
		const staging = freshStaging();
		const entry = writeEntry(`import App from './app';\n`);
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			const name = stageEntry(entry, staging, 'shell-entry.tsx');
			expect(name).toBe('shell-entry.tsx');
			const written = readFileSync(join(staging, 'shell-entry.tsx'), 'utf8');
			expect(written).toContain(`import App from '../app';`);
		} finally {
			process.chdir(previous);
		}
	});

	test('stages the real main.tsx without losing any line', () => {
		const staging = freshStaging();
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			stageEntry('main.tsx', staging);
			const original = readFileSync(join(frontendDir, 'main.tsx'), 'utf8').split('\n');
			const staged = readFileSync(join(staging, 'entry.tsx'), 'utf8').split('\n');
			expect(staged.length).toBe(original.length);
			// The woff2 import is rewritten to a local copy.
			expect(staged[0]).toBe(`import './outfit-latin-wght-normal.woff2';`);
			// The dynamic import is rewritten.
			expect(staged.some(line => line.includes(`import('../lib/page')`))).toBe(true);
			// Non-import lines are byte-identical.
			for (let i = 0; i < original.length; i++) {
				if (!original[i].startsWith('import') && !original[i].includes('import(')) {
					expect(staged[i]).toBe(original[i]);
				}
			}
		} finally {
			process.chdir(previous);
		}
	});

	test('stages the real shell.tsx without losing any line', () => {
		const staging = freshStaging();
		const previous = process.cwd();
		process.chdir(frontendDir);
		try {
			stageEntry('shell.tsx', staging);
			const original = readFileSync(join(frontendDir, 'shell.tsx'), 'utf8').split('\n');
			const staged = readFileSync(join(staging, 'entry.tsx'), 'utf8').split('\n');
			expect(staged.length).toBe(original.length);
			expect(staged[0]).toBe(`import './outfit-latin-wght-normal.woff2';`);
			for (let i = 0; i < original.length; i++) {
				if (!original[i].startsWith('import') && !original[i].includes('import(')) {
					expect(staged[i]).toBe(original[i]);
				}
			}
		} finally {
			process.chdir(previous);
		}
	});
});
