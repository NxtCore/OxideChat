// Compiles `android/` to the jar `nsh.json` lists. Needs a JDK and the Android SDK, as `nsh package --target android` does.
import {execFileSync} from 'node:child_process';
import {mkdirSync, readdirSync, rmSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk');
const platforms = join(sdk, 'platforms');
const platform = readdirSync(platforms)
	.sort((a, b) => parseFloat(a.slice(8)) - parseFloat(b.slice(8)))
	.at(-1);
const classes = '.nsh/shell-classes';
const run = (program, ...args) => execFileSync(program, args, {stdio: 'inherit'});

rmSync(classes, {recursive: true, force: true});
mkdirSync(classes, {recursive: true});
run(
	'javac',
	...['--release', '11', '-implicit:none', '-classpath', join(platforms, platform, 'android.jar')],
	...['-sourcepath', 'android/stub', '-d', classes, 'android/src/app/nxtcore/oxidechat/Shell.java']
);
run('jar', 'cf', '.nsh/shell.jar', '-C', classes, '.');
