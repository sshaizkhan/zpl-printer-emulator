// What is different on the accuracy page, and why. The page is not built if a visible difference has no note,
// or a note has no difference any more.

export const NOTES = {
  font: 'The bitmap fonts `A` to `H` are drawn with substitute fonts. The letters are up to 5 dots higher or lower.',
  'font-file': 'The font on a new printer is replaced by a similar one. The letters are up to 6 dots smaller.',
  'font-letter': 'The letters are up to 4 dots smaller.',
  'field-hex': 'The characters `_` and `^` have another shape.',
  prefixes: 'The characters `^` and `,` have another shape.',
  'data-matrix':
    'The pattern is different because the text is encoded in another way. The size and the text are the same.',
  symbol: 'The symbols are drawn with a substitute font, which has bolder lines.',
  units: 'Labelary counts 200 dots for an inch, and the emulator 203.',
};

/** Commands that Labelary does not draw. It prints the data as small text instead. */
export const NOT_IN_LABELARY = ['codablock', 'code-49', 'tlc39'];
