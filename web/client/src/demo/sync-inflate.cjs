// Replaces a file of pngjs that needs the inner workings of zlib in Node.js
const { inflateSync } = require('./node.js');

module.exports = (data) => inflateSync(data);
