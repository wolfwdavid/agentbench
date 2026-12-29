<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<a href="#main">Skip to main content</a>

<main id="main" tabindex="-1">
	{@render children()}
</main>

<style>
	:global(:root) {
		color-scheme: light dark;
		font-family: system-ui, sans-serif;
	}

	:global(button, input) {
		font: inherit;
		min-height: 24px;
	}

	:global(:focus-visible) {
		outline: 3px solid currentColor;
		outline-offset: 2px;
	}
</style>
