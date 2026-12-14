/** The part of `subset-font` this package uses. The module ships no declarations of its own. */
declare module 'subset-font' {
  interface Options {
    targetFormat?: 'sfnt' | 'woff' | 'woff2';
    /** Records of the name table to keep besides the ones the subsetter keeps by itself. */
    preserveNameIds?: number[];
    /** Four-letter tags of the layout features to keep. Left out, every feature is kept. */
    keepFeatures?: string[];
    /** Axes of a variable font pinned at a value, which makes a static instance (docs/slices/P4-09.md). */
    variationAxes?: Record<string, number>;
  }
  function subsetFont(font: Uint8Array, text: string, options?: Options): Promise<Buffer>;
  export = subsetFont;
}
