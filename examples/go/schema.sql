CREATE TABLE IF NOT EXISTS shipments (
  id TEXT PRIMARY KEY,
  request TEXT NOT NULL -- what the ERP sent, to recognize the same shipment with other content
);

-- The next number for an SSCC. It only goes up, so that no code is ever used twice.
CREATE TABLE IF NOT EXISTS serials (next INTEGER NOT NULL CHECK (next <= 1000000000)); -- it has 9 digits
INSERT INTO serials SELECT 5001 WHERE NOT EXISTS (SELECT 1 FROM serials);

-- One label for one pallet
CREATE TABLE IF NOT EXISTS jobs (
  number INTEGER PRIMARY KEY, -- the order of printing
  id TEXT NOT NULL UNIQUE,
  shipment TEXT NOT NULL REFERENCES shipments (id),
  sscc TEXT NOT NULL UNIQUE,
  zpl TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'sending', 'accepted', 'printed', 'uncertain')),
  reason TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0 -- how often it was sent
);
