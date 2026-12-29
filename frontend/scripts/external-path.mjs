import {lstatSync, realpathSync, statSync} from 'node:fs';
import {basename, dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const repoRoot = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const caseInsensitive = process.platform === 'win32';

function fold(path) {
	return caseInsensitive ? path.toLowerCase() : path;
}

function canonical(path) {
	let current = resolve(path);
	const tail = [];
	while (true) {
		try {
			const real = realpathSync(current);
			return tail.length ? resolve(real, ...tail) : real;
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
			const parent = dirname(current);
			if (parent === current) return resolve(path);
			tail.unshift(basename(current));
			current = parent;
		}
	}
}

function isInsideRepo(path) {
	const rel = relative(fold(repoRoot), fold(canonical(path)));
	if (rel === '') return true;
	if (isAbsolute(rel)) return false;
	const [first] = rel.split(sep);
	return first !== '..';
}

function hasAnyEntry(dir, names) {
	for (const name of names) {
		try {
			lstatSync(resolve(dir, name));
			return name;
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
		}
	}
	return null;
}

export function validateExternalKeysDir(raw) {
	if (!raw || !raw.trim()) throw new Error('Set NSH_KEYS_DIR or pass a directory outside the repository, e.g. "$HOME/.oxidechat-signing/nsh"');
	const dir = resolve(raw.trim());
	if (isInsideRepo(dir)) throw new Error(`Keys directory must be outside the repository: ${dir}`);
	const existing = hasAnyEntry(dir, ['root.secret', 'root.pub', 'release.secret', 'release.pub', 'release.cert']);
	if (existing) throw new Error(`${dir} already has signing files (${existing}). Use a new empty directory outside the repo; to rotate, rebuild every app.`);
	return dir;
}

export function validateExternalFile(raw, label) {
	if (!raw || !raw.trim()) throw new Error(`Set ${label} to a file outside the repository.`);
	const file = resolve(raw.trim());
	if (isInsideRepo(file)) throw new Error(`${label} must be outside the repository: ${file}`);
	let stats;
	try {
		stats = statSync(file);
	} catch (error) {
		if (error.code === 'ENOENT') throw new Error(`${label} not found: ${file}`);
		throw error;
	}
	if (!stats.isFile()) throw new Error(`${label} is not a regular file: ${file}`);
	return file;
}
