/**
 * The names and the ids of the page where a survey is answered (docs/slices/P3-07.md, SUR-02): a question's control, under
 * the name the engine reads a form by (`q.<key>`), its hint and its fault, and the note of a day.
 */
import { idsOf } from '../apply/one/words.ts';

export function answerField(key: string): {
  name: string;
  id: string;
  help: string;
  error: string;
} {
  const name = `q.${key}`;
  return { name, ...idsOf(name) };
}

/** The control of a field at fault, where the line of the refusal leads. */
export function faultyField(field: string): string | undefined {
  return field.startsWith('day.') ? noteField(field.slice(4)).id : undefined;
}

/** The note of a day, `YYYY-MM-DD`. */
export function noteField(day: string): { name: string; id: string; error: string } {
  return { name: `day.${day}`, id: `day-${day}`, error: `day-${day}-fault` };
}
