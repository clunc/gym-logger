// Zero-config regression test for progression. Run with: npm test
import { computeProgression, createSession, resolveWorkoutTemplate, restSeconds } from './workout.ts';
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
const r0 = computeProgression(lift('Ab Rollout', 0), history('Ab Rollout', 0, 12), TODAY);
check(
	'0 kg at upper reps increases by one loadable increment (not stuck at 0)',
	r0.progression.action === 'increase' && r0.progression.suggestedWeight === WEIGHT_INCREMENT_KG,
	JSON.stringify(r0.progression)
);

// Normal load gets the ~2% step.
const r100 = computeProgression(lift('Bench Press', 100), history('Bench Press', 100, 8), TODAY);
check(
	'100 kg at the rep target uses the ~2% step (→ 102)',
	r100.progression.action === 'increase' && r100.progression.suggestedWeight === 102,
	JSON.stringify(r100.progression)
);

// Mid reps: no change.
const rHold = computeProgression(lift('Bench Press', 100), history('Bench Press', 100, 6), TODAY);
check('mid-range reps hold the weight', rHold.progression.action === 'maintain', JSON.stringify(rHold.progression));

// Double progression across several sessions: [date, weight, reps per set].
const sessions = (exercise: string, rows: [string, number, number[]][]): HistoryEntry[] =>
	rows.flatMap(([date, weight, reps]) =>
		reps.map((r, i) => ({
			type: 'workout' as const,
			exercise,
			setNumber: i + 1,
			weight,
			reps: r,
			occurrenceDate: date,
			timestamp: `${date}T18:00:00.000Z`
		}))
	);
const decide = (rows: [string, number, number[]][], name = 'Squats') =>
	computeProgression(lift(name, 80), sessions(name, rows), TODAY).progression;

const squat819 = decide([['2026-06-22', 90, [8, 6, 5]]]);
check('fatigue within the range holds (90 × 8/6/5 = 19 of 22)', squat819.action === 'maintain', JSON.stringify(squat819));

const squat22 = decide([['2026-06-22', 90, [8, 7, 7]]]);
check('total of 22 with every set in range goes up 2% (90 → 92)',
	squat22.action === 'increase' && squat22.suggestedWeight === 92, JSON.stringify(squat22));

const bigFirstSet = decide([['2026-06-22', 90, [10, 6, 6]]]);
check('reps above the top do not count toward the step up (10/6/6 = 20 capped, not 22)',
	bigFirstSet.action === 'maintain', JSON.stringify(bigFirstSet));

const cappedEnough = decide([['2026-06-22', 90, [10, 8, 6]]]);
check('capped total still reaches the target (10/8/6 → 8+8+6 = 22)',
	cappedEnough.action === 'increase' && cappedEnough.suggestedWeight === 92, JSON.stringify(cappedEnough));

check('compound lifts rest 3 min, accessories 90 s',
	restSeconds('Squats') === 180 && restSeconds('Chin Up') === 180 && restSeconds('Face Pulls') === 90);

const lowSet = decide([['2026-06-22', 90, [9, 9, 4]]]);
check('a set below the range blocks the step up', lowSet.action === 'maintain', JSON.stringify(lowSet));

const tooHeavy = decide([['2026-06-15', 90, [7, 5, 4]], ['2026-06-22', 90, [6, 5, 4]]]);
check('a set below the range twice in a row goes down 2% (90 → 88)',
	tooHeavy.action === 'decrease' && tooHeavy.suggestedWeight === 88, JSON.stringify(tooHeavy));

const plateau = decide([
	['2026-06-01', 90, [8, 6, 5]],
	['2026-06-08', 90, [7, 6, 5]],
	['2026-06-15', 90, [8, 6, 5]],
	['2026-06-22', 90, [7, 6, 6]]
]);
check('3 sessions without a new best total over 2+ weeks goes down 1% (90 → 89)',
	plateau.action === 'decrease' && plateau.suggestedWeight === 89, JSON.stringify(plateau));

const twiceWeekly = decide([
	['2026-06-15', 90, [8, 6, 5]],
	['2026-06-17', 90, [7, 6, 5]],
	['2026-06-19', 90, [8, 6, 5]],
	['2026-06-22', 90, [7, 6, 6]]
]);
check('a lift trained often is not cut before 2 weeks without progress', twiceWeekly.action === 'maintain', JSON.stringify(twiceWeekly));

const guard = decide([
	['2026-05-04', 89, [8, 7, 8]],
	['2026-05-11', 91, [7, 6, 5]],
	['2026-06-22', 89, [8, 7, 7]]
]);
check('after stepping down, 22 reps does not beat the earlier 23 at that weight → hold',
	guard.action === 'maintain' && /23/.test(guard.message), JSON.stringify(guard));

const repeat = decide([
	['2026-05-04', 91, [7, 6, 5]],
	['2026-06-01', 90, [8, 6, 5]],
	['2026-06-08', 90, [7, 6, 5]],
	['2026-06-15', 90, [7, 6, 5]],
	['2026-06-22', 90, [7, 6, 6]]
]);
check('a second plateau after stepping down holds instead of cutting again', repeat.action === 'maintain', JSON.stringify(repeat));

const pullUp = decide([['2026-06-15', 0, [7, 5, 4]], ['2026-06-22', 0, [6, 5, 4]]], 'Chin Up');
check('bodyweight sets below the range never go below 0 kg', pullUp.action !== 'decrease', JSON.stringify(pullUp));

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
