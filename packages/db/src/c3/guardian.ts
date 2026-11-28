/**
 * A guardian's details and the evidence of their consent.
 *
 * The one source file, beside its migration, that names the table `application_guardian`
 * (docs/slices/P0-10.md, decision 12): the slice that creates the table adds its queries here.
 */
import { c3Helper } from './helper.ts';

export const guardian = c3Helper('guardian', 'application_guardian');
