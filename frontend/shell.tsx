import './node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2';
import {mount, Scroll, signal, Text, View} from 'nsh';
import * as base from 'nsh/base';
import {isPlainHttp, serverAddress} from './lib/server-address';
import {connect, connection, reload, reopenRequired, ShellError, verifyActive} from './lib/shell';
import {AppLicenses} from './lib/app-licenses';
import {licenses} from './lib/licenses';
import {ReopenApp} from './lib/reopen-app';
import {shellText} from './lib/shell-text';
import {barsPadding, screenHeight} from './lib/screen';
import {Loader2} from './lib/icons';
import {HtmlButton, HtmlForm, HtmlInput} from './ui/html';

const BUTTON =
	'flex h-9 w-full flex-row items-center gap-2 rounded-md px-4 text-sm font-medium shadow-xs outline-none transition-all focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

if (!Object.keys(base).length) throw new Error('nsh/base is missing');

const saved = connection();
const address = signal(saved?.server ?? '');
const busy = signal(false);
const failure = signal(saved?.sha256 ? shellText('refused') : '');
const showLicenses = signal(false);

if (saved?.sha256 && verifyActive() === 'restored') {
	failure.set('');
	try {
		await reload();
	} catch (error) {
		if (!(error instanceof ShellError)) console.error(error);
		failure.set(shellText('failed'));
	}
}

async function open(server: string) {
	if (busy()) return;
	address.set(server);
	failure.set('');
	busy.set(true);
	try {
		await connect(server);
	} catch (error) {
		if (!(error instanceof ShellError)) console.error(error);
		failure.set(shellText(error instanceof ShellError ? error.reason : 'failed'));
	} finally {
		busy.set(false);
	}
}

const ConnectScreen = () => (
	<View class='size-full bg-muted' style={barsPadding()}>
		<Scroll keyboardShouldPersistTaps='handled' class='min-h-0 w-full flex-1' contentClass='min-h-full text-base text-foreground tracking-normal'>
			<View style={{minHeight: screenHeight()}} class='flex flex-col items-center justify-center p-6'>
				<View class='w-full max-w-md flex flex-col gap-6 rounded-xl border border-border bg-card py-6 text-card-foreground shadow-sm'>
					<View class='flex flex-col gap-1.5 px-6'>
						<Text class='text-center text-xl leading-none font-semibold'>{shellText('title')}</Text>
						<Text class='text-center text-sm text-muted-foreground'>{shellText('description')}</Text>
					</View>
					<HtmlForm class='flex flex-col gap-6 px-6' onSubmit={() => open(address())}>
						<View class='flex flex-col gap-2'>
							<Text class='text-sm leading-none font-medium' accessibilityElementsHidden>
								{shellText('address')}
							</Text>
							<HtmlInput
								class='flex h-9 w-full min-w-0 shrink rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/30 md:text-sm'
								type='url'
								accessibilityLabel={shellText('address')}
								testID='shell-address'
								value={address()}
								onInput={(event: any) => {
									address.set(event.target.value);
									failure.set('');
								}}
								placeholder='chat.example.com'
							/>
							<If when={isPlainHttp(serverAddress(address()))}>
								<Text class='text-xs text-muted-foreground' testID='shell-plain-http'>
									{shellText('plain_http')}
								</Text>
							</If>
						</View>
						<If when={failure()}>
							<Text
								class='rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive'
								role='alert'
								accessibilityLiveRegion='assertive'
								testID='shell-error'
							>
								{failure()}
							</Text>
						</If>
						<HtmlButton
							class={`${BUTTON} justify-center bg-primary text-primary-foreground hover:bg-primary/90`}
							type='submit'
							testID='shell-connect'
							disabled={busy() || !address().trim()}
						>
							<If when={busy()}>
								<Loader2 class='h-4 w-4 animate-spin' accessibilityElementsHidden />
							</If>
							<Text>{shellText(busy() ? 'connecting' : 'connect')}</Text>
						</HtmlButton>
						<If when={saved?.servers.length}>
							<View class='flex flex-col gap-2'>
								<Text class='text-sm leading-none font-medium'>{shellText('recent')}</Text>
								<Each of={saved?.servers ?? []}>
									{server => (
										<HtmlButton
											class={`${BUTTON} border border-border bg-background hover:bg-accent dark:bg-input/30`}
											type='button'
											testID='shell-server'
											disabled={busy()}
											onClick={() => open(server())}
										>
											<Text class='truncate'>{server()}</Text>
										</HtmlButton>
									)}
								</Each>
							</View>
						</If>
					</HtmlForm>
				</View>
				<If when={licenses.length}>
					<HtmlButton class={`${BUTTON} mt-4 w-auto justify-center shadow-none hover:bg-accent`} type='button' testID='shell-licenses' onClick={() => showLicenses.set(true)}>
						<Text class='text-muted-foreground'>{shellText('licenses')}</Text>
					</HtmlButton>
				</If>
			</View>
		</Scroll>
	</View>
);

mount(() => (
	<If
		when={reopenRequired()}
		else={
			<If when={showLicenses()} else={<ConnectScreen />}>
				<AppLicenses licenses={licenses} onClose={() => showLicenses.set(false)} />
			</If>
		}
	>
		<ReopenApp />
	</If>
));
