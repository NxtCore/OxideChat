import {mount, signal, Text, View} from 'nsh';
import {native, usePage} from '../lib/browser';
import {createStores} from '../lib/pinia';
import {HtmlForm} from '../ui/html';
import {ShadButton, ShadInput, ShadPopover, ShadPopoverContent, ShadPopoverTrigger} from '../ui';

if (native) usePage(await (await import('../lib/page')).openPage());
createStores();

const name = signal('');
const search = signal('');
const busy = signal(false);
const submits = signal(0);

mount(() => (
	<View>
		<HtmlForm onSubmit={() => submits.set(submits() + 1)}>
			<ShadInput testID='name' required modelValue={name()} onUpdateModelValue={name.set} />
			<ShadPopover>
				<ShadPopoverTrigger asChild>
					<ShadButton type='button' testID='open'>
						<Text>Open</Text>
					</ShadButton>
				</ShadPopoverTrigger>
				<ShadPopoverContent>
					<ShadInput testID='search' modelValue={search()} onUpdateModelValue={search.set} />
				</ShadPopoverContent>
			</ShadPopover>
			<ShadButton type='submit' testID='save' disabled={busy()}>
				<Text>Save</Text>
			</ShadButton>
		</HtmlForm>
		<ShadButton testID='toggle-busy' onClick={() => busy.set(!busy())}>
			<Text>Toggle</Text>
		</ShadButton>
		<Text>{'submits ' + submits()}</Text>
	</View>
));
