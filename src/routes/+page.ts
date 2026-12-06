import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ data, url }) => {
	const requested = url.searchParams.get('view');
	const view = data.trainingWeek && requested !== 'all' ? 'day' : 'all';
	if (requested !== view) {
		const target = new URL(url);
		target.searchParams.set('view', view);
		redirect(307, target.pathname + target.search + target.hash);
	}
	return { ...data, view };
};
