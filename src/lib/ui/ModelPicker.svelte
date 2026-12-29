<script lang="ts">
	import { ANTHROPIC_MODELS } from '#lib/core/models/anthropic.ts';
	import { session } from './session.svelte.ts';
</script>

<details>
	<summary>Real model (optional)</summary>
	<p>
		Real-model mode has not been verified against the live API by the author. It is tested against
		a simulated provider only.
	</p>
	<label for="model">Model</label>
	<select id="model" bind:value={session.choice}>
		<option value="rules">Built-in rule-based policy (no key)</option>
		{#each ANTHROPIC_MODELS as id (id)}
			<option value={id}>{id}</option>
		{/each}
	</select>
	<label for="api-key">Anthropic API key</label>
	<input
		id="api-key"
		type="password"
		autocomplete="off"
		autocapitalize="off"
		spellcheck="false"
		aria-describedby="api-key-note"
		bind:value={session.apiKey}
	/>
	<p id="api-key-note">
		Your key stays in this page's memory. It is sent to api.anthropic.com and nowhere else, it is
		never saved, and it is gone when you reload or close the page. Requests are billed to your key.
	</p>
</details>

<style>
	label {
		display: block;
	}

	input {
		width: min(100%, 30rem);
	}
</style>
