import {chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nshBin = process.env.NSH_BIN || 'nsh';
const declarations = [
	'.nsh/tsconfig.json',
	'.nsh/types/nsh/globals.d.ts',
	'.nsh/types/nsh/assets.d.ts',
	'.nsh/types/nsh/tokens.d.ts',
	'.nsh/types/nsh/translations.d.ts',
];
const checks = [
	{name: 'NSH main', config: 'tsconfig.nsh-main.json', entry: 'main.tsx'},
	{name: 'NSH shell', config: 'tsconfig.nsh-shell.json', entry: 'shell.tsx'},
	{name: 'Solid main', config: 'tsconfig.solid.json', entry: 'web/main.ts'},
	{name: 'Office pane', config: 'tsconfig.solid.json', entry: 'web/office/pane.ts'},
];
const formatHost = {
	getCurrentDirectory: () => frontendDir,
	getCanonicalFileName: file => file,
	getNewLine: () => '\n',
};

async function run(command, args) {
	const child = Bun.spawn([command, ...args], {
		cwd: frontendDir,
		env: {...process.env, NO_COLOR: '1'},
		stdout: 'pipe',
		stderr: 'pipe',
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return {code, stdout, stderr};
}

function output(result) {
	return `${result.stdout}${result.stderr}`.trim();
}

function shellQuote(value) {
	return `'${value.replaceAll("'", "'\\''")}'`;
}

function makeTscLauncher() {
	const directory = mkdtempSync(join(tmpdir(), 'oxidechat-entry-check-'));
	if (process.platform === 'win32') {
		const path = join(directory, 'tsc.cmd');
		writeFileSync(path, `@echo off\r\n"${process.execPath}" run --cwd "${frontendDir}" tsc %*\r\n`);
		return {directory, path};
	}
	const path = join(directory, 'tsc');
	writeFileSync(path, `#!/bin/sh\nexec ${shellQuote(process.execPath)} run --cwd ${shellQuote(frontendDir)} tsc "$@"\n`);
	chmodSync(path, 0o755);
	return {directory, path};
}

async function generateDeclarations() {
	const version = await run(nshBin, ['--version']);
	if (version.code !== 0 || !/^nsh 0\.11\.1(?:\s|$)/.test(version.stdout.trim())) {
		throw new Error(`NSH 0.11.1 is required (found: ${output(version) || 'not executable'}). CI installs it with scripts/install-nsh.sh; set NSH_BIN to its binary.`);
	}
	const launcher = makeTscLauncher();
	try {
		const result = await run(nshBin, [
			'check',
			'main.tsx',
			'--tsc',
			launcher.path,
			'--format',
			'json',
			'--',
			'--incremental',
			'false',
		]);
		if (result.code !== 0) throw new Error(`NSH declaration generation failed:\n${output(result)}`);
		const missing = declarations.filter(file => !existsSync(join(frontendDir, file)));
		if (missing.length) throw new Error(`NSH did not generate: ${missing.join(', ')}`);
	} finally {
		rmSync(launcher.directory, {recursive: true, force: true});
	}
}

function samePath(left, right) {
	const a = resolve(left);
	const b = resolve(right);
	return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function loadProgram(check) {
	const configPath = join(frontendDir, check.config);
	const read = ts.readConfigFile(configPath, ts.sys.readFile);
	if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
	const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(configPath), {noEmit: true, incremental: false}, configPath);
	if (parsed.errors.length) throw new Error(ts.formatDiagnostics(parsed.errors, formatHost));
	const program = ts.createProgram({rootNames: parsed.fileNames, options: {...parsed.options, noEmit: true, incremental: false}});
	const entryPath = resolve(frontendDir, check.entry);
	const source = program.getSourceFiles().find(file => samePath(file.fileName, entryPath));
	if (!source) throw new Error(`${check.config} does not include ${check.entry}`);
	return {program, source};
}

function diagnosticsFor(check, comprehensive) {
	const {program, source} = loadProgram(check);
	return comprehensive ? ts.getPreEmitDiagnostics(program) : ts.getPreEmitDiagnostics(program, source);
}

function printResult(check, diagnostics, comprehensive, strict) {
	const errors = diagnostics.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error).length;
	const warnings = diagnostics.length - errors;
	console.log(`\n${check.name} (${comprehensive ? 'full imported graph' : 'entry only'}): ${errors} error(s), ${warnings} warning(s)${comprehensive && !strict ? ' - advisory report' : ''}`);
	const formatted = ts.formatDiagnostics(diagnostics, formatHost);
	if (formatted) process.stdout.write(formatted);
	return errors;
}

async function main() {
	const args = new Set(process.argv.slice(2));
	const unknown = [...args].filter(arg => !['--report', '--strict', '--help'].includes(arg));
	if (unknown.length) throw new Error(`Unknown option(s): ${unknown.join(', ')}`);
	if (args.has('--help')) {
		console.log('Usage: bun scripts/check-entries.mjs [--report] [--strict]\n\nDefault: check each entry source and fail on its diagnostics.\n--report: print diagnostics from every imported file; type debt is advisory.\n--strict: print the full graph and fail on every type error.');
		return;
	}
	await generateDeclarations();
	const comprehensive = args.has('--report') || args.has('--strict');
	const strict = args.has('--strict');
	let failed = false;
	for (const check of checks) {
		try {
			const diagnostics = diagnosticsFor(check, comprehensive);
			const errors = printResult(check, diagnostics, comprehensive, strict);
			if (errors && (!comprehensive || strict)) failed = true;
		} catch (error) {
			failed = true;
			console.error(`\n${check.name}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	if (comprehensive && !strict) console.log('\nFull-graph diagnostics are advisory; use --strict to make them blocking.');
	if (failed) process.exitCode = 1;
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
});
