<script lang="ts">
	import type { ProgressionAdvice, SessionExercise } from '$lib/types';
	import { getRepRange, type OneRmEstimate } from '$lib/workout';
	import SetRow from './SetRow.svelte';

	export let exercise: SessionExercise;
	export let failedSet: {entry: {setNumber: number}; remove: boolean; message: string} | null = null;
	export let exerciseIdx: number;
	export let showAll: boolean;
	export let nextProgression: ProgressionAdvice | null = null;
	export let onAdjustWeight: (exerciseIdx: number, setIdx: number, delta: number) => void;
	export let onAdjustAmount: (exerciseIdx: number, setIdx: number, delta: number) => void;
	export let onSetWeight: (exerciseIdx: number, setIdx: number, value: number | null) => void;
	export let onSetAmount: (exerciseIdx: number, setIdx: number, value: number | null) => void;
	export let onLogSet: (exerciseIdx: number, setIdx: number) => void;
	export let onUndoSet: (exerciseIdx: number, setIdx: number) => void;
	export let oneRmEstimate: OneRmEstimate | null = null;


	const roundDownToIncrement = (value: number, increment = 0.5) => {
		const factor = Math.floor(value / increment);
		return Number((factor * increment).toFixed(1));
	};

	const formatDelta = (delta: number) => {
		const value = Number(delta.toFixed(1));
		return value > 0 ? `+${value}` : `${value}`;
	};

	$: nextDelta =
		nextProgression && nextProgression.suggestedWeight !== nextProgression.previousWeight
			? Number((nextProgression.suggestedWeight - nextProgression.previousWeight).toFixed(1))
			: 0;
	$: nextLabel = buildNextLabel(nextProgression, nextDelta);
	$: nextStatusClass = buildNextStatusClass(nextProgression, nextDelta);
	$: range = getRepRange(exercise);
	$: visibleSets = exercise.sets.filter((set) => showAll || set.setNumber <= (exercise.plannedSets ?? 0)
		|| set.completed || failedSet?.entry.setNumber === set.setNumber);
	$: hasCompletedAllSets = visibleSets.length > 0 && visibleSets.every((set) => set.completed);

	function computeHoldDelta(progress: ProgressionAdvice | null) {
		if (!progress) return 0;
		const base = progress.previousWeight;

		if (progress.recentHigh || progress.consecutiveHigh === 1) {
			const target = roundDownToIncrement(base * 1.025);
			return Number((target - base).toFixed(1));
		}

		if (progress.recentLow || progress.consecutiveLow === 1) {
			const target = roundDownToIncrement(base * 0.95);
			return Number((target - base).toFixed(1));
		}

		return 0;
	}

	function buildNextLabel(progress: ProgressionAdvice | null, delta: number) {
		if (!progress) return '';
		if (delta > 0) return `⬆️ +${delta} kg`;
		if (delta < 0) return `⬇️ ${delta} kg`;

		const holdDelta = computeHoldDelta(progress);

		if (progress.recentLow || progress.consecutiveLow === 1) {
			return `⬇️ ${formatDelta(holdDelta)} kg`;
		}

		if (progress.recentHigh || progress.consecutiveHigh === 1) {
			return `⬆️ ${formatDelta(holdDelta)} kg`;
		}

		return '⏸️';
	}

	function buildNextStatusClass(progress: ProgressionAdvice | null, delta: number) {
		if (!progress) return '';
		if (delta !== 0) return '';

		if (progress.recentLow || progress.consecutiveLow === 1) {
			return 'hold-low';
		}

		if (progress.recentHigh || progress.consecutiveHigh === 1) {
			return 'hold-high';
		}

		return '';
	}

	const formatOneRm = (value: number) => Number(value.toFixed(1));
</script>

<section class="card">
	<header class="card-header">
		<div class="title-wrap">
			<div class="title-row">
				<div class="card-title">{exercise.name}</div>
				{#if oneRmEstimate}
					<div
						class="one-rm-inline"
						title={`Median of last ${oneRmEstimate.sessionCount} sessions: ${oneRmEstimate.medianWeight} kg x ${oneRmEstimate.medianReps} reps`}
					>
						{formatOneRm(oneRmEstimate.estimate)} ± {formatOneRm(oneRmEstimate.ciHalf)} kg (1RM)
					</div>
				{/if}
			</div>
			<div class="card-subtitle">
				{#if exercise.plannedSets}
					{exercise.plannedSets} × {exercise.unit === 'm' ? '20–30 m' : `${range.lower}–${range.upper} reps${exercise.unit ? ' ' + exercise.unit : ''}`}{exercise.planNote ? ' · ' + exercise.planNote : ''}
					<span aria-hidden="true"> · </span>
				{/if}
				{visibleSets.filter((set) => set.completed).length}/{visibleSets.length} sets logged
			</div>
		</div>
		<div class="pill-group">
			{#if nextProgression && hasCompletedAllSets}
				<div class={`next-pill ${nextProgression.action} ${nextStatusClass}`}>
					{nextLabel}
				</div>
			{/if}
		</div>
	</header>

	<div class="card-body">
		{#each visibleSets as set (set.setNumber)}
			{@const setIdx = exercise.sets.indexOf(set)}
			<SetRow
				{set}
				{setIdx}
				failure={failedSet?.entry.setNumber === set.setNumber ? failedSet : null}
				{exerciseIdx}
				equipment={exercise.equipment}
				unit={exercise.unit}
				{onAdjustWeight}
				{onAdjustAmount}
				{onSetWeight}
				{onSetAmount}
				{onLogSet}
				{onUndoSet}
			/>
		{/each}
	</div>
</section>

<style>
	.card {
		background: var(--surface);
		border-radius: 12px;
		margin-bottom: 15px;
		box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
		overflow: hidden;
		border: 1px solid var(--border);
	}

	.card-header {
		padding: 14px 16px;
		border-bottom: 1px solid var(--border);
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
	}

	.title-wrap {
		display: grid;
		gap: 4px;
		flex: 1;
	}

	.title-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}

	.card-title {
		font-size: 18px;
		font-weight: 600;
		margin-bottom: 4px;
		color: var(--text);
	}

	.pill-group {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.card-subtitle {
		font-size: 13px;
		color: var(--muted);
	}

	.card-body {
		padding: 8px 12px 4px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.next-pill {
		font-size: 12px;
		font-weight: 800;
		padding: 8px 10px;
		border-radius: 999px;
		border: 1px solid var(--border);
		background: var(--info-bg);
		color: var(--info-text);
		white-space: nowrap;
	}

	.one-rm-inline {
		font-size: 12px;
		font-weight: 700;
		padding: 7px 10px;
		border-radius: 999px;
		border: 1px solid var(--border);
		background: var(--inset);
		color: var(--text);
		white-space: nowrap;
		width: fit-content;
	}

	.next-pill.increase {
		background: var(--success-bg);
		border-color: var(--success-border);
		color: var(--success-text);
	}

	.next-pill.decrease {
		background: var(--danger-bg);
		border-color: var(--danger-border);
		color: var(--danger-text);
	}

	.next-pill.hold-low {
		background: var(--danger-bg);
		border-color: var(--danger-border);
		color: var(--danger-text);
	}

	.next-pill.hold-high {
		background: var(--success-bg);
		border-color: var(--success-border);
		color: var(--success-text);
	}
</style>
