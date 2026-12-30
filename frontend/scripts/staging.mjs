import {copyFileSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';

/** Extensions NSH bundles as assets: they must resolve inside the app's directory. */
const ASSET = /\.(woff2?|png|jpe?g|gif|webp|css|svg)$/;

const STATIC = /^(\s*import\s+(?:[^'"]*?\sfrom\s+)?)(['"])([^'"]+)\2(.*)$/;
const DYNAMIC = /(import\s*\(\s*)(['"])([^'"]+)\2(\s*\))/g;

/**
 * Writes an entry file into a staging directory, copying the assets it imports next to it
 * and pointing its relative code imports back at the checkout. The current directory must
 * be the checkout root the entry's relative imports resolve against (frontend/).
 *
 * @param {string} entry - The entry file, relative to the current directory (e.g. `main.tsx`).
 * @param {string} staging - The staging directory, one level inside the current directory.
 * @param {string} [name] - The entry file name in the staging directory.
 * @returns {string} The entry file name written into the staging directory.
 */
export function stageEntry(entry, staging, name = 'entry.tsx') {
	const source = readFileSync(entry, 'utf8');
	const lines = source.split(/\r?\n/).map(line => stageLine(line, staging));
	writeFileSync(join(staging, name), lines.join('\n'));
	return name;
}

function stageLine(line, staging) {
	const stat = STATIC.exec(line);
	if (stat) {
		const [, prefix, quote, specifier, suffix] = stat;
		return prefix + quote + stageSpecifier(specifier, staging) + quote + suffix;
	}
	if (line.trimStart().startsWith('//')) return line;
	return line.replace(DYNAMIC, (all, prefix, quote, specifier, suffix) => prefix + quote + stageSpecifier(specifier, staging) + quote + suffix);
}

function stageSpecifier(specifier, staging) {
	if (!specifier.startsWith('.')) return specifier;
	if (ASSET.test(specifier)) {
		const file = basename(specifier);
		copyFileSync(specifier, join(staging, file));
		return `./${file}`;
	}
	return specifier.startsWith('./') ? `../${specifier.slice(2)}` : `../${specifier}`;
}
