/**
 * Answers to the questions of a form that are marked sensitive.
 *
 * The one source file, beside its migration, that names the table `application_sensitive_answer`
 * (docs/slices/P0-10.md, decision 12): the slice that creates the table adds its queries here.
 */
import { c3Helper } from './helper.ts';

export const sensitiveAnswer = c3Helper('sensitive_answer', 'application_sensitive_answer');
