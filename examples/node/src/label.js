const fs = require('fs');
const path = require('path');

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', 'labels', 'shipping-label.zpl'), 'utf8');
const TRACKING_URL = 'https://track.example.com/';

/** The code on every parcel: 17 digits and a check digit (GS1 SSCC-18). */
function createSscc(companyPrefix, serial) {
  const digits = `3${companyPrefix}${String(serial).padStart(16 - companyPrefix.length, '0')}`;
  if (!/^\d{17}$/.test(digits)) throw new RangeError(`No SSCC for prefix ${companyPrefix} and number ${serial}`);
  const sum = [...digits].reduce((total, digit, index) => total + digit * (index % 2 ? 1 : 3), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

// ^ and ~ start a command, and _ starts a character code after ^FH
const escape = (text) => String(text).replace(/[\^~_]/g, (character) => `_${character.charCodeAt(0).toString(16)}`);

const lookUp = (values, name) => name.split('.').reduce((value, key) => value?.[key], values);

/** The ZPL of the label for one parcel. */
function createLabel(values) {
  const all = { ...values, trackingUrl: TRACKING_URL + values.sscc };
  return TEMPLATE.replace(/\{\{([\w.]+)\}\}/g, (_, name) => {
    const value = lookUp(all, name);
    if (value === undefined) throw new TypeError(`The label needs ${name}`);
    return escape(value);
  });
}

module.exports = { createLabel, createSscc };
