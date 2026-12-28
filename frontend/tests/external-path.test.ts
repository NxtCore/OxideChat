import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {validateExternalFile, validateExternalKeysDir} from '../scripts/external-path.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const testRoot = mkdtempSync(join(tmpdir(), 'oxidechat-extpath-'));
let childCounter = 0;

function freshChild() {
	const dir = join(testRoot, `case-${childCounter++}`);
	mkdirSync(dir, {recursive: true});
	return dir;
}

afterAll(() => rmSync(testRoot, {recursive: true, force: true}));

describe('validateExternalKeysDir', () => {
	test('rejects empty, missing and in-repo paths', () => {
		expect(() => validateExternalKeysDir('')).toThrow();
		expect(() => validateExternalKeysDir('   ')).toThrow();
		expect(() => validateExternalKeysDir(undefined as any)).toThrow();
		expect(() => validateExternalKeysDir('.')).toThrow();
		expect(() => validateExternalKeysDir('..')).toThrow();
		expect(() => validateExternalKeysDir('keys')).toThrow();
		expect(() => validateExternalKeysDir('../legacy/public')).toThrow();
	});

	test('accepts a fresh directory outside the repo', () => {
		const dir = freshChild();
		expect(validateExternalKeysDir(dir)).toBe(dir);
	});

	test('accepts a not-yet-created directory outside the repo', () => {
		const dir = join(testRoot, 'not-created-yet', 'deep');
		expect(validateExternalKeysDir(dir)).toBe(dir);
	});

	test('rejects a directory that already has signing files', () => {
		const dir = freshChild();
		writeFileSync(join(dir, 'root.secret'), 'test');
		expect(() => validateExternalKeysDir(dir)).toThrow();
	});

	test('rejects a directory with a dangling symlink named like a key', () => {
		const dir = freshChild();
		try {
			symlinkSync(join(dir, 'nonexistent-target'), join(dir, 'release.secret'));
			expect(() => validateExternalKeysDir(dir)).toThrow();
		} catch (error) {
			if (error.code === 'EPERM') return;
			throw error;
		}
	});

	test('treats a ..-prefixed directory name inside the repo as in-repo', () => {
		expect(() => validateExternalKeysDir(join(repoRoot, '..named', 'keys'))).toThrow();
		expect(() => validateExternalKeysDir(join(repoRoot, '..another'))).toThrow();
	});

	test('treats the real parent directory as outside the repo', () => {
		const dir = join(testRoot, '..', 'sibling-of-testroot');
		expect(() => validateExternalKeysDir(dir)).not.toThrow();
	});
});

describe('validateExternalFile', () => {
	test('rejects empty, missing and in-repo paths', () => {
		expect(() => validateExternalFile('', 'NSH_RELEASE_KEY_FILE')).toThrow();
		expect(() => validateExternalFile(undefined as any, 'NSH_RELEASE_KEY_FILE')).toThrow();
		expect(() => validateExternalFile('keys/release.secret', 'NSH_RELEASE_KEY_FILE')).toThrow();
		expect(() => validateExternalFile('nsh.json', 'NSH_RELEASE_CERT_FILE')).toThrow();
		expect(() => validateExternalFile('../legacy/public/app/interface.json', 'NSH_RELEASE_CERT_FILE')).toThrow();
	});

	test('rejects a path that does not exist', () => {
		expect(() => validateExternalFile(join(testRoot, 'nonexistent.secret'), 'NSH_RELEASE_KEY_FILE')).toThrow();
	});

	test('rejects a directory passed as a file', () => {
		const dir = freshChild();
		expect(() => validateExternalFile(dir, 'NSH_RELEASE_KEY_FILE')).toThrow();
	});

	test('accepts an existing regular file outside the repo', () => {
		const dir = freshChild();
		const file = join(dir, 'release.secret');
		writeFileSync(file, 'test-only');
		expect(validateExternalFile(file, 'NSH_RELEASE_KEY_FILE')).toBe(file);
	});

	test('treats a ..-prefixed directory name inside the repo as in-repo', () => {
		expect(() => validateExternalFile(join(repoRoot, '..named', 'release.secret'), 'NSH_RELEASE_KEY_FILE')).toThrow();
	});
});
