import { json } from '@sveltejs/kit';
import {
	appendHistory,
	deleteHistoryEntry,
	readExerciseNames,
	readHistory,
	SetConflict
} from '$lib/server/historyStore';
import { resolveWorkoutTemplate } from '$lib/workout';
import type { RequestHandler } from './$types';
import type { HistoryEntry } from '$lib/types';

import { validDay } from '$lib/workoutDay';

const isValidEntry = (entry: unknown): entry is HistoryEntry => {
	if (!entry || typeof entry !== 'object') return false;

	const candidate = entry as Record<string, unknown>;
	const type = candidate.type;
	const isValidType =
		type === undefined || type === 'workout' || type === 'sick' || type === 'vacation';

	return (
		isValidType &&
		typeof candidate.exercise === 'string' &&
		typeof candidate.setNumber === 'number' &&
		typeof candidate.weight === 'number' &&
		typeof candidate.reps === 'number' &&
		(candidate.distanceMeters === undefined || (typeof candidate.distanceMeters === 'number' &&
			Number.isSafeInteger(candidate.distanceMeters) && candidate.distanceMeters > 0 && candidate.reps === 1)) &&
		typeof candidate.timestamp === 'string' && Number.isFinite(Date.parse(candidate.timestamp)) &&
		(candidate.occurrenceDate === undefined || (typeof candidate.occurrenceDate === 'string' && validDay(candidate.occurrenceDate))) &&
		(candidate.recordedAt === undefined || (typeof candidate.recordedAt === 'string' && Number.isFinite(Date.parse(candidate.recordedAt))))
	);
};

export const GET: RequestHandler = async () => {
	const [history, exerciseNames] = await Promise.all([readHistory(), readExerciseNames()]);
	const template = resolveWorkoutTemplate(exerciseNames);
	return json({ history, template });
};

export const PUT: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const entries = (body as { entries?: unknown })?.entries;

	if (!Array.isArray(entries) || !entries.every(isValidEntry)) {
		return json({ error: 'Invalid entries payload' }, { status: 400 });
	}

	try {
		await appendHistory(entries);
	} catch (error) {
		if (error instanceof SetConflict) return json({ error: error.message }, { status: 409 });
		throw error;
	}
	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const entry = (body as { entry?: unknown })?.entry;

	if (
		!entry ||
		typeof entry !== 'object' ||
		typeof (entry as Record<string, unknown>).exercise !== 'string' ||
		typeof (entry as Record<string, unknown>).timestamp !== 'string' ||
		typeof (entry as Record<string, unknown>).setNumber !== 'number'
	) {
		return json({ error: 'Invalid delete payload' }, { status: 400 });
	}

	const { exercise, setNumber, timestamp } = entry as {
		exercise: string;
		setNumber: number;
		timestamp: string;
	};

	if (!Number.isFinite(Date.parse(timestamp))) return json({ error: 'Invalid timestamp' }, { status: 400 });

	const deleted = await deleteHistoryEntry({ exercise, setNumber, timestamp });
	return json({ ok: true, deleted });
};
