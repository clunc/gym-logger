<script lang="ts">
	import type { PageData } from './$types';
	import { onDestroy, onMount } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import DayNavigation from '$lib/components/DayNavigation.svelte';
	import { dayTemplate, planProgress } from '$lib/trainingPlan';
	import { entryDay, entryTimes, localDay, shiftDay, validDay } from '$lib/workoutDay';
	import ExerciseCard from '$lib/components/ExerciseCard.svelte';
	import HistoryList from '$lib/components/HistoryList.svelte';
	import RestTimer from '$lib/components/RestTimer.svelte';
	import { appendHistory, deleteHistoryEntry, fetchHistory, HistoryConflict } from '$lib/api/history';
	import {
		createSession,
		getExerciseOneRmEstimate,
		getNextSessionProgression,
		REST_SECONDS,
		restSeconds,
		workoutTemplate
	} from '$lib/workout';
	import type { HistoryEntry, ProgressionAdvice, SessionExercise } from '$lib/types';
	import type { OneRmEstimate } from '$lib/workout';

	export let data: PageData;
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
	let today = localDay();
	let selectedDay = today;
	let saving = false;
	let historyLoaded = false;
	let fetchGeneration = 0;
	let failed: { entry: HistoryEntry; remove: boolean; message: string } | null = null;
	$: dayLabel = selectedDay === today ? 'Today' : new Date(selectedDay + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	$: historyThroughDay = history.filter((entry) => entryDay(entry) <= selectedDay);
	let totalSets = 0;
	let completedSets = 0;
	let dayProgress = 0;
	let streakCount = 0;
	let weeklyTargetMet = false;
	let monthlyAccordance = 0;
	let monthlyPlannedWorkouts = 0;
	let monthlyWorkouts = 0;
	let nextProgressions: (ProgressionAdvice | null)[] = [];
	let oneRmEstimates: (OneRmEstimate | null)[] = [];
	$: view = data.view;
	$: weekday = new Date(selectedDay + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long' });
	$: groups = [
		{ label: weekday + ' plan', exercises: currentSession.filter((exercise) => exercise.plannedSets && !exercise.planOptional) },
		{ label: 'Optional exercises', exercises: currentSession.filter((exercise) => exercise.planOptional) },
		{ label: currentSession.some(exercise => exercise.plannedSets) ? 'Other exercises' : 'All exercises', exercises: view === 'all' ? currentSession.filter((exercise) => !exercise.plannedSets) : [] }
	];

	function computeNextProgressions() {
		return currentSession.map((exercise) => {
			const template = resolvedTemplate.find((t) => t.name === exercise.name);
			if (!template || template.unit === 'm') return null;
			return getNextSessionProgression(template, historyThroughDay, selectedDay, data.trainingWeek);
		});
	}

	function computeOneRmEstimates() {
		return currentSession.map((exercise) => getExerciseOneRmEstimate(exercise.name, historyThroughDay));
	}

	function getExerciseIdxByName(name: string) {
		return currentSession.findIndex((item) => item.name === name);
	}

	function rebuildSession(keepDrafts: boolean) {
		const session = createSession(history, dayTemplate(resolvedTemplate, data.trainingWeek, selectedDay), selectedDay, data.trainingWeek);
		currentSession = keepDrafts ? mergeInProgressSession(session) : session;
	}

	function selectDay(day: string) {
		if (saving || day > localDay() || day === selectedDay) return;
		const url = new URL(window.location.href);
		if (day === today) url.searchParams.delete('day');
		else url.searchParams.set('day', day);
		void goto(url, { replaceState: true, noScroll: true, keepFocus: true });
	}

	function selectView(event: Event) {
		const url = new URL(window.location.href);
		url.searchParams.set('view', (event.currentTarget as HTMLSelectElement).value);
		void goto(url, { noScroll: true, keepFocus: true });
	}

	afterNavigate(({ to }) => {
		const requested = to?.url.searchParams.get('day');
		const day = requested && validDay(requested) && requested <= today ? requested : today;
		if (selectedDay === day) return;
		selectedDay = day;
		failed = null;
		if (historyLoaded) rebuildSession(false);
	});

	function swipeDays(node: HTMLElement) {
		let start: Touch | undefined;
		function begin(event: TouchEvent) {
			const target = event.target as Element;
			start = event.touches.length === 1 && !target.closest('input, select, button, summary, a')
				? event.touches[0] : undefined;
		}
		function end(event: TouchEvent) {
			const touch = event.changedTouches[0];
			if (!start || !touch) return;
			const dx = touch.clientX - start.clientX;
			const dy = touch.clientY - start.clientY;
			start = undefined;
			if (ready && !event.touches.length && Math.abs(dx) >= 60 && Math.abs(dx) > 2 * Math.abs(dy)) {
				selectDay(shiftDay(selectedDay, dx > 0 ? -1 : 1));
			}
		}
		function cancel() { start = undefined; }
		node.addEventListener('touchstart', begin, { passive: true });
		node.addEventListener('touchend', end, { passive: true });
		node.addEventListener('touchcancel', cancel);
		return { destroy() {
			node.removeEventListener('touchstart', begin);
			node.removeEventListener('touchend', end);
			node.removeEventListener('touchcancel', cancel);
		} };
	}

	onMount(() => {
		today = localDay();
		restoreRestTimer();
		void syncHistory();
		pollInterval = setInterval(syncHistory, 15000);
		document.addEventListener('visibilitychange', updateRestTimerFromClock);
		window.addEventListener('focus', updateRestTimerFromClock);
		window.addEventListener('pageshow', updateRestTimerFromClock);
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
		if (saving) return;
		const nextDay = localDay();
		if (today !== nextDay) {
			const followToday = selectedDay === today && !failed;
			today = nextDay;
			if (followToday) selectDay(today);
		}
		const generation = ++fetchGeneration;
		try {
			const latest = await fetchHistory();
			if (generation !== fetchGeneration) return;
			history = latest.history;
			resolvedTemplate = latest.template?.length ? latest.template : resolvedTemplate;
			rebuildSession(historyLoaded);
			historyLoaded = true;
			loadError = '';
			if (failed) {
				const {entry, remove} = failed;
				const found = history.find((item) => sameEntry(item, entry));
				if (remove ? !found : found?.weight === entry.weight && found?.reps === entry.reps && found?.distanceMeters === entry.distanceMeters) failed = null;
			}
			syncRestTimerFromHistory();
		} catch {
			if (generation === fetchGeneration) loadError = 'Could not refresh workout history.';
		} finally {
			if (generation === fetchGeneration) ready = true;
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

	function adjustAmount(exerciseIdx: number, setIdx: number, delta: number) {
		const set = currentSession[exerciseIdx].sets[setIdx];
		if (set.completed) return;

		const amount = (set.distanceMeters ?? set.reps) || 0;
		setAmountFromInput(exerciseIdx, setIdx, Math.max(set.distanceMeters === undefined ? 0 : 1, amount + delta));
	}

	function setAmountFromInput(exerciseIdx: number, setIdx: number, value: number | null) {
		const set = currentSession[exerciseIdx].sets[setIdx];
		if (set.completed) return;

		if (set.distanceMeters !== undefined) set.distanceMeters = value ?? NaN;
		else set.reps = value ?? NaN;
		currentSession = [...currentSession];
	}

	function sameEntry(a: HistoryEntry, b: HistoryEntry) {
		return a.exercise === b.exercise && a.setNumber === b.setNumber && a.timestamp === b.timestamp;
	}

	async function changeEntry(entry: HistoryEntry, remove: boolean) {
		if (saving || !historyLoaded) return;
		saving = true;
		++fetchGeneration;
		try {
			if (remove) await deleteHistoryEntry(entry);
			else await appendHistory([entry]);
			history = history.filter((item) => !sameEntry(item, entry));
			if (!remove) history = [entry, ...history];
			failed = null;
			rebuildSession(true);
			if (!remove && (entry.type ?? 'workout') === 'workout') {
				const exercise = currentSession.find((item) => item.name === entry.exercise);
				const next = exercise?.sets.find((set) => set.setNumber === entry.setNumber + 1);
				if (entryDay(entry) === selectedDay && next && !next.completed) {
					next.weight = entry.weight;
					next.reps = entry.reps;
					if (entry.distanceMeters !== undefined) next.distanceMeters = entry.distanceMeters;
					currentSession = [...currentSession];
				}
				if (!entry.recordedAt && entryDay(entry) === localDay()) {
					setRestTimerEnd(Date.now() + restSecondsFor(entry.exercise) * 1000);
				}
			}
		} catch (error) {
			if (entryDay(entry) === selectedDay) {
				const conflict = error instanceof HistoryConflict;
				failed = { entry, remove, message: conflict ? 'This set was already saved. Check the refreshed history.' :
					remove ? 'Could not confirm removal.' : 'Could not confirm the save.' };
			}
		} finally {
			saving = false;
		}
		await syncHistory();
	}

	function newEntry(exercise: string, setNumber: number, weight: number, reps: number, type: HistoryEntry['type'] = 'workout'): HistoryEntry {
		const previous = failed?.entry;
		if (previous && !failed?.remove && previous.exercise === exercise && previous.setNumber === setNumber &&
			entryDay(previous) === selectedDay) return { ...previous, weight, reps };
		return { exercise, setNumber, weight, reps, type, ...entryTimes(selectedDay) };
	}

	function logSet(exerciseIdx: number, setIdx: number) {
		const exercise = currentSession[exerciseIdx];
		const set = exercise.sets[setIdx];
		if (set.completed) return;
		if (!Number.isFinite(set.weight) || set.weight < 0 || !Number.isInteger(set.reps) || set.reps < 0) {
			alert('Enter a nonnegative weight and a whole number of reps.');
			return;
		}
		const entry = newEntry(exercise.name, set.setNumber, set.weight, set.reps);
		if (exercise.unit === 'm') {
			if (!Number.isSafeInteger(set.distanceMeters) || (set.distanceMeters ?? 0) <= 0) {
				alert('Enter the walking distance in whole metres.');
				return;
			}
			entry.distanceMeters = set.distanceMeters;
		}
		return changeEntry(entry, false);
	}

	function undoSet(exerciseIdx: number, setIdx: number) {
		const exercise = currentSession[exerciseIdx];
		const set = exercise.sets[setIdx];
		const entry = history.find((item) => item.exercise === exercise.name && item.setNumber === set.setNumber && item.timestamp === set.timestamp);
		if (entry) return changeEntry(entry, true);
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

	function restSecondsFor(exercise: string) {
		const template = resolvedTemplate.find((item) => item.name === exercise);
		return restSeconds(template?.canonical ?? template?.name ?? exercise);
	}

	function latestRestEndFromHistory(): number | null {
		const day = localDay();
		let latestTimestamp: number | null = null;
		let latestExercise = '';

		for (const entry of history) {
			if ((entry.type ?? 'workout') !== 'workout') continue;

			const parsed = new Date(entry.timestamp);
			const ts = parsed.getTime();
			if (!Number.isFinite(ts) || entry.recordedAt || entryDay(entry) !== day) continue;

			if (latestTimestamp === null || ts > latestTimestamp) {
				latestTimestamp = ts;
				latestExercise = entry.exercise;
			}
		}

		return latestTimestamp === null ? null : latestTimestamp + restSecondsFor(latestExercise) * 1000;
	}

	function syncRestTimerFromHistory() {
		const endTime = latestRestEndFromHistory();
		if (!endTime || endTime <= Date.now()) return;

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
					return { ...set, weight, reps, distanceMeters: currentSet.distanceMeters ?? set.distanceMeters };
				}

				return set;
			});

			return { ...exercise, sets };
		});
	}

	$: {
		currentSession;
		historyThroughDay;
		selectedDay;
		nextProgressions = computeNextProgressions();
		oneRmEstimates = computeOneRmEstimates();
	}

	$: dayHistory = history.filter((entry) => entryDay(entry) === selectedDay);
	$: sickEntry = dayHistory.find((entry) => entry.type === 'sick');
	$: vacationEntry = dayHistory.find((entry) => entry.type === 'vacation');

	function toggleDayStatus(type: 'sick' | 'vacation', entry?: HistoryEntry) {
		if (entry) return changeEntry(entry, true);
		const name = type === 'sick' ? SICK_EXERCISE : VACATION_EXERCISE;
		return changeEntry(newEntry(name, 0, 0, 0, type), false);
	}

	const WEEKLY_STREAK_TARGET = 2;
	const WEEKLY_PLANNED_WORKOUTS = 3;
	const SICK_EXERCISE = 'Sick Day';
	const VACATION_EXERCISE = 'Vacation Day';

	const dateKey = (entry: HistoryEntry) => new Date(entryDay(entry) + 'T12:00:00').toDateString();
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
		const progress = data.trainingWeek ? planProgress(currentSession) : {
			total: currentSession.reduce((sum, e) => sum + e.sets.length, 0),
			completed: currentSession.reduce((sum, e) => sum + e.sets.filter(s => s.completed).length, 0)
		};
		completedSets = progress.completed;
		totalSets = progress.total;
		dayProgress = totalSets === 0 ? 0 : Math.round((completedSets / totalSets) * 100);
	}

	$: {
		const loggedDays = historyThroughDay.reduce((set, entry) => {
			set.add(dateKey(entry));
			return set;
		}, new Set<string>());


		const workoutDays = historyThroughDay
			.filter((entry) => (entry.type ?? 'workout') === 'workout')
			.reduce((set, entry) => {
				set.add(dateKey(entry));
				return set;
			}, new Set<string>());

		const weekCounts = Array.from(workoutDays).reduce((map, day) => {
			const key = weekKey(new Date(day));
			map.set(key, (map.get(key) || 0) + 1);
			return map;
		}, new Map<string, number>());

		const today = new Date(selectedDay + 'T12:00:00');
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

<div class="page" use:swipeDays>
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
		<platform-theme-switch></platform-theme-switch>
	</nav>

	{#if !ready}
		<div class="content">
			<p class="loading">Loading your session...</p>
		</div>
	{:else}
		<div class="content">
			<DayNavigation day={selectedDay} {today} busy={saving} onSelect={selectDay} />
			{#if loadError}
				<div class="alert" role="alert">{loadError} <button type="button" on:click={syncHistory}>Retry loading</button></div>
			{/if}
			<div class="summary-cards">
				<div class="summary-card">
					<div class="card-label">{dayLabel}{data.trainingWeek ? ' · Plan' : ''}</div>
					<div class="card-value">{!historyLoaded ? '—' : totalSets ? dayProgress + '%' : 'Rest'}</div>
					<div class="card-sub">
						{!historyLoaded ? 'Loading plan' : totalSets ? `${completedSets} / ${totalSets} ${data.trainingWeek ? 'planned sets' : 'sets'}` : 'No scheduled sets'}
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
			<fieldset class="entries" disabled={saving || !historyLoaded} aria-busy={saving}>
				{#if data.trainingWeek}
					<div class="plan-controls">
						<label for="exercise-view">Exercise list</label>
						<select id="exercise-view" value={view} on:change={selectView}>
							<option value="day">Day plan</option>
							<option value="all">All exercises</option>
						</select>
					</div>
				{/if}
				{#if historyLoaded && !totalSets && view === 'day'}
					<p class="rest-note">{weekday} is a rest day. Choose “All exercises” to log a workout.</p>
				{/if}
				{#each groups as group (group.label)}
					{#if group.exercises.length}
						<h2 class="section-title">{group.label}</h2>
						{#each group.exercises as exercise (exercise.name)}
							{@const index = getExerciseIdxByName(exercise.name)}
							<ExerciseCard
								{exercise}
								showAll={view === 'all'}
								failedSet={failed?.entry.exercise === exercise.name ? failed : null}
								exerciseIdx={index}
								nextProgression={nextProgressions[index]}
								oneRmEstimate={oneRmEstimates[index]}
								onAdjustWeight={adjustWeight}
								onAdjustAmount={adjustAmount}
								onSetWeight={setWeightFromInput}
								onSetAmount={setAmountFromInput}
								onLogSet={logSet}
								onUndoSet={undoSet}
							/>
						{/each}
					{/if}
				{/each}

				<HistoryList entries={dayHistory} {dayLabel} />
				{#if failed && failed.entry.setNumber === 0}
					<p class="alert" role="alert">{failed.message} Tap the day status again to retry.</p>
				{/if}
				<div class="status-row">
					<button class={`status-button sick ${sickEntry ? 'active' : ''}`} on:click={() => toggleDayStatus('sick', sickEntry)}>
						{#if sickEntry}
							🤒 Sick leave active
						{:else}
							🚑 Mark {selectedDay === today ? 'today' : dayLabel} as sick leave
						{/if}
					</button>
					<button class={`status-button vacation ${vacationEntry ? 'active' : ''}`} on:click={() => toggleDayStatus('vacation', vacationEntry)}>
						{#if vacationEntry}
							🏖️ Vacation active
						{:else}
							🏖️ Mark {selectedDay === today ? 'today' : dayLabel} as vacation
						{/if}
					</button>
				</div>
			</fieldset>
		</div>
	{/if}

	<RestTimer status={selectedDay === today ? restTimerStatus : 'idle'} label={restTimerLabel} />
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

	.plan-controls { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 14px; }
	.plan-controls label { font-weight: 600; }
	.plan-controls select {
		min-height: 44px; padding: 0 10px; font: inherit; border-radius: 8px;
		color: var(--text); background: var(--surface); border: 1px solid var(--control-border);
	}
	.rest-note { color: var(--muted); line-height: 1.5; margin: 0 0 16px; }
	.entries { border: 0; min-width: 0; }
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
