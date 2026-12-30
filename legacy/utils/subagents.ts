import type {SubagentStatus} from '~/types/chat';

/** Elapsed time between two moments as `42s` or `3m 05s`. */
export function formatElapsed(startMs: number, endMs: number): string {
	const seconds = Math.max(0, Math.round((endMs - startMs) / 1000));
	if (seconds < 60) return `${seconds}s`;
	return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

/** Text colour class for a subagent status. */
export function subagentStatusClass(status: SubagentStatus | null): string {
	switch (status) {
		case 'running':
			return 'text-primary';
		case 'done':
			return 'text-green-500';
		case 'failed':
			return 'text-destructive';
		default:
			return 'text-muted-foreground';
	}
}
