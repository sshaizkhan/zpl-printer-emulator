const { createShop } = require('./shop');

const { PORT = 3000, PRINTER_HOST = 'localhost', PRINTER_PORT = 9100 } = process.env;

createShop({ printer: { host: PRINTER_HOST, port: Number(PRINTER_PORT) } }).listen(PORT, () => {
  console.log(`The webshop takes shipments on http://localhost:${PORT}/shipments`);
});
