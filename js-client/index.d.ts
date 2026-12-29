/// <reference types="node" />

export interface Field {
  /** 'text' or the kind of barcode, e.g. 'code128', 'ean13', 'qrcode' */
  type: string;
  /** Decoded from the ZPL, without check digits that the printer adds */
  data: string;
  /** Position in dots, as in ^FO or ^FT */
  x: number;
  y: number;
}

export interface LabelFilter {
  /** Part of a text on the label */
  text?: string;
  /** The complete data of a barcode on the label */
  barcode?: string;
}

export interface WaitOptions extends LabelFilter {
  /** Milliseconds, 10000 by default and at most 60000 */
  timeout?: number;
}

export interface Comparison {
  match: boolean;
  size: string;
  expectedSize: string;
  /** null when the sizes differ */
  differentPixels: number | null;
  differentPercent: number | null;
  /** PNG with the differences in red, or null when nothing differs or the sizes do */
  diff: Buffer | null;
}

export interface Barcode {
  /** With the names of Field, e.g. 'code128' */
  type: string;
  /** What a scanner returns, with check digits. The application identifiers of GS1 are in parentheses. */
  data: string;
  /** About the left upper corner in the image, in dots */
  x: number;
  y: number;
}

export interface UnreadBarcode {
  type: string;
  /** As in Field */
  data: string;
  /** unsupported: the reader does not know this kind of barcode */
  reason: 'unreadable' | 'unsupported';
}

export interface Scan {
  /** Everything that was read from the image */
  barcodes: Barcode[];
  /** The barcodes of the ZPL that were not read */
  unread: UnreadBarcode[];
}

export interface Label {
  readonly id: string;
  readonly zpl: string;
  readonly fields: Field[];
  readonly texts: string[];
  readonly barcodes: string[];
  readonly png: Buffer;
  /** Inches */
  readonly width: number;
  readonly height: number;
  readonly timestamp: Date;
  /** What a barcode reader finds in the image. fields and barcodes are what the ZPL says. */
  scan(): Promise<Scan>;
  /**
   * Throws unless a barcode reader finds exactly these barcodes in the image, in any order. Each is its data, or
   * { type, data }. A barcode of the ZPL that cannot be read is an error too, unless the reader does not know its kind.
   */
  matchBarcodes(expected: (string | { type?: string; data: string })[]): Promise<void>;
  /** tolerance is the percentage of pixels that may differ, 0 by default */
  compare(png: Uint8Array, options?: { tolerance?: number }): Promise<Comparison>;
  /**
   * Throws unless the label looks like the reference image in file. The reference is created if
   * there is none, except on CI, and replaced if update is true or UPDATE_LABELS is set.
   */
  matchReference(file: string, options?: { tolerance?: number; update?: boolean }): Promise<void>;
}

export interface Problem {
  /** error: not printed or not known, warning: probably not what was meant, info: good to know */
  severity: 'error' | 'warning' | 'info';
  message: string;
  /** Such as '^FO', or null for text that belongs to no command */
  command: string | null;
  /** Both start at 1 */
  line: number;
  column: number;
  /** Offsets in the ZPL */
  start: number;
  end: number;
  /** How many problems are not in the list. Only in the last one, if there are more than 100 */
  omitted?: { error: number; warning: number; info: number };
}

export interface Faults {
  paused?: boolean;
  paperOut?: boolean;
  headOpen?: boolean;
  ribbonOut?: boolean;
  headTooHot?: boolean;
  motorTooHot?: boolean;
  cutterFault?: boolean;
  paperJam?: boolean;
  rewindFault?: boolean;
  /** Milliseconds before the printer handles what it received over TCP, at most 60000. 0 is off. */
  delay?: number;
  /** Take what arrives over TCP, but never answer */
  noReply?: boolean;
  /** Reset each TCP connection after this many bytes. 0 is off. */
  dropAfter?: number;
}

/** See "Settings" in docs/api.md */
export type Settings = Record<string, unknown>;

export class ZplPrinterError extends Error {
  /** HTTP status, if the emulator answered */
  status?: number;
  details?: any;
}

/** One printer of a running emulator: the first one, unless printerId is given. */
export class ZplPrinter {
  /** url is http://127.0.0.1:4000 by default. password is only for an emulator that has one. */
  constructor(url?: string, options?: { printerId?: string; password?: string });
  /** Add a printer with its own port and labels, and start it. Call remove() when done. */
  static create(url?: string, settings?: Settings & { name?: string; password?: string }): Promise<ZplPrinter>;

  readonly url: string;
  readonly printerId?: string;

  /** Wait until the emulator answers. timeout is 30000 ms by default. */
  ready(options?: { timeout?: number }): Promise<this>;
  /** Send ZPL over HTTP. Returns what the printer replied, '' if nothing. */
  print(zpl: string): Promise<string>;
  /** Find mistakes in ZPL without printing it, in the order of the ZPL. */
  check(zpl: string): Promise<Problem[]>;
  /** Remove the printed labels. Labels held by a fault stay. */
  clear(): Promise<void>;
  /** The printed labels, oldest first */
  labels(filter?: LabelFilter): Promise<Label[]>;
  /** Wait until count labels match, and return all that do, oldest first */
  waitForLabels(count: number, options?: WaitOptions): Promise<Label[]>;
  /** Wait until a label matches, and return the newest that does */
  waitForLabel(options?: WaitOptions): Promise<Label>;
  /** How many labels a fault holds, and which */
  status(): Promise<{
    waiting: number;
    heldBy: string[];
    reason: string;
    /** Whether no other label can wait */
    full?: true;
    /** On the roll, if it is not endless */
    labelsLeft?: number;
    /** Whether a copy is being printed. ~JA does not stop it. */
    printing?: boolean;
    /** The ID of the label that waits to be taken */
    presented?: string;
  }>;
  /** Set or clear faults. Faults that are not named stay as they are. */
  setFaults(faults: Faults): Promise<void>;
  /** Clear every fault. Labels that were held are printed. */
  clearFaults(): Promise<void>;
  /** The settings, including the TCP port */
  config(): Promise<Settings & { port: string }>;
  /** Change settings. Returns all of them. */
  configure(settings: Settings): Promise<Settings & { port: string }>;
  /** Accept connections on the TCP port */
  start(): Promise<void>;
  /** Refuse connections, as if the printer were switched off */
  stop(): Promise<void>;
  /** Remove a printer that was made with create() */
  remove(): Promise<void>;
}
