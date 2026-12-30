import {execFileSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync, realpathSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';

/** Collects the licence texts of the packages we distribute; docs/agents/operations.md says where each list ends up. */
interface Package {
	name: string;
	version: string;
	license: string;
	texts: string[];
}

const ROOT = resolve(import.meta.dirname, '..');
const LICENSE_FILE = /^(licen[cs]e|copying|notice|copyright|unlicense)([-._].*)?$/i;
const ALLOWED = new Set([
	'0BSD', 'Apache-2.0', 'Apache-2.0 WITH LLVM-exception', 'BSD-2-Clause', 'BSD-3-Clause', 'BSL-1.0', 'BlueOak-1.0.0', 'CC0-1.0',
	'CDLA-Permissive-2.0', 'ISC', 'MIT', 'MIT-0', 'OFL-1.1', 'Unicode-3.0', 'Unlicense', 'Zlib',
]);

/** Crates that are published without their licence file, by the start of their name. */
const CRATE_TEXTS: [string, string][] = [
	['alloc-stdlib', 'alloc-stdlib'],
	['cranelift-', 'apache-2.0-llvm'],
	['extism', 'extism'],
	['fxprof-processed-profile', 'samply'],
	['google-cloud-', 'apache-2.0'],
	['include_dir', 'include_dir'],
	['ittapi', 'ittapi'],
	['pulley-', 'apache-2.0-llvm'],
	['taffy', 'taffy'],
	['wasmtime-', 'apache-2.0-llvm'],
	['wast', 'apache-2.0-llvm'],
];

/** Build tools that end up in no bundle and no image. */
const BUILD_ONLY = new Set(['caniuse-lite', 'lightningcss']);

function licenseTexts(directory: string): string[] {
	return readdirSync(directory, {withFileTypes: true, recursive: true})
		.filter(entry => entry.isFile() && (LICENSE_FILE.test(entry.name) || /[\\/]licenses$/i.test(entry.parentPath)) && !/\.(rs|c|h|js|ts|json|py)$/i.test(entry.name))
		.map(entry => join(entry.parentPath, entry.name))
		.filter(path => !path.slice(directory.length).includes('/node_modules/'))
		.sort()
		.map(path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim())
		.filter(text => text && !/^\s*GNU GENERAL PUBLIC LICENSE/.test(text));
}

export function isAllowed(expression: string): boolean {
	const plain = expression.replaceAll('/', ' OR ').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
	return plain.split(' AND ').every(part => part.split(' OR ').some(license => ALLOWED.has(license.trim())));
}

export function rustPackages(manifest: string): Package[] {
	const target = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], {encoding: 'utf8'}))![1]!;
	const metadata = JSON.parse(
		execFileSync('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', target, '--manifest-path', manifest], {
			encoding: 'utf8',
			maxBuffer: 256 * 1024 * 1024,
			stdio: ['ignore', 'pipe', 'inherit'],
		})
	);
	const nodes = new Map<string, any>(metadata.resolve.nodes.map((node: any) => [node.id, node]));
	const linked = new Set<string>([metadata.resolve.root]);
	for (const id of linked) {
		for (const dependency of nodes.get(id).deps) {
			if (dependency.dep_kinds.some((kind: any) => kind.kind === null)) linked.add(dependency.pkg);
		}
	}
	linked.delete(metadata.resolve.root);
	return metadata.packages
		.filter((crate: any) => linked.has(crate.id))
		.map((crate: any) => {
			const texts = licenseTexts(dirname(crate.manifest_path));
			const known = CRATE_TEXTS.find(([prefix]) => crate.name.startsWith(prefix))?.[1];
			if (!texts.length && known) texts.push(readFileSync(join(ROOT, 'scripts/licenses', `${known}.txt`), 'utf8').trim());
			return {name: crate.name, version: crate.version, license: crate.license ?? '', texts};
		});
}

function findPackage(name: string, from: string): string | undefined {
	for (let directory = from; ; directory = dirname(directory)) {
		const candidate = join(directory, 'node_modules', name);
		if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
		if (dirname(directory) === directory) return undefined;
	}
}

const manifestOf = (directory: string) => JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));

/** The directories of the packages that contain `files`, such as the modules of a bundle. */
export function packagesOfFiles(files: Iterable<string>): string[] {
	const found = new Set<string>();
	for (const file of files) {
		const match = /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file);
		if (match) found.add(realpathSync(match[1]!));
	}
	return [...found];
}

/** The packages in `directories` and everything they depend on at runtime. `skip` leaves out the listed ones themselves. */
export function npmPackages(directories: string[], skip: string[] = []): Package[] {
	const all = new Set(directories.map(directory => realpathSync(directory)));
	for (const directory of all) {
		for (const name of Object.keys(manifestOf(directory).dependencies ?? {})) {
			const found = findPackage(name, directory);
			if (found && !BUILD_ONLY.has(name)) all.add(found);
		}
	}
	for (const directory of skip) all.delete(realpathSync(directory));
	return [...all].map(directory => {
		const {name, version, license, author} = manifestOf(directory);
		const texts = licenseTexts(directory);
		const by = typeof author === 'string' ? author : author?.name;
		if (!texts.length) texts.push(`Published under ${license} without a licence file${by ? ` by ${by}` : ''}. The standard texts are part of this document.`);
		return {name, version, license: typeof license === 'string' ? license : '', texts};
	});
}

/** Prints every distinct text once, below the packages it belongs to. */
export function formatPackages(title: string, packages: Package[]): string {
	const problems = packages.filter(item => !item.texts.length || !isAllowed(item.license));
	if (problems.length) {
		const list = problems.map(item => `  ${item.name} ${item.version}: ${item.license || 'no licence'}${item.texts.length ? ' is not allowed' : ', no text'}`);
		throw new Error(`Check these licences (scripts/third-party-licenses.ts):\n${list.join('\n')}`);
	}
	const sections = new Map<string, string[]>();
	for (const item of packages.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) {
		for (const text of new Set(item.texts)) {
			sections.set(text, [...(sections.get(text) ?? []), `${item.name} ${item.version} (${item.license})`]);
		}
	}
	const line = '='.repeat(80);
	return [title, ...[...sections].map(([text, names]) => `${line}\n${names.join('\n')}\n${line}\n\n${text}`)].join('\n\n') + '\n';
}

export function webNotices(packages: Package[]): string {
	const own = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
	return `${own}\n${formatPackages('# Packages in the web app\n\nWhere a package offers a choice of licences, OxideChat uses the permissive one.', packages)}`;
}

if (import.meta.main) {
	const [kind, path = '.'] = process.argv.slice(2);
	if (kind === 'rust') {
		const title = 'Rust crates in OxideChat\n\nWhere a crate offers a choice of licences, OxideChat uses the permissive one.';
		process.stdout.write(formatPackages(title, rustPackages(path)));
	} else if (kind === 'npm') {
		process.stdout.write(webNotices(npmPackages([path], [path])));
	} else {
		throw new Error('Usage: third-party-licenses.ts rust <Cargo.toml> | npm <directory>');
	}
}
