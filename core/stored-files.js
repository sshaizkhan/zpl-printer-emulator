const { PrinterFiles } = require('./printer-files');

const isFile = (file) =>
  /^[EBA]$/.test(file?.drive) &&
  [file.name, file.extension, file.zpl].every((value) => typeof value === 'string') &&
  file.size >= 0;

/** Keeps what printers have stored on their drives. */
class StoredFiles extends PrinterFiles {
  constructor(folder) {
    super(folder, { what: 'stored files' });
  }

  pack(files) {
    return { files };
  }

  unpack({ files }) {
    return files.filter(isFile);
  }
}

module.exports = { StoredFiles };
