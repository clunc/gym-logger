<script lang="ts">
	import { onMount } from 'svelte';

	let dark: boolean | undefined;
	$: label = dark ? 'Switch to light mode' : 'Switch to dark mode';

	onMount(() => {
		const system = window.matchMedia('(prefers-color-scheme: dark)');

		function syncTheme() {
			const override = document.documentElement.style.colorScheme;
			dark = override ? override === 'dark' : system.matches;
		}

		syncTheme();
		system.addEventListener('change', syncTheme);
		return () => system.removeEventListener('change', syncTheme);
	});

	function toggleTheme() {
		dark = !dark;
		const theme = dark ? 'dark' : 'light';
		document.documentElement.style.colorScheme = theme;
		try {
			localStorage.setItem('gym-logger/theme', theme);
		} catch {
			// The theme still applies for this visit.
		}
	}
</script>

<button type="button" aria-label={label} title={label} disabled={dark === undefined} on:click={toggleTheme}>
	<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
		stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		{#if dark}
			<circle cx="12" cy="12" r="4" />
			<path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
		{:else}
			<path d="M20.5 14.2A8.8 8.8 0 0 1 9.8 3.5a8.8 8.8 0 1 0 10.7 10.7Z" />
		{/if}
	</svg>
</button>

<style>
	button {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--inset);
		color: var(--text);
		cursor: pointer;
	}

	button:hover {
		background: var(--neutral-bg);
	}

	button:disabled {
		visibility: hidden;
	}
</style>
