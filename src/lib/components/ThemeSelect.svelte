<script lang="ts">
	import { onMount } from 'svelte';

	let preference = 'system';

	onMount(() => {
		preference = document.documentElement.style.colorScheme || 'system';
	});

	function changeTheme(event: Event) {
		preference = (event.currentTarget as HTMLSelectElement).value;
		document.documentElement.style.colorScheme = preference === 'system' ? '' : preference;

		try {
			if (preference === 'system') localStorage.removeItem('gym-logger/theme');
			else localStorage.setItem('gym-logger/theme', preference);
		} catch {
			// The selection still applies when browser storage is unavailable.
		}
	}
</script>

<label>
	Appearance
	<select value={preference} on:change={changeTheme}>
		<option value="system">System</option>
		<option value="light">Light</option>
		<option value="dark">Dark</option>
	</select>
</label>

<style>
	label {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--muted);
		font-size: 13px;
		font-weight: 600;
	}

	select {
		min-height: 36px;
		padding: 4px 8px;
		border: 1px solid var(--control-border);
		border-radius: 8px;
		background-color: var(--inset);
		color: var(--text);
		font: inherit;
	}
</style>
