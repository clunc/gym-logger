// Zero-config regression test for progression. Run with: npm test
import { backOffWeight, computeProgression, createSession, resolveWorkoutTemplate, workoutTemplate } from './workout.ts';
import { dayTemplate, parseTrainingWeek, planProgress } from './trainingPlan.ts';
import { WEIGHT_INCREMENT_KG } from './plates.ts';
import type { HistoryEntry, SessionExercise } from './types.ts';

import { entryDay, entryTimes, localDay, shiftDay } from './workoutDay.ts';

let failures = 0;
function check(label: string, ok: boolean, detail = '') {
	if (!ok) {
		failures += 1;
		console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`);
	}
}

// A completed past session (not "today"), all sets at the same weight/reps.
const PAST = new Date('2026-06-01T18:00:00.000Z');
const TODAY = new Date('2026-06-28T18:00:00.000Z').toDateString();
const history = (exercise: string, weight: number, reps: number, sets = 3): HistoryEntry[] =>
	Array.from({ length: sets }, (_, i) => ({
		type: 'workout',
		exercise,
		setNumber: i + 1,
		weight,
		reps,
		timestamp: PAST.toISOString()
	}));
const lift = (name: string, defaultWeight: number): SessionExercise => ({
	name,
	sets: [],
	defaultWeight,
	defaultReps: 10
});

// The bug: 0 kg (bodyweight start) hitting the upper rep bound must still progress.
const r0 = computeProgression(lift('Ab Rollout', 0), history('Ab Rollout', 0, 10), TODAY);
check(
	'0 kg at upper reps increases by one loadable increment (not stuck at 0)',
	r0.progression.action === 'increase' && r0.progression.suggestedWeight === WEIGHT_INCREMENT_KG,
	JSON.stringify(r0.progression)
);

// Normal load still gets the ~2.5% percentage bump.
const r100 = computeProgression(lift('Bench Press', 100), history('Bench Press', 100, 10), TODAY);
check(
	'100 kg at upper reps uses the ~2.5% bump (→ 103)',
	r100.progression.action === 'increase' && r100.progression.suggestedWeight === 103,
	JSON.stringify(r100.progression)
);

// Mid reps: no change.
const rHold = computeProgression(lift('Bench Press', 100), history('Bench Press', 100, 8), TODAY);
check('mid-range reps hold the weight', rHold.progression.action === 'maintain', JSON.stringify(rHold.progression));

// Top-set lifts (squat, bench, deadlift, press) progress on set 1 with planned back-offs.
const squat = workoutTemplate.find((e) => e.name === 'Squats')!;
const squatDay = (date: string, sets: [number, number][]): HistoryEntry[] =>
	sets.map(([weight, reps], i) => ({ type: 'workout', exercise: 'Squats', setNumber: i + 1, weight, reps, occurrenceDate: date, timestamp: date + 'T18:00:00.000Z' }));
const fadeHold = computeProgression(squat, squatDay('2026-06-01', [[90, 8], [90, 6], [90, 5]]), TODAY);
check('top set at 8 with a back-off below range holds the load', fadeHold.progression.action === 'maintain' && fadeHold.baseWeight === 90, JSON.stringify(fadeHold.progression));
const cleanTop = computeProgression(squat, squatDay('2026-06-01', [[85, 8], [76, 8], [76, 7]]), TODAY);
check('top set at 8 with back-offs in range adds load', cleanTop.progression.action === 'increase' && cleanTop.baseWeight > 85 && cleanTop.baseWeight <= 88, JSON.stringify(cleanTop.progression));
const oneMiss = computeProgression(squat, squatDay('2026-06-01', [[90, 5], [81, 6], [81, 6]]), TODAY);
check('one missed top set holds the load', oneMiss.progression.action === 'maintain', JSON.stringify(oneMiss.progression));
const twoMiss = computeProgression(squat, [...squatDay('2026-05-25', [[90, 5], [81, 6], [81, 6]]), ...squatDay('2026-06-01', [[90, 4], [81, 6], [81, 5]])], TODAY);
check('two missed top sets reset ~10%', twoMiss.progression.action === 'decrease' && twoMiss.baseWeight === 81, JSON.stringify(twoMiss.progression));
const squatSession = createSession(squatDay('2026-06-01', [[85, 7], [76, 7], [76, 6]]), [squat], '2026-06-28')[0];
check('back-off sets default to 90% of the top set', squatSession.sets[0].weight === 85 && squatSession.sets[1].weight === backOffWeight(85) && squatSession.sets[2].weight === backOffWeight(85), JSON.stringify(squatSession.sets));

// Logging after midnight must keep the selected workout and the actual entry time distinct.
const justAfterMidnight = new Date(2026, 2, 30, 0, 15);
const selectedDay = shiftDay(localDay(justAfterMidnight), -1);
const [seed] = history('Bench Press', 50, 7, 1);
const lateSet = { ...seed, ...entryTimes(selectedDay, justAfterMidnight) };
check('late entry records the real timestamp', lateSet.recordedAt === justAfterMidnight.toISOString());
check('credited timestamp falls on the selected day', localDay(new Date(lateSet.timestamp)) === selectedDay);
check('legacy entries use their local workout date', entryDay(seed) === localDay(PAST));
const laterSet = { ...seed, weight: 150, ...entryTimes(localDay(justAfterMidnight), justAfterMidnight) };
const [pastSession] = createSession([laterSet, lateSet], [lift('Bench Press', 60)], selectedDay);
check('past session restores the saved set from that day', pastSession.sets[0].completed && pastSession.sets[0].weight === 50);
const [beforeBoth] = createSession([laterSet, lateSet], [lift('Bench Press', 60)], shiftDay(selectedDay, -1));
check('later sessions cannot set earlier defaults', !beforeBoth.sets[0].completed && beforeBoth.sets[0].weight === 60);

const catalog = resolveWorkoutTemplate({ 'Chin Up': 'Pull Up', 'Shoulder Press': 'Overhead Press' });
const week = parseTrainingWeek(JSON.stringify([
	{ days: [1], exercises: [['Squats', 3]] },
	{ days: [2, 4], exercises: [['Ab Rollout', 2]] },
	{ days: [3], exercises: [['Parallel-Bar Dip', 2], ['Chin Up', 2], ['Shoulder Press', 1]] },
	{ days: [5], exercises: [['Deadlifts', 3]] },
	{ days: [1, 3, 5], optional: true, exercises: [['Y-Raises', 2], ['Face Pulls', 2]] }
]), catalog);
const plan = (day: string, entries: HistoryEntry[] = []) => createSession(entries, dayTemplate(catalog, week, day), day, week);
const trainingWeek = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const totals = trainingWeek.map((day) => planProgress(plan(day)).total);
check('strength, core and rest days have distinct targets', totals.join(',') === '3,2,5,2,3,0,0');
for (const day of trainingWeek) {
	const session = plan(day);
	check('full catalog remains available on ' + day, session.length === catalog.length && new Set(session.map(e => e.name)).size === catalog.length);
}
const wed = trainingWeek[2];
const wedPlan = plan(wed).filter(e => e.plannedSets && !e.planOptional);
check('prescriptions survive renames and preserve lift order', wedPlan.map(e => e.name).join('|') === 'Parallel-Bar Dip|Pull Up|Overhead Press');
check('optional work follows the configured days and order', plan(wed).filter(e => e.planOptional).map(e => e.name).join('|') === 'Y-Raises|Face Pulls' && !plan(trainingWeek[1]).some(e => e.planOptional));
check('rest-day catalog preserves accessory order without prescribing sets', plan(trainingWeek[6]).slice(-2).every((e, i) => e.name === ['Y-Raises', 'Face Pulls'][i] && !e.plannedSets));
const setOnWed = (exercise: string, setNumber: number): HistoryEntry => ({
	...seed, exercise, setNumber, occurrenceDate: wed, timestamp: wed + 'T12:00:00Z'
});
const logged = plan(wed, [
	setOnWed('Pull Up', 1), setOnWed('Pull Up', 4), setOnWed('Face Pulls', 1), setOnWed('Bench Press', 1)
]);
check('extra sets and off-plan work do not inflate progress', planProgress(logged).completed === 1);
check('historical sets beyond the template are accessible', !!logged.find(e => e.name === 'Pull Up')?.sets.find(s => s.setNumber === 4 && s.completed));
const carryName = "Farmer's Walk";
const carry = { ...setOnWed(carryName, 1), reps: 1, weight: 14, distanceMeters: 27 };
const dayAfter = plan(trainingWeek[4], [carry]).find(e => e.name === carryName)!;
check('carry defaults retain per-hand load and measured distance', dayAfter.sets[0].weight === 14 && dayAfter.sets[0].reps === 1 && dayAfter.sets[0].distanceMeters === 27 && !dayAfter.sets[0].completed);
const onePress = { ...setOnWed('Overhead Press', 1), reps: 10, weight: 30 };
check('one prescribed set can complete the session for progression', plan(trainingWeek[4], [onePress]).find(e => e.name === 'Overhead Press')!.sets[0].weight > 30);

if (failures === 0) {
	console.log('✓ workout progression and day corrections passed');
} else {
	console.error(`\n✗ progression: ${failures} check(s) failed`);
	process.exit(1);
}
