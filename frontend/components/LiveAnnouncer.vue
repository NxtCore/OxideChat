<script setup lang="ts">
const {politeMessage, assertiveMessage} = useLiveAnnouncer();
</script>

<template>
	<div class="sr-only" aria-live="polite" aria-atomic="true" role="status">
		{{ politeMessage }}
	</div>
	<div class="sr-only" aria-live="assertive" aria-atomic="true" role="alert">
		{{ assertiveMessage }}
	</div>
</template>
