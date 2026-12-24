import type {ModelList} from '~/types/chat';

export type ImageOutput = 'image' | 'svg';

export type ImageAction = 'generate' | 'change' | 'area' | 'vectorize' | 'layers' | 'transparent' | 'upscale' | 'animate';

/** What an image model can do; controls it does not list stay hidden. */
export interface ImageSupport {
	outputs: ImageOutput[];
	actions: ImageAction[];
	aspect_ratios: string[];
	resolutions: string[];
	max_references: number;
	/** Average cost in USD of one result of this model here, `null` before its first run. */
	usual_costs: Partial<Record<ImageAction, number>>;
}

export type ImageModel = ModelList & {image: ImageSupport};

export interface ImageLayer {
	id: string;
	url: string;
	name: string | null;
}

export interface ImageResult {
	id: string;
	url: string;
	kind: ImageOutput;
	width: number;
	height: number;
	/** Full-size pictures from back to front, for a result that was split into layers. */
	layers: ImageLayer[];
	version_count: number;
}

export interface ImageRun {
	id: string;
	action: ImageAction | 'edit';
	prompt: string;
	output: ImageOutput;
	model: Pick<ModelList, 'id' | 'model_id' | 'display_name'> & {provider: string};
	aspect_ratio: string | null;
	resolution: string | null;
	count: number;
	status: 'running' | 'done' | 'failed';
	error: string | null;
	cost: number | null;
	created_at: string;
	/** The unfinished SVG while a model is still drawing it. */
	draft: string | null;
	results: ImageResult[];
}

/** One step of an image's history; `result` is missing while it is made or when it failed. */
export interface ImageVersion {
	run: ImageRun;
	result: ImageResult | null;
}

export interface ImageArea {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface ImageRunRequest {
	action: ImageAction;
	model_id: string;
	prompt: string;
	output: ImageOutput;
	aspect_ratio?: string;
	resolution?: string;
	count?: number;
	reference_ids?: string[];
	source_id?: string;
	/** The part to change, as fractions of the picture's width and height. */
	area?: ImageArea;
}
