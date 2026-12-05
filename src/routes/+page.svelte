<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import ExerciseCard from '$lib/components/ExerciseCard.svelte';
	import HistoryList from '$lib/components/HistoryList.svelte';
	import ThemeToggle from '$lib/components/ThemeToggle.svelte';
	import RestTimer from '$lib/components/RestTimer.svelte';
	import { appendHistory, deleteHistoryEntry, fetchHistory } from '$lib/api/history';
	import {
		createSession,
		getExerciseOneRmEstimate,
		getNextSessionProgression,
		REST_SECONDS,
		todayString,
		workoutTemplate
	} from '$lib/workout';
	import type { HistoryEntry, ProgressionAdvice, SessionExercise } from '$lib/types';
	import type { OneRmEstimate } from '$lib/workout';

	let history: HistoryEntry[] = [];
	let currentSession: SessionExercise[] = [];
	let resolvedTemplate: SessionExercise[] = workoutTemplate;
	let restTimeRemaining = REST_SECONDS;
	let restTimerEnd: number | null = null;
	let lastRestTimerTarget: number | null = null;
	let restTimerStatus: 'idle' | 'active' | 'warning' | 'done' = 'idle';
	let restTimerInterval: ReturnType<typeof setInterval> | null = null;
	let restHideTimeout: ReturnType<typeof setTimeout> | null = null;
	let pollInterval: ReturnType<typeof setInterval> | null = null;
	let ready = false;
	let loadError = '';
	let totalHolds = 0;
	let completedHolds = 0;
	let todayProgress = 0;
	let streakCount = 0;
	let weeklyTargetMet = false;
	let hasToday = false;
	let monthlyAccordance = 0;
	let monthlyPlannedWorkouts = 0;
	let monthlyWorkouts = 0;
	let todaySickEntry: HistoryEntry | undefined;
	let nextProgressions: (ProgressionAdvice | null)[] = [];
	let oneRmEstimates: (OneRmEstimate | null)[] = [];
	let coreSession: SessionExercise[] = [];
	let optionalSession: SessionExercise[] = [];

	function computeNextProgressions() {
		return currentSession.map((exercise) => {
			const template = resolvedTemplate.find((t) => t.name === exercise.name);
			if (!template) return null;
			return getNextSessionProgression(template, history);
		});
	}

	function computeOneRmEstimates() {
		return currentSession.map((exercise) => getExerciseOneRmEstimate(exercise.name, history));
	}

	function getExerciseIdxByName(name: string) {
		return currentSession.findIndex((item) => item.name === name);
	}

	onMount(async () => {
		try {
			const initial = await fetchHistory();
			history = initial.history;
			resolvedTemplate = initial.template?.length ? initial.template : workoutTemplate;
		} catch (error) {
			console.error(error);
			loadError = 'Could not load history. Changes will not be saved.';
		} finally {
			currentSession = createSession(history, resolvedTemplate);
			oneRmEstimates = computeOneRmEstimates();
			restoreRestTimer();
			syncRestTimerFromHistory();
			ready = true;
			pollInterval = setInterval(syncHistory, 15000);
			if (typeof document !== 'undefined') {
				document.addEventListener('visibilitychange', updateRestTimerFromClock);
			}
			if (typeof window !== 'undefined') {
				window.addEventListener('focus', updateRestTimerFromClock);
				window.addEventListener('pageshow', updateRestTimerFromClock);
			}
		}
	});

	onDestroy(() => {
		if (restTimerInterval) clearInterval(restTimerInterval);
		if (restHideTimeout) clearTimeout(restHideTimeout);
		if (pollInterval) clearInterval(pollInterval);
		if (typeof document !== 'undefined') {
			document.removeEventListener('visibilitychange', updateRestTimerFromClock);
		}
		if (typeof window !== 'undefined') {
			window.removeEventListener('focus', updateRestTimerFromClock);
			window.removeEventListener('pageshow', updateRestTimerFromClock);
		}
	});

	async function syncHistory() {
		try {
			const latest = await fetchHistory();
			history = latest.history;
			resolvedTemplate = latest.template?.length ? latest.template : resolvedTemplate;
			currentSession = mergeInProgressSession(createSession(history, resolvedTemplate));
			oneRmEstimates = computeOneRmEstimates();
			syncRestTimerFromHistory();
		} catch (error) {
			console.error('Failed to refresh history', error);
			loadError = 'Could not refresh history from server.';
		}
	}

	function adjustWeight(exerciseIdx: number, setIdx: number, delta: number) {
		const set = currentSession[exerciseIdx].sets[setIdx];
		if (set.completed) return;

		const next = Math.max(0, (set.weight || 0) + delta);
		set.weight = Number(next.toFixed(1));
		currentSession = [...currentSession];
	}

	function setWeightFromInput(exerciseIdx: number, setIdx: number, value: number | null) {
		const set = currentSession[exerciseIdx].sets[setIdx];
		if (set.completed) return;

		set.weight = value === null ? NaN : value;
		currentSession = [...currentSession];
	}

	function adjustReps(exerciseIdx: number, setIdx: number, delta: number) {
		const set = currentSession[exerciseIdx].sets[setIdx];
		if (set.completed) return;

		set.reps = Math.max(0, (set.reps || 0) + delta);
		currentSession = [...currentSession];
	}

	function setRepsFromInput(exerciseIdx: number, setIdx: number, value: number | null) {
		const set = currentSession[exerciseIdx].sets[setIdx];
		if (set.completed) return;

		set.reps = value === null ? NaN : value;
		currentSession = [...currentSession];
	}

	async function logSet(exerciseIdx: number, setIdx: number) {
		const exercise = currentSession[exerciseIdx];
		const set = exercise.sets[setIdx];

		if (!Number.isFinite(set.weight) || !Number.isFinite(set.reps)) {
			alert('Please enter valid weight and reps');
			return;
		}

		const today = todayString();

		set.completed = true;
		set.timestamp = new Date().toISOString();

		const entry: HistoryEntry = {
			exercise: exercise.name,
			setNumber: set.setNumber,
			weight: set.weight,
			reps: set.reps,
			timestamp: set.timestamp
		};

		history = [entry, ...history];
		oneRmEstimates = computeOneRmEstimates();

		const nextSet = exercise.sets[setIdx + 1];
		if (nextSet && !nextSet.completed) {
			nextSet.weight = set.weight;
			nextSet.reps = set.reps;
		}

		currentSession = [...currentSession];
		if (!loadError) {
			try {
				await appendHistory([entry]);
				await syncHistory();
			} catch (error) {
				console.error(error);
				loadError = 'Could not save history. Changes will not be saved.';
			}
		}
		startRestTimer();
	}

	async function undoSet(exerciseIdx: number, setIdx: number) {
		const exercise = currentSession[exerciseIdx];
		const set = exercise.sets[setIdx];
		if (!set.completed || !set.timestamp) return;

		const entry = {
			exercise: exercise.name,
			setNumber: set.setNumber,
			timestamp: set.timestamp
		};

		try {
			await deleteHistoryEntry(entry);
		} catch (error) {
			console.error(error);
			loadError = 'Could not delete entry. History remains unchanged.';
			return;
		}

		const index = history.findIndex(
			(h) =>
				h.exercise === entry.exercise &&
				h.setNumber === entry.setNumber &&
				h.timestamp === entry.timestamp
		);

		if (index !== -1) {
			history.splice(index, 1);
			history = [...history];
		}
		oneRmEstimates = computeOneRmEstimates();

		set.completed = false;
		set.timestamp = null;
		currentSession = [...currentSession];

		if (!loadError) {
			await syncHistory();
		}
	}

	const REST_TIMER_STORAGE_KEY = 'gym-logger/rest-timer-end';

	function clearRestTimerStorage() {
		if (typeof localStorage === 'undefined') return;
		localStorage.removeItem(REST_TIMER_STORAGE_KEY);
	}

	function updateRestTimerFromClock() {
		if (!restTimerEnd) return;

		const remainingMs = restTimerEnd - Date.now();
		restTimeRemaining = Math.max(0, Math.round(remainingMs / 1000));

		if (remainingMs <= 0) {
			restTimeRemaining = 0;
			restTimerStatus = 'done';
			restTimerEnd = null;

			if (restTimerInterval) {
				clearInterval(restTimerInterval);
				restTimerInterval = null;
			}
			clearRestTimerStorage();

			if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
				navigator.vibrate([200, 100, 200]);
			}

			if (restHideTimeout) clearTimeout(restHideTimeout);
			restHideTimeout = setTimeout(() => {
				restTimerStatus = 'idle';
			}, 3000);

			return;
		}

		restTimerStatus = restTimeRemaining <= 10 ? 'warning' : 'active';
	}

	function setRestTimerEnd(endTime: number) {
		if (restTimerInterval) clearInterval(restTimerInterval);
		if (restHideTimeout) clearTimeout(restHideTimeout);

		lastRestTimerTarget = endTime;
		restTimerEnd = endTime;

		if (typeof localStorage !== 'undefined') {
			localStorage.setItem(REST_TIMER_STORAGE_KEY, String(endTime));
		}

		updateRestTimerFromClock();

		if (restTimerStatus !== 'done') {
			restTimerInterval = setInterval(updateRestTimerFromClock, 1000);
		}
	}

	function restoreRestTimer() {
		if (typeof localStorage === 'undefined') return;
		const stored = localStorage.getItem(REST_TIMER_STORAGE_KEY);
		if (!stored) return;

		const parsed = Number(stored);
		if (!Number.isFinite(parsed)) {
			clearRestTimerStorage();
			return;
		}

		setRestTimerEnd(parsed);
	}

	function startRestTimer() {
		const endTime = Date.now() + REST_SECONDS * 1000;
		setRestTimerEnd(endTime);
	}

	function latestRestEndFromHistory(): number | null {
		const today = todayString();
		let latestTimestamp: number | null = null;

		for (const entry of history) {
			if ((entry.type ?? 'workout') !== 'workout') continue;

			const parsed = new Date(entry.timestamp);
			const ts = parsed.getTime();
			if (!Number.isFinite(ts) || parsed.toDateString() !== today) continue;

			if (latestTimestamp === null || ts > latestTimestamp) {
				latestTimestamp = ts;
			}
		}

		return latestTimestamp === null ? null : latestTimestamp + REST_SECONDS * 1000;
	}

	function syncRestTimerFromHistory() {
		const endTime = latestRestEndFromHistory();
		if (!endTime) return;

		if (lastRestTimerTarget && lastRestTimerTarget >= endTime) return;

		setRestTimerEnd(endTime);
	}

	function mergeInProgressSession(newSession: SessionExercise[]): SessionExercise[] {
		return newSession.map((exercise) => {
			const current = currentSession.find((e) => e.name === exercise.name);
			if (!current) return exercise;

			const sets = exercise.sets.map((set) => {
				const currentSet = current.sets.find((s) => s.setNumber === set.setNumber);
				if (!currentSet) return set;

				if (!set.completed && !currentSet.completed) {
					const weight = Number.isFinite(currentSet.weight) ? currentSet.weight : set.weight;
					const reps = Number.isFinite(currentSet.reps) ? currentSet.reps : set.reps;
					return { ...set, weight, reps };
				}

				return set;
			});

			return { ...exercise, sets };
		});
	}

	$: {
		// fallback reactive update to catch any other state changes
		currentSession;
		history;
		nextProgressions = computeNextProgressions();
		oneRmEstimates = computeOneRmEstimates();
		coreSession = currentSession.filter((exercise) => !exercise.optional);
		optionalSession = currentSession.filter((exercise) => exercise.optional);
	}

	$: todaysHistory = history.filter(
		(entry) => new Date(entry.timestamp).toDateString() === todayString()
	);

	$: todaySickEntry = history.find(
		(entry) =>
			(entry.type ?? 'workout') === 'sick' &&
			new Date(entry.timestamp).toDateString() === todayString()
	);

	$: todayVacationEntry = history.find(
		(entry) =>
			(entry.type ?? 'workout') === 'vacation' &&
			new Date(entry.timestamp).toDateString() === todayString()
	);

	async function logSickDay() {
		if (todaySickEntry) return;
		const entry: HistoryEntry = {
			type: 'sick',
			exercise: SICK_EXERCISE,
			setNumber: 0,
			weight: 0,
			reps: 0,
			timestamp: new Date().toISOString()
		};

		history = [entry, ...history];

		if (!loadError) {
			try {
				await appendHistory([entry]);
				await syncHistory();
			} catch (error) {
				console.error(error);
				loadError = 'Could not save sick day. Changes will not be saved.';
			}
		}
	}

	async function undoSickDay() {
		if (!todaySickEntry) return;

		try {
			await deleteHistoryEntry({
				exercise: todaySickEntry.exercise,
				setNumber: todaySickEntry.setNumber,
				timestamp: todaySickEntry.timestamp
			});
		} catch (error) {
			console.error(error);
			loadError = 'Could not delete sick day. History remains unchanged.';
			return;
		}

		history = history.filter(
			(h) =>
				!(
					h.exercise === todaySickEntry?.exercise &&
					h.setNumber === todaySickEntry?.setNumber &&
					h.timestamp === todaySickEntry?.timestamp
				)
		);

		if (!loadError) {
			await syncHistory();
		}
	}

	async function logVacationDay() {
		if (todayVacationEntry) return;
		const entry: HistoryEntry = {
			type: 'vacation',
			exercise: VACATION_EXERCISE,
			setNumber: 0,
			weight: 0,
			reps: 0,
			timestamp: new Date().toISOString()
		};

		history = [entry, ...history];

		if (!loadError) {
			try {
				await appendHistory([entry]);
				await syncHistory();
			} catch (error) {
				console.error(error);
				loadError = 'Could not save vacation day. Changes will not be saved.';
			}
		}
	}

	async function undoVacationDay() {
		if (!todayVacationEntry) return;

		try {
			await deleteHistoryEntry({
				exercise: todayVacationEntry.exercise,
				setNumber: todayVacationEntry.setNumber,
				timestamp: todayVacationEntry.timestamp
			});
		} catch (error) {
			console.error(error);
			loadError = 'Could not delete vacation day. History remains unchanged.';
			return;
		}

		history = history.filter(
			(h) =>
				!(
					h.exercise === todayVacationEntry?.exercise &&
					h.setNumber === todayVacationEntry?.setNumber &&
					h.timestamp === todayVacationEntry?.timestamp
				)
		);

		if (!loadError) {
			await syncHistory();
		}
	}

	const WEEKLY_STREAK_TARGET = 2;
	const WEEKLY_PLANNED_WORKOUTS = 3;
	const SICK_EXERCISE = 'Sick Day';
	const VACATION_EXERCISE = 'Vacation Day';

	const dateKey = (timestamp: string) => new Date(timestamp).toDateString();
	const startOfWeek = (date: Date) => {
		const copy = new Date(date);
		const day = copy.getDay();
		const diffToMonday = (day + 6) % 7;
		copy.setHours(0, 0, 0, 0);
		copy.setDate(copy.getDate() - diffToMonday);
		return copy;
	};

	const weekKey = (date: Date) => startOfWeek(date).toDateString();

	$: {
		const allSets = currentSession.flatMap((exercise) => exercise.sets);
		completedHolds = allSets.filter((set) => set.completed).length;
		totalHolds = allSets.length;
		todayProgress = totalHolds === 0 ? 0 : Math.round((completedHolds / totalHolds) * 100);
	}

	$: {
		const loggedDays = history.reduce((set, entry) => {
			set.add(dateKey(entry.timestamp));
			return set;
		}, new Set<string>());

		hasToday = loggedDays.has(todayString());

		const workoutDays = history
			.filter((entry) => (entry.type ?? 'workout') === 'workout')
			.reduce((set, entry) => {
				set.add(dateKey(entry.timestamp));
				return set;
			}, new Set<string>());

		const weekCounts = Array.from(workoutDays).reduce((map, day) => {
			const key = weekKey(new Date(day));
			map.set(key, (map.get(key) || 0) + 1);
			return map;
		}, new Map<string, number>());

		const today = new Date();
		const thisWeekKey = weekKey(today);
		const thisWeekCount = weekCounts.get(thisWeekKey) || 0;
		weeklyTargetMet = thisWeekCount >= WEEKLY_STREAK_TARGET;

		const orderedWorkoutDates = Array.from(workoutDays)
			.map((value) => new Date(value))
			.sort((a, b) => b.getTime() - a.getTime());

		let count = 0;
		for (const workoutDay of orderedWorkoutDates) {
			const week = weekKey(workoutDay);
			const weekTotal = weekCounts.get(week) || 0;
			if (week !== thisWeekKey && weekTotal < WEEKLY_STREAK_TARGET) break;
			count += 1;
		}
		streakCount = count;

		const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
		const monthDates = Array.from(loggedDays).filter((key) => {
			const date = new Date(key);
			return date.getMonth() === monthStart.getMonth() && date.getFullYear() === monthStart.getFullYear();
		});

		monthlyWorkouts = monthDates.length;

		const weeks: string[] = [];
		let weekCursor = new Date(startOfWeek(monthStart));
		while (weekCursor <= today) {
			weeks.push(weekKey(weekCursor));
			weekCursor.setDate(weekCursor.getDate() + 7);
		}
		const uniqueWeeks = Array.from(new Set(weeks));
		monthlyPlannedWorkouts = uniqueWeeks.length * WEEKLY_PLANNED_WORKOUTS;
		monthlyAccordance =
			monthlyPlannedWorkouts === 0
				? 0
				: Math.round((monthlyWorkouts / monthlyPlannedWorkouts) * 100);
	}

	$: restTimerLabel =
		restTimerStatus === 'done'
			? 'Ready!'
			: `${Math.floor(restTimeRemaining / 60)}:${String(restTimeRemaining % 60).padStart(2, '0')}`;
</script>

<svelte:head>
	<title>Gym Logger</title>
</svelte:head>

<div class="page">
	<nav class="navbar">
		<h1>💪 Gym Logger</h1>
		<div class="nav-badges">
			<div class={`pill streak ${weeklyTargetMet ? 'on' : 'off'}`}>
				<span class="pill-icon">{weeklyTargetMet ? '🔥' : '🕯️'}</span>
				<span class="pill-text">{streakCount} day{streakCount === 1 ? '' : 's'} streak</span>
			</div>
			<div class="pill neutral">
				<span class="pill-icon">📅</span>
				<span class="pill-text">{monthlyAccordance}% month</span>
			</div>
		</div>
		<ThemeToggle />
	</nav>

	{#if !ready}
		<div class="content">
			<p class="loading">Loading your session...</p>
		</div>
	{:else}
		<div class="content">
			{#if loadError}
				<div class="alert">{loadError}</div>
			{/if}
			<div class="summary-cards">
				<div class="summary-card">
					<div class="card-label">Today</div>
					<div class="card-value">{todayProgress}%</div>
					<div class="card-sub">
						{completedHolds} / {totalHolds} holds
					</div>
				</div>
				<div class="summary-card">
					<div class="card-label">Streak</div>
					<div class="card-value">
						{streakCount} day{streakCount === 1 ? '' : 's'}
					</div>
					<div class="card-sub">
						{weeklyTargetMet ? 'Weekly rule met (2+ workouts logged)' : 'Log 2 workouts to protect streak'}
					</div>
				</div>
				<div class="summary-card">
					<div class="card-label">Monthly Accordance</div>
					<div class="card-value">{monthlyAccordance}%</div>
					<div class="card-sub">
						{monthlyWorkouts} / {monthlyPlannedWorkouts} planned workouts
					</div>
				</div>
			</div>
			{#if coreSession.length}
				<div class="section-title">Core</div>
				{#each coreSession as exercise}
					{@const index = getExerciseIdxByName(exercise.name)}
					<ExerciseCard
						{exercise}
						exerciseIdx={index}
						nextProgression={nextProgressions[index]}
						oneRmEstimate={oneRmEstimates[index]}
						onAdjustWeight={adjustWeight}
						onAdjustReps={adjustReps}
						onSetWeight={setWeightFromInput}
						onSetReps={setRepsFromInput}
						onLogSet={logSet}
						onUndoSet={undoSet}
					/>
				{/each}
			{/if}

			{#if optionalSession.length}
				<div class="section-title">Optional</div>
				{#each optionalSession as exercise}
					{@const index = getExerciseIdxByName(exercise.name)}
					<ExerciseCard
						{exercise}
						exerciseIdx={index}
						nextProgression={nextProgressions[index]}
						oneRmEstimate={oneRmEstimates[index]}
						onAdjustWeight={adjustWeight}
						onAdjustReps={adjustReps}
						onSetWeight={setWeightFromInput}
						onSetReps={setRepsFromInput}
						onLogSet={logSet}
						onUndoSet={undoSet}
					/>
				{/each}
			{/if}

			<HistoryList entries={todaysHistory} />
			<div class="status-row">
				<button class={`status-button sick ${todaySickEntry ? 'active' : ''}`} on:click={todaySickEntry ? undoSickDay : logSickDay}>
					{#if todaySickEntry}
						🤒 Sick leave active
					{:else}
						🚑 Mark today as sick leave
					{/if}
				</button>
				<button class={`status-button vacation ${todayVacationEntry ? 'active' : ''}`} on:click={todayVacationEntry ? undoVacationDay : logVacationDay}>
					{#if todayVacationEntry}
						🏖️ Vacation active
					{:else}
						🏖️ Mark today as vacation
					{/if}
				</button>
			</div>
		</div>
	{/if}

	<RestTimer status={restTimerStatus} label={restTimerLabel} />
</div>

<style>
	:global(*) {
		margin: 0;
		padding: 0;
		box-sizing: border-box;
	}

	:global(body) {
		font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
		background: linear-gradient(180deg, var(--page-top) 0%, var(--page-middle) 40%, var(--page-bottom) 100%);
		padding-bottom: 120px;
		color: var(--text);
	}

	.page {
		min-height: 100vh;
	}

	.navbar {
		background: var(--surface);
		color: var(--text);
		padding: 14px 20px;
		display: grid;
		grid-template-columns: 1fr auto auto;
		gap: 16px;
		align-items: center;
		position: sticky;
		top: 0;
		z-index: 100;
		box-shadow: 0 2px 12px rgba(15, 23, 42, 0.08);
		border-bottom: 1px solid var(--border);
	}

	.navbar h1 {
		font-size: 19px;
		font-weight: 700;
	}

	.nav-badges {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.section-title {
		margin: 18px 0 10px;
		font-size: 15px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
	}

	.pill {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		border-radius: 999px;
		font-size: 13px;
		font-weight: 600;
		background: var(--neutral-bg);
		color: var(--text);
		box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06);
		border: 1px solid var(--border);
	}

	.pill.streak.on {
		background: var(--warning-bg);
		color: var(--warning-text);
		border-color: var(--warning-border);
	}

	.pill.streak.off {
		background: var(--neutral-bg);
		color: var(--muted);
		border-color: var(--control-border);
	}

	.pill.neutral {
		background: var(--month-bg);
		color: var(--month-text);
		border-color: var(--month-border);
	}

	.pill-icon {
		font-size: 16px;
		line-height: 1;
	}

	.pill-text {
		line-height: 1.1;
	}

	.content {
		padding: 16px 12px;
		max-width: 720px;
		margin: 0 auto;
	}

	.loading {
		color: var(--muted);
		text-align: center;
	}

	.alert {
		background: var(--warning-bg);
		color: var(--warning-text);
		border: 1px solid var(--warning-border);
		border-radius: 8px;
		padding: 10px 12px;
		margin-bottom: 12px;
		font-size: 14px;
	}

	.status-row {
		display: flex;
		justify-content: flex-end;
		gap: 10px;
		margin: 6px 0 10px;
		flex-wrap: wrap;
	}

	.status-button {
		border: 1px solid var(--control-border);
		background: var(--surface);
		border-radius: 10px;
		padding: 10px 12px;
		font-weight: 700;
		color: var(--text);
		cursor: pointer;
		box-shadow: 0 6px 18px rgba(15, 23, 42, 0.06);
		transition: transform 0.05s ease, box-shadow 0.1s ease;
		width: 100%;
		text-align: center;
	}

	.status-button:hover {
		transform: translateY(-1px);
		box-shadow: 0 10px 24px rgba(15, 23, 42, 0.08);
	}

	.status-button.sick.active {
		background: var(--danger-bg);
		border-color: var(--danger-border);
		color: var(--danger-text);
	}

	.status-button.vacation.active {
		background: var(--info-bg);
		border-color: var(--info-border);
		color: var(--info-text);
	}

	.summary-cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
		gap: 12px;
		margin: 14px 0 18px;
	}

	.summary-card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 14px;
		padding: 14px 16px;
		box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
	}

	.card-label {
		color: var(--muted);
		font-size: 13px;
		font-weight: 600;
		margin-bottom: 6px;
	}

	.card-value {
		font-size: 28px;
		font-weight: 800;
		color: var(--text);
	}

	.card-sub {
		color: var(--muted);
		font-size: 13px;
		margin-top: 4px;
	}

	@media (max-width: 540px) {
		.navbar h1 {
			font-size: 17px;
		}

		.navbar {
			grid-template-columns: 1fr auto;
			gap: 8px;
		}

		.nav-badges {
			grid-column: 1 / -1;
			grid-row: 2;
			justify-content: flex-start;
			flex-wrap: wrap;
		}

		.content {
			padding: 14px 10px;
		}
	}
</style>
