import {mkdirSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {buildUiPrompt, uiPacks} from '../utils/interactiveUi/prompt';

const dir = new URL('../../src/types/chat/interactive_ui_prompts/', import.meta.url);
mkdirSync(dir, {recursive: true});
for (const file of readdirSync(dir)) {
	if (file.endsWith('.md')) rmSync(new URL(file, dir));
}
for (const pack of uiPacks()) {
	writeFileSync(new URL(`${pack}.md`, dir), `${buildUiPrompt(pack)}\n`);
}
