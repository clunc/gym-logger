<script lang="ts">
	import type { SetEntry, EquipmentType, SessionExercise } from '$lib/types';
	import {
		WEIGHT_INCREMENT_KG,
		buildPlateBreakdown,
		getPlateColor,
		getPlateDiameter
	} from '$lib/plates';

	export let set: SetEntry;
	export let exerciseIdx: number;
	export let failure: {remove: boolean; message: string} | null = null;
	export let setIdx: number;
	export let unit: SessionExercise['unit'] = undefined;
	export let equipment: EquipmentType | undefined = undefined;
	export let onAdjustWeight: (exerciseIdx: number, setIdx: number, delta: number) => void;
	export let onAdjustAmount: (exerciseIdx: number, setIdx: number, delta: number) => void;
	export let onSetWeight: (exerciseIdx: number, setIdx: number, value: number | null) => void;
	export let onSetAmount: (exerciseIdx: number, setIdx: number, value: number | null) => void;
	export let onLogSet: (exerciseIdx: number, setIdx: number) => void;
	export let onUndoSet: (exerciseIdx: number, setIdx: number) => void;

	$: weightId = `weight-${exerciseIdx}-${setIdx}`;
	$: amountId = `reps-${exerciseIdx}-${setIdx}`;

	type PlateSvgItem = {
		size: number;
		x: number;
		diameter: number;
		fill: string;
		text: string;
	};

	const toNumberOrNull = (value: string) => {
		if (value.trim() === '') return null;
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : null;
	};

	function handleWeightInput(event: Event) {
		const target = event.currentTarget as HTMLInputElement;
		onSetWeight(exerciseIdx, setIdx, toNumberOrNull(target.value));
	}

	function handleAmountInput(event: Event) {
		const target = event.currentTarget as HTMLInputElement;
		onSetAmount(exerciseIdx, setIdx, toNumberOrNull(target.value));
	}

	function buildPlateLayout(plates: number[]) {
		let x = 0;
		const gap = 12;
		const items: PlateSvgItem[] = plates.map((size) => {
			const diameter = getPlateDiameter(size);
			const colors = getPlateColor(size);
			const item = {
				size,
				x,
				diameter,
				fill: colors.fill,
				text: colors.text
			};
			x += diameter + gap;
			return item;
		});
		return { items, totalWidth: Math.max(x - gap, 0) };
	}

	$: amount = set.distanceMeters ?? set.reps;
	$: plateBreakdown = buildPlateBreakdown(set.weight, equipment);
</script>

<div class="set-row">
	<div class="set-header">
		<div class="set-number">Set {set.setNumber}</div>
	</div>

	<div class="set-inputs">
		<div class="set-input-group">
			<label class="set-input-label" for={weightId}>{equipment === 'dumbbell' ? 'Kg per hand' : equipment === 'weighted' ? 'Added kg' : 'Weight (kg)'}</label>
			<div class="input-with-buttons">
				<button class="adjust-btn" on:click={() => onAdjustWeight(exerciseIdx, setIdx, -WEIGHT_INCREMENT_KG)} disabled={set.completed} type="button">
					−
				</button>
				<input
					type="number"
					step={WEIGHT_INCREMENT_KG}
					class="set-input"
					class:completed={set.completed}
					value={Number.isFinite(set.weight) ? set.weight : ''}
					min="0"
					readonly={set.completed}
					inputmode="decimal"
					id={weightId}
					on:input={handleWeightInput}
				/>
				<button class="adjust-btn" on:click={() => onAdjustWeight(exerciseIdx, setIdx, WEIGHT_INCREMENT_KG)} disabled={set.completed} type="button">
					+
				</button>
			</div>
		</div>

		<div class="set-input-group">
			<label class="set-input-label" for={amountId}>{unit === 'm' ? 'Distance (m)' : unit ? `Reps ${unit}` : 'Reps'}</label>
			<div class="input-with-buttons">
				<button class="adjust-btn" on:click={() => onAdjustAmount(exerciseIdx, setIdx, -1)} disabled={set.completed} type="button">
					−
				</button>
				<input
					type="number"
					class="set-input"
					class:completed={set.completed}
					value={Number.isFinite(amount) ? amount : ''}
					min={unit === 'm' ? 1 : 0}
					readonly={set.completed}
					inputmode="numeric"
					id={amountId}
					on:input={handleAmountInput}
				/>
				<button class="adjust-btn" on:click={() => onAdjustAmount(exerciseIdx, setIdx, 1)} disabled={set.completed} type="button">
					+
				</button>
			</div>
		</div>

		<div class="set-actions">
			{#if set.completed}
				<button class="log-btn undo-btn" aria-label="Undo set" on:click={() => onUndoSet(exerciseIdx, setIdx)} type="button"></button>
			{:else}
				<button class="log-btn" aria-label="Log set" on:click={() => onLogSet(exerciseIdx, setIdx)} type="button"></button>
			{/if}
		</div>
	</div>

	{#if failure}
		<div class="save-error" role="alert">
			{failure.message}
			{#if failure.remove === set.completed}
				<button type="button" on:click={() => failure?.remove ? onUndoSet(exerciseIdx, setIdx) : onLogSet(exerciseIdx, setIdx)}>
					{failure.remove ? 'Retry removal' : 'Retry save'}
				</button>
			{/if}
		</div>
	{/if}
	{#if plateBreakdown.isValid}
		<div class="plate-row">
			<span class="plate-label">{plateBreakdown.message}</span>
			{#if plateBreakdown.plates.length === 0}
				<span class="plate-bar">Bar only</span>
			{:else}
				{@const layout = buildPlateLayout(plateBreakdown.plates)}
				<div class="plate-visual">
				<svg class="plate-stack" viewBox={`0 0 ${layout.totalWidth} 72`} role="img" aria-label="Plates per side">
					{#each layout.items as item (`${item.x}-${item.size}`)}
						<circle
							cx={item.x + item.diameter / 2}
							cy="36"
							r={item.diameter / 2}
							fill={item.fill}
							stroke="var(--control-border)"
							stroke-width="1"
						/>
						<text
							x={item.x + item.diameter / 2}
							y="40"
							text-anchor="middle"
							font-size="11"
							font-weight="800"
							fill={item.text}
							stroke="rgba(0, 0, 0, 0.45)"
							stroke-width="1.2"
							paint-order="stroke"
							>
								{item.size}
							</text>
						{/each}
					</svg>
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.save-error { color: var(--danger-text); margin: 8px 0; }
	.save-error button { background: var(--surface); color: var(--text); border: 1px solid var(--control-border); border-radius: 6px; min-height: 44px; padding: 0 12px; }

	.set-row {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 12px 6px;
		border-bottom: 1px solid var(--border);
	}

	.set-row:last-child {
		border-bottom: none;
	}

	.set-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
	}

	.set-number {
		font-weight: 700;
		color: var(--text);
		font-size: 14px;
		letter-spacing: 0.02em;
	}

	.set-actions {
		display: flex;
		justify-content: center;
		align-items: center;
		align-self: stretch;
		min-width: 52px;
	}

	.set-inputs {
		display: grid;
		grid-template-columns: minmax(88px, 1fr) minmax(88px, 1fr) 60px;
		gap: 8px;
		width: 100%;
		align-items: center;
	}

	.plate-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		padding: 2px 2px 4px;
	}

	.plate-label {
		font-size: 11px;
		font-weight: 700;
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		margin-right: 4px;
	}

	.plate-bar {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 3px 8px;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 700;
		color: var(--text);
		border: 1px solid var(--border);
		background: var(--neutral-bg);
	}

	.plate-stack {
		height: 72px;
		width: auto;
		max-width: 100%;
		overflow: visible;
	}

	.plate-visual {
		display: flex;
		justify-content: center;
		align-items: center;
		padding: 10px 12px;
		border-radius: 14px;
		border: 1px solid var(--border);
		background: var(--inset);
		width: 100%;
		overflow-x: auto;
	}

	.set-input-group {
		display: flex;
		flex-direction: column;
		position: relative;
		gap: 6px;
		min-width: 0;
	}

	.set-input-label {
		font-size: 12px;
		color: var(--muted);
		font-weight: 600;
	}

	.input-with-buttons {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.adjust-btn {
		background: var(--action);
		color: var(--on-action);
		border: none;
		width: 44px;
		height: 44px;
		border-radius: 10px;
		font-size: 18px;
		font-weight: 700;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		padding: 0;
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.12);
		transition: transform 0.08s ease, box-shadow 0.12s ease;
	}

	.adjust-btn:active {
		background: var(--action-pressed);
		transform: translateY(1px);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
	}

	.adjust-btn:disabled {
		background: var(--disabled);
		color: var(--muted);
		cursor: not-allowed;
		box-shadow: none;
	}

	.set-input {
		flex: 1;
		padding: 12px 10px;
		border: 1px solid var(--control-border);
		border-radius: 12px;
		font-size: 18px;
		text-align: center;
		min-width: 90px;
		width: 100%;
		min-height: 48px;
		background: var(--inset);
		color: var(--text);
		box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.04);
		appearance: textfield;
		box-sizing: border-box;
	}

	.set-input::-webkit-outer-spin-button,
	.set-input::-webkit-inner-spin-button {
		appearance: none;
		margin: 0;
	}

	.set-input:focus-visible {
		border-color: var(--focus);
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}

	.set-input.completed {
		background: var(--success-bg);
		border-color: var(--success-border);
	}

	.log-btn {
		background: var(--action);
		color: var(--on-action);
		border: none;
		padding: 0;
		width: 44px;
		height: 44px;
		border-radius: 10px;
		font-size: 18px;
		font-weight: 700;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.12);
		transition: transform 0.08s ease, box-shadow 0.12s ease;
		position: relative;
	}

	.log-btn:active {
		background: var(--action-pressed);
		transform: translateY(1px);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
	}

	.log-btn.undo-btn {
		background: var(--undo);
		box-shadow: 0 2px 4px rgba(0, 0, 0, 0.12);
	}

	.log-btn.undo-btn:active {
		background: var(--undo-pressed);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
	}

	.log-btn:disabled {
		background: var(--disabled);
		color: var(--muted);
		cursor: not-allowed;
		box-shadow: none;
	}

	.log-btn::after {
		content: '✓';
		font-size: 18px;
	}

	.log-btn.undo-btn::after {
		content: '✕';
	}

	@media (max-width: 540px) {
		.set-inputs {
			grid-template-columns: minmax(90px, 1fr) minmax(90px, 1fr) 56px;
			column-gap: 6px;
			row-gap: 8px;
		}


		.set-actions {
			align-self: center;
		}

		.adjust-btn,
		.log-btn {
			width: 44px;
			height: 44px;
			border-radius: 10px;
			font-size: 18px;
		}

		.set-input {
			font-size: 17px;
			min-height: 46px;
			min-width: 80px;
		}
	}

	@media (max-width: 420px) {
		.set-inputs {
			grid-template-columns: minmax(132px, 1fr) minmax(132px, 1fr) 40px;
			column-gap: 4px;
		}


		.input-with-buttons {
			gap: 4px;
		}

		.adjust-btn,
		.log-btn {
			width: 32px;
			height: 44px;
			border-radius: 9px;
			font-size: 16px;
		}

		.set-input {
			min-width: 60px;
			min-height: 44px;
			font-size: 16px;
			padding: 10px 8px;
		}
	}
</style>
