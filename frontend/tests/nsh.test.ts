import {afterAll, describe, expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {childEnv, ndkLlvmBin} from '../scripts/nsh.mjs';

const testRoot = mkdtempSync(join(tmpdir(), 'oxidechat-nsh-'));

afterAll(() => rmSync(testRoot, {recursive: true, force: true}));

function fakeNdk(name) {
	const dir = join(testRoot, name);
	mkdirSync(join(dir, 'toolchains/llvm/prebuilt/windows-x86_64/bin'), {recursive: true});
	return dir;
}

function fakeSdk(name, versions) {
	const dir = join(testRoot, name);
	for (const version of versions) {
		mkdirSync(join(dir, 'ndk', version, 'toolchains/llvm/prebuilt/windows-x86_64/bin'), {recursive: true});
	}
	return dir;
}

describe('ndkLlvmBin', () => {
	test('returns null when LIBCLANG_PATH is set', () => {
		expect(ndkLlvmBin({LIBCLANG_PATH: '/custom/libclang', ANDROID_NDK_HOME: '/ndk'})).toBeNull();
	});

	test('returns the LLVM bin under ANDROID_NDK_HOME', () => {
		const ndk = fakeNdk('ndk-home');
		expect(ndkLlvmBin({ANDROID_NDK_HOME: ndk})).toBe(join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin'));
	});

	test('returns the LLVM bin under ANDROID_NDK_ROOT when ANDROID_NDK_HOME is absent', () => {
		const ndk = fakeNdk('ndk-root');
		expect(ndkLlvmBin({ANDROID_NDK_ROOT: ndk})).toBe(join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin'));
	});

	test('prefers ANDROID_NDK_HOME over ANDROID_NDK_ROOT', () => {
		const home = fakeNdk('ndk-prefer-home');
		const root = fakeNdk('ndk-prefer-root');
		expect(ndkLlvmBin({ANDROID_NDK_HOME: home, ANDROID_NDK_ROOT: root})).toBe(
			join(home, 'toolchains/llvm/prebuilt/windows-x86_64/bin')
		);
	});

	test('picks the newest NDK under ANDROID_HOME/ndk', () => {
		const sdk = fakeSdk('sdk-home', ['28.0.12345', '29.0.14206865', '27.0.11718014']);
		expect(ndkLlvmBin({ANDROID_HOME: sdk})).toBe(
			join(sdk, 'ndk/29.0.14206865/toolchains/llvm/prebuilt/windows-x86_64/bin')
		);
	});

	test('picks the newest NDK under ANDROID_SDK_ROOT/ndk when ANDROID_HOME is absent', () => {
		const sdk = fakeSdk('sdk-root', ['26.0.10792818', '29.0.14206865']);
		expect(ndkLlvmBin({ANDROID_SDK_ROOT: sdk})).toBe(
			join(sdk, 'ndk/29.0.14206865/toolchains/llvm/prebuilt/windows-x86_64/bin')
		);
	});

	test('prefers ANDROID_HOME over ANDROID_SDK_ROOT', () => {
		const home = fakeSdk('sdk-prefer-home', ['29.0.14206865']);
		const root = fakeSdk('sdk-prefer-root', ['28.0.12345']);
		expect(ndkLlvmBin({ANDROID_HOME: home, ANDROID_SDK_ROOT: root})).toBe(
			join(home, 'ndk/29.0.14206865/toolchains/llvm/prebuilt/windows-x86_64/bin')
		);
	});

	test('returns null when no Android env vars are set', () => {
		expect(ndkLlvmBin({})).toBeNull();
	});

	test('returns null when ANDROID_HOME has no ndk directory', () => {
		const sdk = join(testRoot, 'sdk-no-ndk');
		mkdirSync(sdk, {recursive: true});
		expect(ndkLlvmBin({ANDROID_HOME: sdk})).toBeNull();
	});

	test('returns null when ANDROID_HOME/ndk has no version directories', () => {
		const sdk = join(testRoot, 'sdk-empty-ndk');
		mkdirSync(join(sdk, 'ndk'), {recursive: true});
		expect(ndkLlvmBin({ANDROID_HOME: sdk})).toBeNull();
	});
});

describe('childEnv', () => {
	test('returns env unchanged on non-Windows platforms', () => {
		const env = {ANDROID_NDK_HOME: fakeNdk('ndk-linux'), PATH: '/usr/bin'};
		expect(childEnv(['package', 'main.tsx', '--target', 'android'], env, 'linux')).toBe(env);
		expect(childEnv(['package', 'main.tsx', '--target', 'android'], env, 'darwin')).toBe(env);
	});

	test('returns env unchanged when LIBCLANG_PATH is set', () => {
		const env = {LIBCLANG_PATH: '/custom', ANDROID_NDK_HOME: fakeNdk('ndk-libclang'), PATH: 'C:\\Windows'};
		expect(childEnv(['package', 'main.tsx', '--target', 'android'], env, 'win32')).toBe(env);
	});

	test('returns env unchanged when the command is not package', () => {
		const env = {ANDROID_NDK_HOME: fakeNdk('ndk-serve'), PATH: 'C:\\Windows'};
		expect(childEnv(['serve', '--target', 'android'], env, 'win32')).toBe(env);
	});

	test('returns env unchanged when --target is not android', () => {
		const env = {ANDROID_NDK_HOME: fakeNdk('ndk-web'), PATH: 'C:\\Windows'};
		expect(childEnv(['package', 'main.tsx', '--target', 'web'], env, 'win32')).toBe(env);
		expect(childEnv(['package', 'main.tsx', '--target', 'windows'], env, 'win32')).toBe(env);
	});

	test('returns env unchanged when --target is missing', () => {
		const env = {ANDROID_NDK_HOME: fakeNdk('ndk-no-target'), PATH: 'C:\\Windows'};
		expect(childEnv(['package', 'main.tsx'], env, 'win32')).toBe(env);
	});

	test('prepends the NDK LLVM bin to PATH for package --target android on Windows', () => {
		const ndk = fakeNdk('ndk-android');
		const bin = join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin');
		const env = {ANDROID_NDK_HOME: ndk, PATH: 'C:\\Windows;C:\\Windows\\System32'};
		const result = childEnv(['package', 'main.tsx', '--target', 'android'], env, 'win32');
		expect(result).not.toBe(env);
		expect(result.PATH).toBe(`${bin};C:\\Windows;C:\\Windows\\System32`);
		expect(result.ANDROID_NDK_HOME).toBe(ndk);
	});

	test('prepends the newest NDK LLVM bin from ANDROID_HOME/ndk', () => {
		const sdk = fakeSdk('sdk-android', ['28.0.12345', '29.0.14206865']);
		const bin = join(sdk, 'ndk/29.0.14206865/toolchains/llvm/prebuilt/windows-x86_64/bin');
		const env = {ANDROID_HOME: sdk, PATH: 'C:\\Windows'};
		const result = childEnv(['package', 'shell.tsx', '--target', 'android'], env, 'win32');
		expect(result.PATH).toBe(`${bin};C:\\Windows`);
	});

	test('returns env unchanged when no NDK is found', () => {
		const env = {PATH: 'C:\\Windows'};
		expect(childEnv(['package', 'main.tsx', '--target', 'android'], env, 'win32')).toBe(env);
	});

	test('returns env unchanged when the computed LLVM bin does not exist', () => {
		const env = {ANDROID_NDK_HOME: join(testRoot, 'nonexistent-ndk'), PATH: 'C:\\Windows'};
		expect(childEnv(['package', 'main.tsx', '--target', 'android'], env, 'win32')).toBe(env);
	});

	test('handles an empty PATH', () => {
		const ndk = fakeNdk('ndk-empty-path');
		const bin = join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin');
		const env = {ANDROID_NDK_HOME: ndk};
		const result = childEnv(['package', 'main.tsx', '--target', 'android'], env, 'win32');
		expect(result.PATH).toBe(`${bin};`);
	});
});
