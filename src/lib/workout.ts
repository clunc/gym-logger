import type { HistoryEntry, ProgressionAdvice, SessionExercise, SetEntry } from './types';
import { trainingDay, type TrainingWeek } from './trainingPlan';
import { WEIGHT_INCREMENT_KG } from './plates';
import { entryDay, localDay, shiftDay } from './workoutDay';

export const SETS_PER_EXERCISE = 3;
export const REST_SECONDS = 90;
/** Back-off sets of a top-set lift run at this share of the top set's load. */
export const BACK_OFF_RATIO = 0.9;

export type ExerciseNames = Record<string, string>;

export const workoutTemplate: SessionExercise[] = [
	{ name: 'Deadlifts', repRange: [4, 6], topSet: true, sets: [], defaultWeight: 90, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Squats', repRange: [6, 8], topSet: true, sets: [], defaultWeight: 80, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Shoulder Press', repRange: [6, 8], topSet: true, sets: [], defaultWeight: 50, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Chin Up', sets: [], defaultWeight: 0, defaultReps: 5, equipment: 'weighted' },
	{ name: 'Bench Press', repRange: [6, 8], topSet: true, sets: [], defaultWeight: 63, defaultReps: 5, equipment: 'barbell' },
	{ name: 'Chest Supported Lever Rows', repRange: [8, 12], sets: [], defaultWeight: 54, defaultReps: 5, equipment: 'one-sided' },
	{ name: 'Lateral Raises', sets: [], defaultWeight: 4, defaultReps: 12, setCount: 2, optional: true, equipment: 'dumbbell' },
	{ name: 'Face Pulls', sets: [], defaultWeight: 15, defaultReps: 12, setCount: 2, optional: true, equipment: 'machine' },
	{ name: 'Y-Raises', sets: [], defaultWeight: 4, defaultReps: 12, setCount: 2, optional: true, equipment: 'dumbbell' },
	{ name: 'Ab Rollout', repRange: [6, 12], sets: [], defaultWeight: 0, defaultReps: 10, setCount: 2, optional: true, equipment: 'bodyweight' },
	{ name: 'Weighted Knee Raises', sets: [], defaultWeight: 0, defaultReps: 10, setCount: 2, optional: true, equipment: 'weighted' },
	{ name: 'Bulgarian Split Squat', repRange: [8, 12], sets: [], defaultWeight: 0, defaultReps: 6, unit: 'per leg', equipment: 'dumbbell' },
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
				weight: log?.weight ?? (template.topSet && setNumber > 1 && defaults
					? backOffWeight(defaults.baseWeight)
					: defaults?.baseWeight ?? lastCarry?.weight ?? template.defaultWeight),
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
	topWeight: number;
	topReps: number;
};

type RepRange = {
	lower: number;
	upper: number;
};

export function getRepRange(exercise: SessionExercise): RepRange {
	if (exercise.repRange) return { lower: exercise.repRange[0], upper: exercise.repRange[1] };
	const exerciseName = exercise.canonical ?? exercise.name;
	const lowerFatigueGroup = ['Deadlifts', 'Squats'];
	if (lowerFatigueGroup.includes(exerciseName)) {
		return { lower: 5, upper: 8 };
	}
	const accessoryHighRep =
		exerciseName.toLowerCase().includes('lateral raise') ||
		exerciseName.toLowerCase().includes('face pull') ||
		exerciseName.toLowerCase().includes('y-raise');
	if (accessoryHighRep) {
		return { lower: 12, upper: 20 };
	}
	return { lower: 6, upper: 10 };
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
		? template.topSet ? lastComplete.topWeight : lastComplete.averageWeight
		: latestEntry
			? latestEntry.weight
			: template.defaultWeight;

	const completeSessions = sessions.filter((session) => session.complete);
	const [latestComplete] = completeSessions;

	if (template.topSet) {
		const advice = topSetProgression(completeSessions, repRange, baseWeight);
		const defaultReps = advice.action === 'increase' ? repRange.lower
			: advice.action === 'decrease' ? repRange.upper
			: clamp(latestComplete?.topReps ?? lastReps ?? template.defaultReps, repRange.lower, repRange.upper);
		return { baseWeight: advice.suggestedWeight, defaultReps, progression: advice };
	}

	const hitsUpperBound =
		latestComplete && latestComplete.minReps >= repRange.upper && latestComplete.complete;
	const belowLowerBound =
		latestComplete && latestComplete.maxReps <= repRange.lower && latestComplete.complete;

	let advice: ProgressionAdvice;

	if (hitsUpperBound) {
		// Floor the bump at one loadable increment so a ~2.5% nudge can never round
		// back to the same load — otherwise 0 kg (bodyweight starts) never progresses.
		const suggested = roundUpToIncrement(Math.max(baseWeight * 1.025, baseWeight + WEIGHT_INCREMENT_KG));
		advice = {
			action: 'increase',
			message: `All sets at ${repRange.upper}+ last session — nudged weight up by ~2.5%.`,
			previousWeight: baseWeight,
			suggestedWeight: suggested
		};
	} else if (belowLowerBound) {
		const suggested = roundDownToIncrement(baseWeight * 0.95);
		advice = {
			action: 'decrease',
			message: `All sets at ${repRange.lower} or below — reducing weight by ~5% to rebuild.`,
			previousWeight: baseWeight,
			suggestedWeight: suggested
		};
	} else if (latestComplete) {
		advice = {
			action: 'maintain',
			message: `Stay at this load until you hit the upper bound (${repRange.upper} reps) or drop below ${repRange.lower}.`,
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
		if (advice.action === 'increase') return repRange.lower;
		if (advice.action === 'decrease') return repRange.upper;
		const repSource =
			latestComplete?.maxReps ??
			latestComplete?.minReps ??
			lastReps ??
			template.defaultReps;
		return clamp(repSource, repRange.lower, repRange.upper);
	})();

	return { baseWeight: advice.suggestedWeight, defaultReps, progression: advice };
}

export function backOffWeight(topWeight: number) {
	return roundDownToIncrement(topWeight * BACK_OFF_RATIO);
}

/**
 * Top-set lifts progress on set 1 only: back-off sets are planned lighter, so normal
 * fatigue across sets no longer blocks progress. Load goes up once the top set reaches
 * the top of the range and the back-offs stay in range; it comes down ~10% only after
 * the top set misses the range in two consecutive complete sessions.
 */
function topSetProgression(completeSessions: ExerciseSession[], repRange: RepRange, baseWeight: number): ProgressionAdvice {
	const [latest, previous] = completeSessions;
	if (!latest) {
		return { action: 'maintain', message: 'No full sessions logged yet — start with the base weight.', previousWeight: baseWeight, suggestedWeight: baseWeight };
	}
	const backOffs = latest.sets.filter((set) => set.setNumber > 1);
	const backOffsHold = backOffs.every((set) => set.reps >= repRange.lower);
	if (latest.topReps >= repRange.upper && backOffsHold) {
		return {
			action: 'increase',
			message: `Top set reached ${repRange.upper} reps with back-offs in range — nudged weight up by ~2.5%.`,
			previousWeight: baseWeight,
			suggestedWeight: roundUpToIncrement(Math.max(baseWeight * 1.025, baseWeight + WEIGHT_INCREMENT_KG))
		};
	}
	if (latest.topReps < repRange.lower && previous && previous.topReps < repRange.lower && baseWeight > 0) {
		return {
			action: 'decrease',
			message: `Top set below ${repRange.lower} reps two sessions running — reset ~10% to rebuild.`,
			previousWeight: baseWeight,
			suggestedWeight: roundDownToIncrement(baseWeight * 0.9)
		};
	}
	const reason = latest.topReps >= repRange.upper
		? `back-off sets at ${Math.round(BACK_OFF_RATIO * 100)}% must stay at ${repRange.lower}+ reps`
		: `top set aims for ${repRange.upper} reps`;
	return { action: 'maintain', message: `Hold this top-set load: ${reason}.`, previousWeight: baseWeight, suggestedWeight: baseWeight };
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
		const top = trimmedSets.find((set) => set.setNumber === 1) ?? trimmedSets[0];

		return {
			dateKey,
			sets: trimmedSets,
			complete,
			averageWeight: Number.isFinite(averageWeight) ? Number(averageWeight.toFixed(1)) : 0,
			averageReps: Number.isFinite(averageReps) ? Number(averageReps.toFixed(1)) : 0,
			minReps,
			maxReps,
			topWeight: top?.weight ?? 0,
			topReps: top?.reps ?? 0
		};
	});

	return sessions.sort(
		(a, b) => new Date(b.dateKey).getTime() - new Date(a.dateKey).getTime()
	);
}

function roundDownToIncrement(value: number, increment = WEIGHT_INCREMENT_KG) {
	const factor = Math.floor(value / increment);
	return Number((factor * increment).toFixed(1));
}

function roundUpToIncrement(value: number, increment = WEIGHT_INCREMENT_KG) {
	const factor = Math.ceil(value / increment);
	return Number((factor * increment).toFixed(1));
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
