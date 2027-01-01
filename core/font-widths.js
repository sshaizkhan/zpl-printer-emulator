/** How wide the characters of font 0 are, as measured with Labelary. Those of Labelize are up to half a unit off. */
const UNITS = 54.25; // of the width of the font
const CHARACTERS = {
  14: 'ijl',
  15: 'Ift',
  16: ' ./:(),!;[]',
  18: 'r',
  21: 'z',
  23: 's',
  24: 'Jckvxy?',
  25: 'a',
  26: '0123456789#Leo"$*\\',
  27: 'EFTZbdghnpqu_{|}',
  29: 'CSV',
  30: 'ABKPXY',
  31: 'OQ',
  32: 'DGR',
  33: '&HNU',
  36: 'w',
  41: 'Mm',
  44: 'W',
  49: '-+%=@',
  54: '<>',
};
const UNITS_OF = new Map(
  Object.entries(CHARACTERS).flatMap(([units, characters]) => [...characters].map((character) => [character, +units]))
);

/** How far a character of font 0 moves the position of printing, or undefined. size: the width of the font in dots */
function widthInFont0(character, size) {
  const units = UNITS_OF.get(character);
  return units && (units * size) / UNITS;
}

module.exports = { widthInFont0 };
