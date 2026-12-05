// Zero-config regression test for progression. Run with: npm test
import { computeProgression, createSession } from './workout.ts';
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

if (failures === 0) {
	console.log('✓ workout progression and day corrections passed');
} else {
	console.error(`\n✗ progression: ${failures} check(s) failed`);
	process.exit(1);
}
