<script lang="ts">
	import type { HistoryEntry } from '$lib/types';
	import { formatTimestamp } from '$lib/workout';

	export let dayLabel: string;
	export let entries: HistoryEntry[] = [];
</script>

{#if entries.length > 0}
	<section class="history-section">
		<div class="history-title">Sets · {dayLabel}</div>
		{#each entries as entry}
			<article class="history-card">
				<div class="history-header">
					{#if (entry.type ?? 'workout') === 'sick'}
						<span class="history-exercise sick">🤒 Sick Day</span>
					{:else if (entry.type ?? 'workout') === 'vacation'}
						<span class="history-exercise vacation">🏖️ Vacation</span>
					{:else}
						<span class="history-exercise">{entry.exercise} - Set {entry.setNumber}</span>
					{/if}
					<span class="history-date">{entry.recordedAt ? 'Credited ' : ''}{formatTimestamp(entry.timestamp)}</span>
				</div>
				{#if entry.recordedAt}
					<div class="history-set">Entered {new Date(entry.recordedAt).toLocaleString()}</div>
				{/if}
				{#if (entry.type ?? 'workout') === 'sick' || (entry.type ?? 'workout') === 'vacation'}
					<div class="history-set sick-note">Counts toward plan</div>
				{:else}
					<div class="history-set">{entry.distanceMeters !== undefined ? `${entry.weight} kg per hand · ${entry.distanceMeters} m` : `${entry.weight} kg × ${entry.reps} reps`}</div>
				{/if}
			</article>
		{/each}
	</section>
{/if}

<style>
	.history-section {
		margin-top: 30px;
	}

	.history-title {
		font-size: 18px;
		font-weight: 600;
		margin-bottom: 15px;
		color: var(--text);
	}

	.history-card {
		background: var(--surface);
		border-radius: 12px;
		margin-bottom: 10px;
		padding: 15px 16px;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
	}

	.history-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		margin-bottom: 10px;
	}

	.history-exercise {
		font-weight: 600;
		color: var(--text);
	}

	.history-exercise.sick {
		color: var(--danger-text);
	}

	.history-exercise.vacation {
		color: var(--info-text);
	}

	.history-date {
		font-size: 13px;
		color: var(--muted);
	}

	.history-set {
		font-size: 14px;
		color: var(--muted);
		padding: 4px 0;
	}

	.history-set.sick-note {
		color: var(--danger-text);
		font-weight: 600;
	}

	@media (max-width: 540px) {
		.history-header {
			flex-direction: column;
			align-items: flex-start;
		}

		.history-date {
			font-size: 12px;
		}
	}
</style>
