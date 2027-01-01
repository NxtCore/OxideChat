/** Chrome refuses the clipboard to the frame of Word on the web, but not a copy command that follows a click. */
export function copyWithCommand() {
	const {clipboard} = navigator;
	if (!clipboard) return;
	const write = clipboard.writeText.bind(clipboard);
	clipboard.writeText = async text => {
		if (!runCopyCommand(text)) await write(text);
	};
}

function runCopyCommand(text: string) {
	let copied = false;
	const fill = (event: ClipboardEvent) => {
		event.clipboardData?.setData('text/plain', text);
		event.preventDefault();
		event.stopImmediatePropagation();
		copied = true;
	};
	document.addEventListener('copy', fill, {capture: true});
	try {
		return document.execCommand('copy') && copied;
	} finally {
		document.removeEventListener('copy', fill, {capture: true});
	}
}
