// What is different on the accuracy page, and why. The page is not built if a visible difference has no note,
// or a note has no difference any more.

export const NOTES = {
  font: 'The bitmap fonts `A` to `H` are drawn with a substitute font, which has bolder letters.',
  'font-file': 'The font on a new printer is replaced by a similar one. In one of the two sizes, the text is wider.',
  'font-letter': 'The letters are up to 4 dots higher or lower.',
  'field-block': 'Lines that are centred are up to 7 dots further to the right.',
  'field-hex': 'The characters `_` and `^` have another shape.',
  prefixes: 'The characters `^` and `,` have another shape.',
  'code-93': 'The text below has no boxes for the start and the stop character. The bars are the same.',
  'upc-a': 'The bars of the first and the last digit are not longer than the others. The bars hold the same number.',
  'upc-extension': 'The digits are up to 12 dots higher. The bars are the same.',
  'code-11': 'The text below has no check digits, and no triangles for start and stop. The bars are the same.',
  codabar: 'The text below does not have the letters for start and stop. The bars are the same.',
  plessey: 'The bars at the end are up to 3 dots further to the left.',
  'data-matrix':
    'The pattern is different because the text is encoded in another way. The size and the text are the same.',
  postal: 'The bars are further apart, so the barcode is wider.',
  planet: 'The bars are further apart, so the barcode is wider.',
  symbol: 'The symbols are drawn with a substitute font. They are bolder, and up to 16 dots taller.',
  units: 'Labelary counts 200 dots for an inch, and the emulator 203.',
};

/** Commands that Labelary does not draw. It prints the data as small text instead. */
export const NOT_IN_LABELARY = ['codablock', 'code-49', 'tlc39'];
