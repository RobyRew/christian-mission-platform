/**
 * Medical details of an applicant.
 *
 * The one source file, beside its migration, that names the table `application_medical`
 * (docs/slices/P0-10.md, decision 12): the slice that creates the table adds its queries here.
 */
import { c3Helper } from './helper.ts';

export const medical = c3Helper('medical', 'application_medical');
