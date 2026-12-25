/**
 * The part of a name that was typed, to be drawn heavier than the rest (docs/slices/P1-22.md, 3.2; drawings
 * frame/search): "nor" in Nora and in Eleanor, "sofia" in Sofía. The words come folded (`searchWords`).
 */
import { foldText } from '@platform/db/search';

/** A piece of a name, and whether it was typed. */
export interface Piece {
  text: string;
  typed: boolean;
}

/** The letters of `text` folded one by one, each with its place in the text; an accent alone folds to nothing. */
function lettersOf(text: string): { letter: string; from: number; to: number }[] {
  const letters: { letter: string; from: number; to: number }[] = [];
  let at = 0;
  for (const point of text) {
    const to = at + point.length;
    const folded = /\s/.test(point) ? ' ' : foldText(point);
    if (folded !== '') letters.push({ letter: folded, from: at, to });
    else {
      // The accent belongs to the letter before it, which is marked with it.
      const before = letters.at(-1);
      if (before !== undefined) before.to = to;
    }
    at = to;
  }
  return letters;
}

/** The name in pieces: where each word stands, at the start of a word of the name before anywhere else in it. */
export function piecesOf(name: string, words: readonly string[]): Piece[] {
  const letters = lettersOf(name);
  // A letter may fold to two; `places` leads from the folded text back to the letter.
  const places: number[] = [];
  let folded = '';
  letters.forEach(({ letter }, index) => {
    folded += letter;
    while (places.length < folded.length) places.push(index);
  });
  const typed = new Array<boolean>(name.length).fill(false);
  for (const word of words) {
    if (word === '') continue;
    const start = ` ${folded}`.indexOf(` ${word}`);
    const found = start === -1 ? folded.indexOf(word) : start;
    if (found === -1) continue;
    const first = letters[places[found] ?? 0];
    const last = letters[places[found + word.length - 1] ?? 0];
    if (first === undefined || last === undefined) continue;
    typed.fill(true, first.from, last.to);
  }
  const pieces: Piece[] = [];
  for (const [index, is] of typed.entries()) {
    const piece = pieces.at(-1);
    if (piece?.typed === is) piece.text += name.charAt(index);
    else pieces.push({ text: name.charAt(index), typed: is });
  }
  return pieces;
}
