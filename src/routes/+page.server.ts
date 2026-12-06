import { env } from '$env/dynamic/private';
import { parseTrainingWeek } from '$lib/trainingPlan';
import { workoutTemplate } from '$lib/workout';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	trainingWeek: env.GYM_TRAINING_WEEK ? parseTrainingWeek(env.GYM_TRAINING_WEEK, workoutTemplate) : null
});
