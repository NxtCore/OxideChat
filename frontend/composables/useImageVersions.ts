import {useIntervalFn} from '@vueuse/core';
import type {Ref} from 'vue';
import type {ImageRun, ImageVersion} from '~/types/images';

const POLL_MS = 2000;

/** The versions of the image a page shows, by the result ID in its address; polls while one is made. A finished change opens by itself unless `stay` says that the user would lose something. */
export function useImageVersions(imageId: Ref<string>, allowed: boolean, stay: () => boolean) {
	const images = useImageStore();
	const router = useRouter();

	const versions = ref<ImageVersion[]>([]);
	const failed = ref(false);
	const followed = ref<string | null>(null);

	const index = computed(() => versions.value.findIndex(version => version.result?.id === imageId.value));
	const current = computed(() => versions.value[index.value]?.result ?? null);

	/** The change the user waits for on the version they started it from; `preview` is what a chat model has drawn so far. */
	const waiting = computed(() => versions.value.find(version => version.run.id === followed.value && version.run.status === 'running')?.run);

	async function load() {
		if (!allowed) return;
		failed.value = false;
		try {
			[versions.value] = await Promise.all([imageVersions(imageId.value), images.ensureModels()]);
			failed.value = !current.value;
		} catch {
			failed.value = true;
		}
	}

	/** Adds a change that was just started; its result opens by itself while the user stays here and edits nothing. */
	function follow(run: ImageRun) {
		versions.value.push({run, result: null});
		followed.value = run.id;
	}

	function open(version: ImageVersion) {
		if (!versions.value.includes(version)) versions.value.push(version);
		router.replace(`/images/${version.result!.id}`);
	}

	async function refresh() {
		const pending = versions.value.filter(version => version.run.status === 'running').map(version => version.run.id);
		versions.value = await imageVersions(imageId.value);
		const ended = versions.value.filter(version => pending.includes(version.run.id) && version.run.status !== 'running');
		if (ended.length) images.spent();
		const finished = ended.find(version => version.result && version.run.id === followed.value);
		if (finished && !stay()) open(finished);
	}

	watch(
		imageId,
		id => {
			followed.value = null;
			if (!versions.value.some(version => version.result?.id === id)) load();
		},
		{immediate: true}
	);

	useIntervalFn(() => versions.value.some(version => version.run.status === 'running') && refresh().catch(() => {}), POLL_MS);

	return {versions, failed, index, current, waiting, load, follow, open};
}
