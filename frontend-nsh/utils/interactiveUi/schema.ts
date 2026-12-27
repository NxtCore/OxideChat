import {UI_COMPONENTS} from './components';
import type {UiComponentDef} from '../../../frontend/utils/interactiveUi/define';
import {isSafeStateKey} from '../../../frontend/utils/interactiveUi/sandbox';

export * from '../../../frontend/utils/interactiveUi/values';
export type {MarkdownContext, UiComponentDef, UiGroup} from '../../../frontend/utils/interactiveUi/define';
export {UI_COMPONENTS};

export type InteractiveComponentName = string;

const BY_NAME = new Map<string, UiComponentDef>(UI_COMPONENTS.map(def => [def.name, def]));
const ALLOWED_PROPS = new Map<string, ReadonlySet<string>>(UI_COMPONENTS.map(def => [def.name, new Set(def.props)]));

export const INTERACTIVE_COMPONENT_NAMES: ReadonlySet<string> = new Set(BY_NAME.keys());
export const VOID_COMPONENTS: ReadonlySet<string> = new Set(UI_COMPONENTS.filter(def => def.selfClosing).map(def => def.name));

export function uiComponent(name: string): UiComponentDef | undefined {
	return BY_NAME.get(name);
}

export function isKnownComponent(name: string): name is InteractiveComponentName {
	return BY_NAME.has(name);
}

export function isAllowedProp(component: InteractiveComponentName, propName: string): boolean {
	if (component === 'State') {
		return isSafeStateKey(propName);
	}
	return ALLOWED_PROPS.get(component)?.has(propName) ?? false;
}
