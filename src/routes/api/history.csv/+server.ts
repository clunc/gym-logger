import { text } from '@sveltejs/kit';
import type { HistoryEntry } from '$lib/types';
import { readHistory } from '$lib/server/historyStore';
import type { RequestHandler } from './$types';

function toCsv(rows: HistoryEntry[]) {
	const header = 'exercise,setNumber,weight,reps,timestamp,distanceMeters';
	const lines = rows.map((row) =>
		[
			row.exercise,
			row.setNumber.toString(),
			row.weight.toString(),
			row.reps.toString(),
			row.timestamp,
			row.distanceMeters?.toString() ?? ''
		].join(',')
	);

	return [header, ...lines].join('\n');
}

export const GET: RequestHandler = async () => {
	const history = await readHistory();
	return text(toCsv(history), {
		headers: {
			'Content-Type': 'text/csv',
			'Content-Disposition': 'attachment; filename="history.csv"'
		}
	});
};
