/**
 * Staff notes on an application.
 *
 * The one source file, beside its migration, that names the table `application_note`
 * (docs/slices/P0-10.md, decision 12): the slice that creates the table adds its queries here.
 */
import { c3Helper } from './helper.ts';

export const note = c3Helper('note', 'application_note');
