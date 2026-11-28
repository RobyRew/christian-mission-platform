/**
 * What an applicant's pastor wrote.
 *
 * The one source file, beside its migration, that names the table `application_pastor`
 * (docs/slices/P0-10.md, decision 12): the slice that creates the table adds its queries here.
 */
import { c3Helper } from './helper.ts';

export const pastor = c3Helper('pastor', 'application_pastor');
