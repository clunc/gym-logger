import type { HistoryEntry } from './types';

export function localDay(date = new Date()): string {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

export function validDay(day: string): boolean {
	return /^\d{4}-\d{2}-\d{2}$/.test(day) && localDay(new Date(day + 'T12:00:00')) === day;
}

export function shiftDay(day: string, delta: number): string {
	const date = new Date(day + 'T12:00:00');
	date.setDate(date.getDate() + delta);
	return localDay(date);
}

export function entryDay(entry: HistoryEntry): string {
	return entry.occurrenceDate ?? localDay(new Date(entry.timestamp));
}

export function entryTimes(day: string, now = new Date()) {
	const recordedAt = now.toISOString();
	if (day === localDay(now)) return { occurrenceDate: day, timestamp: recordedAt };
	const credited = new Date(day + 'T12:00:00');
	credited.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
	return { occurrenceDate: day, timestamp: credited.toISOString(), recordedAt };
}
