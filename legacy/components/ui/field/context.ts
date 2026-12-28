import type {ComputedRef, InjectionKey, Ref} from 'vue';
import {inject} from 'vue';

export interface FormFieldContext {
	id: ComputedRef<string>;
	labelId: ComputedRef<string>;
	descriptionId: ComputedRef<string>;
	errorId: ComputedRef<string>;
	invalid: ComputedRef<boolean>;
	hasDescription: Ref<boolean>;
	hasError: Ref<boolean>;
	describedBy: ComputedRef<string | undefined>;
}

export const FORM_FIELD_KEY: InjectionKey<FormFieldContext> = Symbol('FormField');

export function useFormField(): FormFieldContext | null {
	return inject(FORM_FIELD_KEY, null);
}
