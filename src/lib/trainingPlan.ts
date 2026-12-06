import type { SessionExercise } from './types';

type Slot = [exercise: string, sets: number, note?: string];

type TrainingDay = { main: Slot[]; optional: Slot[] };
export type TrainingWeek = TrainingDay[];

export function parseTrainingWeek(raw: string, catalog: SessionExercise[]): TrainingWeek {
	const groups = JSON.parse(raw);
	if (!Array.isArray(groups)) throw new Error('Training week must contain exercise groups');
	const week: TrainingWeek = Array.from({ length: 7 }, () => ({ main: [], optional: [] }));
	const names = new Set(catalog.map((exercise) => exercise.canonical ?? exercise.name));
	for (const group of groups) {
		if (!group || !Array.isArray(group.days) || !Array.isArray(group.exercises) ||
			(group.optional !== undefined && typeof group.optional !== 'boolean')) {
			throw new Error('Invalid exercise group in training week');
		}
		for (const day of group.days) {
			if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error('Invalid training weekday');
			const { main, optional } = week[day];
			for (const slot of group.exercises) {
				if (!Array.isArray(slot)) throw new Error('Invalid training slot');
				const [name, sets, note] = slot;
				if (!names.has(name) || !Number.isSafeInteger(sets) || sets < 1 ||
					(note !== undefined && typeof note !== 'string')) throw new Error('Invalid training slot: ' + name);
				if ([...main, ...optional].some(([other]) => other === name)) throw new Error('Repeated exercise: ' + name);
				(group.optional ? optional : main).push(note ? [name, sets, note] : [name, sets]);
			}
		}
	}
	return week;
}

export function trainingDay(week: TrainingWeek, day: string) {
	return week[new Date(day + 'T12:00:00').getDay()];
}

export function dayTemplate(catalog: SessionExercise[], week: TrainingWeek | null, day: string): SessionExercise[] {
	if (!week) return catalog;
	const slots = trainingDay(week, day);
	const byName = new Map(catalog.map((exercise) => [exercise.canonical ?? exercise.name, exercise]));
	const ordered: SessionExercise[] = [];
	function add([name, plannedSets, planNote]: Slot, planOptional: boolean) {
		const exercise = byName.get(name);
		if (!exercise) return;
		ordered.push({ ...exercise, plannedSets, planNote, planOptional });
		byName.delete(name);
	}
	for (const slot of slots.main) add(slot, false);
	for (const slot of slots.optional) add(slot, true);

	// All exercises also follows the week's accessory order on days without a prescription.
	const unscheduledAccessories: SessionExercise[] = [];
	for (const { optional } of week) {
		for (const [name] of optional) {
			const exercise = byName.get(name);
			if (!exercise) continue;
			unscheduledAccessories.push(exercise);
			byName.delete(name);
		}
	}
	return [...ordered, ...byName.values(), ...unscheduledAccessories];
}

export function planProgress(session: SessionExercise[]) {
	let completed = 0;
	let total = 0;
	for (const exercise of session) {
		const { plannedSets, planOptional } = exercise;
		if (!plannedSets || planOptional) continue;
		total += plannedSets;
		completed += exercise.sets.filter((set) => set.completed && set.setNumber <= plannedSets).length;
	}
	return { completed, total };
}
