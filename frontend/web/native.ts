// The parts of `nsh/desktop`, `nsh/mobile`, `nsh/updater`, `crypto` and `fs/promises` that shared files import and only native apps call.
export const Application = {};
export const BackHandler = {on: (_event: 'press', _handler: () => boolean) => {}};
export const FileDialog = {};
export const isAvailable = () => false;
export const shellInfo = () => ({packages: false});
export const windows = {};
export const [createHash, mkdir, readFile, rename, unlink, writeFile] = Array(6).fill(() => {
	throw new Error('Only in the native apps');
});
