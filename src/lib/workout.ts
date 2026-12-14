import type { HistoryEntry, ProgressionAdvice, SessionExercise, SetEntry } from './types';
import { trainingDay, type TrainingWeek } from './trainingPlan';
import { WEIGHT_INCREMENT_KG } from './plates';
import { entryDay, localDay, shiftDay } from './workoutDay';

export const SETS_PER_EXERCISE = 3;
/** Rest between sets: long, consistent rest on heavy compounds keeps the later sets in range. */
export const REST_SECONDS = 90;
export const COMPOUND_REST_SECONDS = 180;
const COMPOUND_LIFTS = new Set(['Squats', 'Bench Press', 'Deadlifts', 'Shoulder Press', 'Chin Up', 'Romanian Deadlift']);
export const restSeconds = (canonical: string) => (COMPOUND_LIFTS.has(canonical) ? COMPOUND_REST_SECONDS : REST_SECONDS);

export type ExerciseNames = Record<string, string>;

export const workoutTemplate: SessionExercise[] = [
	{ name: 'Deadlifts', sets: [], defaultWeight: 90, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Squats', sets: [], defaultWeight: 80, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Shoulder Press', sets: [], defaultWeight: 50, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Chin Up', sets: [], defaultWeight: 0, defaultReps: 5, equipment: 'weighted' },
	{ name: 'Bench Press', sets: [], defaultWeight: 63, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Chest Supported Lever Rows', sets: [], defaultWeight: 54, defaultReps: 5, equipment: 'one-sided' },
	{ name: 'Lateral Raises', sets: [], defaultWeight: 4, defaultReps: 12, setCount: 2, optional: true, equipment: 'dumbbell' },
	{ name: 'Face Pulls', sets: [], defaultWeight: 15, defaultReps: 12, setCount: 2, optional: true, equipment: 'machine' },
	{ name: 'Y-Raises', sets: [], defaultWeight: 4, defaultReps: 12, setCount: 2, optional: true, equipment: 'dumbbell' },
	{ name: 'Ab Rollout', sets: [], defaultWeight: 0, defaultReps: 10, setCount: 2, optional: true, equipment: 'bodyweight' },
	{ name: 'Weighted Knee Raises', sets: [], defaultWeight: 0, defaultReps: 10, setCount: 2, optional: true, equipment: 'weighted' },
	{ name: 'Bulgarian Split Squat', sets: [], defaultWeight: 0, defaultReps: 6, unit: 'per leg', equipment: 'dumbbell' },
	{ name: 'Romanian Deadlift', sets: [], defaultWeight: 60, defaultReps: 8, setCount: 2, equipment: 'barbell' },
	{ name: 'Parallel-Bar Dip', sets: [], defaultWeight: 0, defaultReps: 6, equipment: 'weighted' },
	{ name: 'Step-Up', sets: [], defaultWeight: 0, defaultReps: 6, repRange: [6, 8], unit: 'per leg', equipment: 'dumbbell' },
	{ name: 'Standing Cable Chop', sets: [], defaultWeight: 0, defaultReps: 8, repRange: [8, 12], unit: 'per side', equipment: 'machine' },
	{ name: "Farmer's Walk", sets: [], defaultWeight: 0, defaultReps: 1, unit: 'm', equipment: 'dumbbell' }
];

export const todayString = () => new Date().toDateString();
const HARD_CODED_PULLUP_BODYWEIGHT_KG = 92;

const isPullUpExercise = (exerciseName: string) => {
	const name = exerciseName.toLowerCase();
	return name.includes('chin up') || name.includes('pull up');
};

export function resolveWorkoutTemplate(renames?: ExerciseNames): SessionExercise[] {
	if (!renames || Object.keys(renames).length === 0) return workoutTemplate;

	return workoutTemplate.map((exercise) => {
		const renamed = renames[exercise.name];
		return renamed ? { ...exercise, canonical: exercise.name, name: renamed } : exercise;
	});
}

export function createSession(
	history: HistoryEntry[],
	template: SessionExercise[] = workoutTemplate,
	day = localDay(),
	week: TrainingWeek | null = null
): SessionExercise[] {
	const today = new Date(day + 'T12:00:00').toDateString();
	const workoutHistory = history.filter((h) => (h.type ?? 'workout') === 'workout' && entryDay(h) <= day);

	const cloneSet = (template: SessionExercise): SessionExercise => {
		const previous = workoutHistory.filter((entry) => entry.exercise === template.name);
		const todaysLogs = new Map<number, HistoryEntry>();
		for (const entry of previous) {
			if (entryDay(entry) === day && !todaysLogs.has(entry.setNumber)) todaysLogs.set(entry.setNumber, entry);
		}
		const carry = template.unit === 'm';
		const lastCarry = carry ? previous.find((entry) => entry.distanceMeters !== undefined) : undefined;
		const defaults = carry ? undefined : computeProgression(template, workoutHistory, today, week);
		const setCount = Math.max(template.setCount ?? SETS_PER_EXERCISE, template.plannedSets ?? 0);
		const numbers = new Set(Array.from({ length: setCount }, (_, idx) => idx + 1));
		for (const number of todaysLogs.keys()) {
			if (Number.isSafeInteger(number) && number > 0) numbers.add(number);
		}
		const sets: SetEntry[] = [...numbers].sort((a, b) => a - b).map((setNumber) => {
			const log = todaysLogs.get(setNumber);
			return {
				setNumber,
				weight: log?.weight ?? defaults?.baseWeight ?? lastCarry?.weight ?? template.defaultWeight,
				reps: log?.reps ?? defaults?.defaultReps ?? template.defaultReps,
				...(carry && { distanceMeters: log?.distanceMeters ?? lastCarry?.distanceMeters ?? 20 }),
				completed: !!log,
				timestamp: log?.timestamp ?? null
			};
		});

		return { ...template, sets, progression: defaults?.progression };
	};

	return template.map(cloneSet);
}

type ExerciseSession = {
	dateKey: string;
	sets: HistoryEntry[];
	complete: boolean;
	averageWeight: number;
	averageReps: number;
	minReps: number;
	maxReps: number;
};

type RepRange = {
	lower: number;
	upper: number;
};

const REP_RANGES: Record<string, [number, number]> = {
	Squats: [5, 8],
	'Bench Press': [5, 8],
	Deadlifts: [5, 8],
	'Shoulder Press': [6, 10],
	'Chin Up': [6, 10],
	'Chest Supported Lever Rows': [6, 10],
	'Parallel-Bar Dip': [6, 10],
	'Face Pulls': [12, 15],
	'Y-Raises': [12, 20],
	'Lateral Raises': [12, 20],
	'Ab Rollout': [8, 12],
	'Weighted Knee Raises': [8, 12],
	'Bulgarian Split Squat': [8, 12],
	'Romanian Deadlift': [8, 12],
	"Farmer's Walk": [30, 40]
};

export function getRepRange(exercise: SessionExercise): RepRange {
	if (exercise.repRange) return { lower: exercise.repRange[0], upper: exercise.repRange[1] };
	const range = REP_RANGES[exercise.canonical ?? exercise.name];
	if (range) return { lower: range[0], upper: range[1] };
	return { lower: 6, upper: 10 };
}

/** Double progression: a session earns more weight once its total reaches sets × top − 2. */
export const TOTAL_REPS_ALLOWANCE = 2;
export const STEP_UP = 0.02;
export const STEP_DOWN_TOO_HEAVY = 0.02;
export const STEP_DOWN_PLATEAU = 0.01;
/** A plateau needs this many sessions without a new best total at one weight… */
export const PLATEAU_SESSIONS = 3;
/** …spanning at least this many days, so lifts trained several times a week are not cut after one week. */
export const PLATEAU_MIN_DAYS = 14;
/** A step down only shapes the guard and the repeat-plateau hold for this long; older history starts fresh. */
export const STEP_DOWN_MEMORY_DAYS = 84;

const sameWeight = (a: number, b: number) => Math.abs(a - b) < 0.01;
/** The working weight of a session: the weight most sets used (one odd set does not count as a weight change). */
const workingWeight = (session: ExerciseSession) => {
	const counts = new Map<number, number>();
	for (const set of session.sets) counts.set(set.weight, (counts.get(set.weight) ?? 0) + 1);
	let weight = session.sets[0]?.weight ?? 0;
	for (const [w, n] of counts) if (n > (counts.get(weight) ?? 0)) weight = w;
	return weight;
};
const sessionTotal = (session: ExerciseSession) => session.sets.reduce((total, set) => total + set.reps, 0);
/** Total for the step-up trigger: each set counts only up to the top of the range, so one big set cannot carry weak ones. */
const cappedTotal = (session: ExerciseSession, top: number) =>
	session.sets.reduce((total, set) => total + Math.min(set.reps, top), 0);
const daysBetween = (older: string, newer: string) =>
	Math.round((new Date(newer + 'T12:00:00').getTime() - new Date(older + 'T12:00:00').getTime()) / 86_400_000);

export type DoubleProgressionDecision =
	| { action: 'increase'; total: number; target: number }
	| { action: 'decrease'; reason: 'too-heavy' | 'plateau'; total: number }
	| { action: 'maintain'; reason: 'in-range' | 'guard' | 'repeat-plateau' | 'no-data'; total: number; target: number; best?: number };

/**
 * Decide the next load from complete sessions (newest first).
 * - Up when the latest total, each set capped at the top of the range, reaches sets × top − 2 with no set below the range; after stepping down to a
 *   weight, only once that total beats the best total previously done at that weight.
 * - Too heavy: a set below the range in the two latest sessions at this weight.
 * - Plateau: no new best total at this weight for PLATEAU_SESSIONS sessions and PLATEAU_MIN_DAYS days.
 *   A second plateau at a weight that was reached by stepping down holds instead of cutting again.
 */
export function decideDoubleProgression(
	complete: ExerciseSession[],
	repRange: RepRange,
	setCount: number
): DoubleProgressionDecision {
	const target = setCount * repRange.upper - TOTAL_REPS_ALLOWANCE;
	const [latest] = complete;
	if (!latest) return { action: 'maintain', reason: 'no-data', total: 0, target };
	const weight = workingWeight(latest);
	const total = sessionTotal(latest);
	const triggerTotal = cappedTotal(latest, repRange.upper);

	const runEnd = complete.findIndex((session) => !sameWeight(workingWeight(session), weight));
	const run = runEnd === -1 ? complete : complete.slice(0, runEnd);
	const before = runEnd === -1 ? [] : complete.slice(runEnd);
	const runStart = run[run.length - 1].dateKey;
	const steppedDown =
		before.length > 0 &&
		workingWeight(before[0]) > weight &&
		daysBetween(before[0].dateKey, runStart) <= STEP_DOWN_MEMORY_DAYS;
	// Best total earlier at this weight, before the heavier phase we stepped down from.
	const earlierBest = steppedDown
		? Math.max(
				-1,
				...before
					.filter((s) => sameWeight(workingWeight(s), weight) && daysBetween(s.dateKey, runStart) <= STEP_DOWN_MEMORY_DAYS)
					.map(sessionTotal)
			)
		: -1;

	if (triggerTotal >= target && latest.minReps >= repRange.lower) {
		if (earlierBest >= 0 && total <= earlierBest) {
			return { action: 'maintain', reason: 'guard', total, target, best: earlierBest };
		}
		return { action: 'increase', total: triggerTotal, target };
	}

	if (run.length >= 2 && run[0].minReps < repRange.lower && run[1].minReps < repRange.lower && weight > 0) {
		return { action: 'decrease', reason: 'too-heavy', total };
	}

	// Plateau: sessions since the best total in this run (oldest best wins ties: equal is not new).
	const chronological = [...run].reverse();
	let bestIndex = 0;
	chronological.forEach((session, i) => {
		if (sessionTotal(session) > sessionTotal(chronological[bestIndex])) bestIndex = i;
	});
	const best = chronological[bestIndex];
	const sinceBest = chronological.length - 1 - bestIndex;
	if (sinceBest >= PLATEAU_SESSIONS && daysBetween(best.dateKey, latest.dateKey) >= PLATEAU_MIN_DAYS && weight > 0) {
		if (steppedDown) return { action: 'maintain', reason: 'repeat-plateau', total, target, best: sessionTotal(best) };
		return { action: 'decrease', reason: 'plateau', total };
	}
	return { action: 'maintain', reason: 'in-range', total, target, best: sessionTotal(best) };
}

const roundToIncrement = (value: number, increment = WEIGHT_INCREMENT_KG) =>
	Number((Math.round(value / increment) * increment).toFixed(1));

export function stepUp(weight: number) {
	return Math.max(roundToIncrement(weight * (1 + STEP_UP)), Number((weight + WEIGHT_INCREMENT_KG).toFixed(1)));
}

export function stepDown(weight: number, fraction: number) {
	const lowered = Math.min(roundToIncrement(weight * (1 - fraction)), Number((weight - WEIGHT_INCREMENT_KG).toFixed(1)));
	return Math.max(0, lowered);
}

export function getNextSessionProgression(
	template: SessionExercise,
	workoutHistory: HistoryEntry[],
	day = localDay(),
	week: TrainingWeek | null = null
): ProgressionAdvice {
	const next = new Date(shiftDay(day, 1) + 'T12:00:00');
	return computeProgression(template, workoutHistory, next.toDateString(), week).progression;
}

export function computeProgression(
	template: SessionExercise,
	workoutHistory: HistoryEntry[],
	today: string = todayString(),
	week: TrainingWeek | null = null
): {
	baseWeight: number;
	defaultReps: number;
	progression: ProgressionAdvice;
} {
	const exerciseHistory = workoutHistory
		.filter((h) => h.exercise === template.name)
		.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

	const repRange = getRepRange(template);
	const latestEntry = exerciseHistory[0];
	const lastReps = latestEntry ? latestEntry.reps : template.defaultReps;

	const todaysEntry = exerciseHistory.find((h) => new Date(entryDay(h) + 'T12:00:00').toDateString() === today);
	if (todaysEntry) {
		const weight = todaysEntry.weight;
		return {
			baseWeight: weight,
			defaultReps: clamp(lastReps, repRange.lower, repRange.upper),
			progression: {
				action: 'maintain',
				message: "Continuing today's session with the same load.",
				previousWeight: weight,
				suggestedWeight: weight
			}
		};
	}

	const sessions = summarizeExerciseSessions(exerciseHistory, (day) =>
		(week && trainingDay(week, day).main.find(([name]) => name === (template.canonical ?? template.name))?.[1])
		?? template.setCount ?? SETS_PER_EXERCISE
	);
	const lastComplete = sessions.find((session) => session.complete);
	const baseWeight = lastComplete
		? workingWeight(lastComplete)
		: latestEntry
			? latestEntry.weight
			: template.defaultWeight;

	const completeSessions = sessions.filter((session) => session.complete);
	const [latestComplete] = completeSessions;
	const setCount = latestComplete ? latestComplete.sets.length : template.setCount ?? SETS_PER_EXERCISE;
	const decision = decideDoubleProgression(completeSessions, repRange, setCount);

	let advice: ProgressionAdvice;

	if (decision.action === 'increase') {
		advice = {
			action: 'increase',
			message: `${decision.total} reps reached the target of ${decision.target} — up ~2%.`,
			previousWeight: baseWeight,
			suggestedWeight: stepUp(baseWeight)
		};
	} else if (decision.action === 'decrease' && decision.reason === 'too-heavy') {
		advice = {
			action: 'decrease',
			message: `Sets below ${repRange.lower} reps two sessions in a row — down ~2%.`,
			previousWeight: baseWeight,
			suggestedWeight: stepDown(baseWeight, STEP_DOWN_TOO_HEAVY)
		};
	} else if (decision.action === 'decrease') {
		advice = {
			action: 'decrease',
			message: `No new best total for ${PLATEAU_SESSIONS}+ sessions — down ~1% to build reps.`,
			previousWeight: baseWeight,
			suggestedWeight: stepDown(baseWeight, STEP_DOWN_PLATEAU)
		};
	} else if (decision.reason === 'guard') {
		advice = {
			action: 'maintain',
			message: `Beat your earlier best of ${decision.best} reps at this weight before going up.`,
			previousWeight: baseWeight,
			suggestedWeight: baseWeight
		};
	} else if (decision.reason === 'repeat-plateau') {
		advice = {
			action: 'maintain',
			message: 'Stalled again after stepping down — hold the weight; check sleep and food, or add a weekly session.',
			previousWeight: baseWeight,
			suggestedWeight: baseWeight
		};
	} else if (decision.reason === 'in-range') {
		advice = {
			action: 'maintain',
			message: `${decision.total} of ${decision.target} reps — same weight, add reps.`,
			previousWeight: baseWeight,
			suggestedWeight: baseWeight
		};
	} else {
		advice = {
			action: 'maintain',
			message: 'No full sessions logged yet — start with the base weight.',
			previousWeight: baseWeight,
			suggestedWeight: baseWeight
		};
	}

	const defaultReps = (() => {
		// Steps are small (~1 rep's worth), so prefill from the last session rather than jumping to a bound.
		if (advice.action === 'increase') return clamp((latestComplete?.maxReps ?? repRange.lower) - 1, repRange.lower, repRange.upper);
		if (advice.action === 'decrease') return clamp(latestComplete?.maxReps ?? repRange.upper, repRange.lower, repRange.upper);
		const repSource =
			latestComplete?.maxReps ??
			latestComplete?.minReps ??
			lastReps ??
			template.defaultReps;
		return clamp(repSource, repRange.lower, repRange.upper);
	})();

	return { baseWeight: advice.suggestedWeight, defaultReps, progression: advice };
}

function summarizeExerciseSessions(
	history: HistoryEntry[],
	expectedSets: (day: string) => number = () => SETS_PER_EXERCISE
): ExerciseSession[] {
	const byDate = new Map<string, HistoryEntry[]>();

	for (const entry of history) {
		const key = entryDay(entry);
		const existing = byDate.get(key) ?? [];
		existing.push(entry);
		byDate.set(key, existing);
	}

	const sessions: ExerciseSession[] = Array.from(byDate.entries()).map(([dateKey, sets]) => {
		const sortedSets = sets.sort((a, b) => a.setNumber - b.setNumber);
		const setCount = expectedSets(dateKey);
		const trimmedSets = sortedSets.filter((entry) => entry.setNumber <= setCount);
		const complete = new Set(trimmedSets.map((entry) => entry.setNumber)).size >= setCount;
		const averageWeight =
			trimmedSets.reduce((total, set) => total + set.weight, 0) / (trimmedSets.length || 1);
		const averageReps =
			trimmedSets.reduce((total, set) => total + set.reps, 0) / (trimmedSets.length || 1);
		const reps = trimmedSets.map((set) => set.reps);
		const minReps = reps.length ? Math.min(...reps) : 0;
		const maxReps = reps.length ? Math.max(...reps) : 0;

		return {
			dateKey,
			sets: trimmedSets,
			complete,
			averageWeight: Number.isFinite(averageWeight) ? Number(averageWeight.toFixed(1)) : 0,
			averageReps: Number.isFinite(averageReps) ? Number(averageReps.toFixed(1)) : 0,
			minReps,
			maxReps
		};
	});

	return sessions.sort(
		(a, b) => new Date(b.dateKey).getTime() - new Date(a.dateKey).getTime()
	);
}

export type OneRmEstimate = {
	estimate: number;
	ciHalf: number;
	medianWeight: number;
	medianReps: number;
	sessionCount: number;
};

type OneRmFormula = {
	method: 'epley' | 'lombardi';
	correction: number;
	see: (reps: number) => number;
};

const clampRepsForSee = (reps: number) => Math.max(3, reps);

const median = (values: number[]) => {
	if (!values.length) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 1) return sorted[mid];
	return (sorted[mid - 1] + sorted[mid]) / 2;
};

const pullUpSessionStats = (session: ExerciseSession) => {
	const averageAdded =
		session.sets.reduce((total, set) => total + set.weight, 0) / (session.sets.length || 1);
	const totalLoad = averageAdded + HARD_CODED_PULLUP_BODYWEIGHT_KG;
	return {
		addedLoad: Number.isFinite(averageAdded) ? averageAdded : 0,
		totalLoad: Number.isFinite(totalLoad) ? totalLoad : 0
	};
};

const resolveFormula = (exerciseName: string): OneRmFormula | null => {
	const name = exerciseName.toLowerCase();

	if (name.includes('deadlift')) {
		return {
			method: 'epley',
			correction: 1.04,
			see: (reps) => {
				const r = clampRepsForSee(reps);
				return r <= 8 ? 3.5 + 1.5 * (r - 3) : 11.0;
			}
		};
	}

	if (name.includes('squat') && !name.includes('split squat')) {
		return {
			method: 'lombardi',
			correction: 1.0,
			see: (reps) => {
				const r = clampRepsForSee(reps);
				return r <= 8 ? 3.0 + 1.5 * (r - 3) : 9.0;
			}
		};
	}

	if (name.includes('bench press')) {
		return {
			method: 'lombardi',
			correction: 1.0,
			see: (reps) => {
				const r = clampRepsForSee(reps);
				return r <= 10 ? 2.0 + 0.7 * (r - 3) : 7.5;
			}
		};
	}

	if (name.includes('shoulder press') || name.includes('overhead press')) {
		return {
			method: 'epley',
			correction: 1.04,
			see: (reps) => {
				const r = clampRepsForSee(reps);
				return r <= 10 ? 2.5 + 0.5 * (r - 3) : 6.5;
			}
		};
	}

	if (name.includes('row')) {
		return {
			method: 'lombardi',
			correction: 0.93,
			see: (reps) => {
				const r = clampRepsForSee(reps);
				return r <= 10 ? 2.5 + 1.0 * (r - 3) : 7.0;
			}
		};
	}

	if (name.includes('chin up') || name.includes('pull up')) {
		return {
			method: 'epley',
			correction: 1.0,
			see: (reps) => {
				const r = clampRepsForSee(reps);
				return r <= 10 ? 2.0 + 1.0 * (r - 3) : 6.0;
			}
		};
	}

	return null;
};

export function getExerciseOneRmEstimate(
	exerciseName: string,
	history: HistoryEntry[]
): OneRmEstimate | null {
	const formula = resolveFormula(exerciseName);
	if (!formula) return null;

	const workoutHistory = history.filter((h) => (h.type ?? 'workout') === 'workout');
	const exerciseHistory = workoutHistory.filter((h) => h.exercise === exerciseName);
	const sessions = summarizeExerciseSessions(exerciseHistory);
	const recent = sessions.slice(0, 3);
	if (!recent.length) return null;

	const isPullUp = isPullUpExercise(exerciseName);
	const pullUpStats = isPullUp
		? recent.map((session) => pullUpSessionStats(session))
		: [];
	const medianWeight = isPullUp
		? median(pullUpStats.map((stats) => stats.addedLoad))
		: median(recent.map((session) => session.averageWeight));
	const medianReps = median(recent.map((session) => session.averageReps));
	if (!Number.isFinite(medianWeight) || !Number.isFinite(medianReps) || medianReps <= 0) {
		return null;
	}

	const base =
		formula.method === 'epley'
			? (isPullUp ? median(pullUpStats.map((stats) => stats.totalLoad)) : medianWeight) *
				(1 + medianReps / 30)
			: medianWeight * Math.pow(medianReps, 0.1);
	const estimateTotal = base * formula.correction;
	const estimate =
		isPullUp
			? estimateTotal - HARD_CODED_PULLUP_BODYWEIGHT_KG
			: estimateTotal;
	const ciHalf = 1.96 * formula.see(medianReps);

	return {
		estimate: Number(estimate.toFixed(1)),
		ciHalf: Number(ciHalf.toFixed(1)),
		medianWeight: Number(medianWeight.toFixed(1)),
		medianReps: Number(medianReps.toFixed(1)),
		sessionCount: recent.length
	};
}

function clamp(value: number, min: number, max: number) {
	return Math.max(min, Math.min(max, value));
}

export function formatTimestamp(isoString: string) {
	const date = new Date(isoString);
	const today = todayString();

	if (date.toDateString() === today) {
		return `Today, ${date.toLocaleTimeString('en-US', {
			hour: '2-digit',
			minute: '2-digit'
		})}`;
	}

	return date.toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}
