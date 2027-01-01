/** What the emulator does with the commands that it knows. Those that are not listed here are ignored, as in README.md. */
const EMULATED = new Set(
  `^A ^A@ ^B0 ^B1 ^B2 ^B3 ^B4 ^B5 ^B7 ^B8 ^B9 ^BA ^BB ^BC ^BD ^BE ^BF ^BI ^BJ ^BK ^BL ^BM ^BO ^BP ^BQ ^BR ^BS ^BT ^BU ^BX
  ^BY ^BZ ^CC ^CD ^CF ^CI ^CT ^CW ^DF ^EG ^FB ^FC ^FD ^FE ^FH ^FM ^FN ^FO ^FP ^FR ^FS ^FT ^FV ^FW ^FX ^GB ^GC ^GD ^GE ^GF
  ^GS ^HH ^HW ^ID ^IL ^IM ^IS ^JB ^JM ^JU ^LH ^LL ^LR ^LS ^LT ^MM ^MN ^MU ^PA ^PM ^PO ^PQ ^PR ^PW ^SF ^SN ^TB ^XA ^XF ^XG
  ^XZ ~CC ~CD ~CT ~DG ~DU ~DY ~EG ~HI ~HM ~HQ ~HS ~JA ~JR ~PP ~PS ~WC ~WD`.split(/\s+/)
);

/** Where it differs from a printer. */
const LIMITS = {
  '^A': 'Text uses substitute fonts, so its width can differ from a printer',
  '^A@': 'Only fonts that the ZPL stores before it are used. Otherwise, another one is printed',
  '^BD': 'The modes 5 and 6 are drawn as mode 4, which scanners read the same',
  '^BF': 'Mode 0 with 6 to 8 digits is drawn as mode 1, which is a little higher',
  '^FM': 'Only the first position is used. Long data is not divided over several symbols',
  '^LL': 'It counts on continuous paper (^MNN) or with Y as its second parameter. Otherwise, the paper has the length',
  '^PQ': 'At most 1000 copies are printed',
  '~WC': 'The answer is a fixed sample',
  '~WD': 'The answer is a fixed sample',
};

module.exports = { EMULATED, LIMITS };
