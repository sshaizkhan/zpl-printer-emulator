// Client of the HTTP API, see docs/api.md
import { LABELS_PER_ROLL } from '@core/roll.js';

async function request(method, path, body, type = 'application/json') {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': type },
      body: type === 'application/json' ? JSON.stringify(body) : body,
    });
  } catch {
    throw new Error('Could not reach the server');
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error || `Server error (${response.status})`);
  return answer;
}

/** Whether the server has a password, and whether this browser is logged in: { required, loggedIn } */
export const getLogin = () => request('GET', '/login');
export const logIn = (password) => request('POST', '/login', { password });
export const logOut = () => request('POST', '/logout');

const printerPath = (printerId) => `/printers/${encodeURIComponent(printerId)}`;

/** Add a printer with a roll of paper. Programs that add one get an endless roll. */
export const addPrinter = async () => {
  const { printer } = await request('POST', '/printers', {});
  await refill(printer.id, LABELS_PER_ROLL);
  return printer;
};
export const removePrinter = (printerId) => request('DELETE', printerPath(printerId));
export const configurePrinter = (printerId, changes) => request('POST', `${printerPath(printerId)}/config`, changes);
export const startPrinter = (printerId) => request('POST', `${printerPath(printerId)}/tcp/start`);
export const stopPrinter = (printerId) => request('POST', `${printerPath(printerId)}/tcp/stop`);
export const clearLabels = (printerId) => request('DELETE', `${printerPath(printerId)}/labels`);
export const removeLabel = ({ printerId, id }) => request('DELETE', `${printerPath(printerId)}/labels/${id}`);

/** A new roll of paper. null is an endless one, and no number one of the same size as before. */
export const refill = (printerId, labels) => request('POST', `${printerPath(printerId)}/roll`, { labels });
/** Take the label that peels off. */
export const takeLabel = (printerId, labelId) => request('POST', `${printerPath(printerId)}/label-taken`, { labelId });
/** The start signal of an applicator. */
export const startPrint = (printerId) => request('POST', `${printerPath(printerId)}/start-print`);

/** What happened after an event: { data, recording, events }. */
export const getDiagnostics = (printerId, after) =>
  request('GET', `${printerPath(printerId)}/diagnostics?after=${after}`);
export const clearDiagnostics = (printerId) => request('DELETE', `${printerPath(printerId)}/diagnostics`);
/** Whether to keep received data and replies from now on. */
export const keepData = (printerId, data) => request('POST', `${printerPath(printerId)}/diagnostics`, { data });
export const startRecording = (printerId, data) => request('POST', `${printerPath(printerId)}/recording`, { data });
export const getRecording = (printerId) => request('GET', `${printerPath(printerId)}/recording`);
export const removeRecording = (printerId) => request('DELETE', `${printerPath(printerId)}/recording`);
/** Do what was recorded with a new printer. Resolves to { match, mismatch, events }. */
export const replay = (recording) => request('POST', '/replay', recording);

/** Print ZPL. Resolves to the printer's reply, '' if there is none. */
export const print = async (printerId, zpl) =>
  (await request('POST', `${printerPath(printerId)}/print`, zpl, 'text/plain')).response;

/** Find mistakes in ZPL without printing it. */
export const check = async (printerId, zpl) =>
  (await request('POST', `${printerPath(printerId)}/check`, zpl, 'text/plain')).problems;

/** Render ZPL without printing it. Resolves to an image URL. */
export const renderPreview = async (zpl, { density, width, height, unit }) =>
  (await request('POST', '/render-preview', { zpl, density, width, height, unit })).image;

/** The commands of ZPL: [{ name, label, parameters: [{ name, expected }] }]. */
export const listCommands = () => request('GET', '/commands');

/** The files that a printer has stored: [{ name: 'E:LOGO.GRF', size }]. */
export const listFiles = (printerId) => request('GET', `${printerPath(printerId)}/files`);

/** Draw labels with one field each, see core/pieces.js. width and height are the size of the label in dots. */
export const draw = async (printerId, zpl, { width, height }) =>
  (await request('POST', `${printerPath(printerId)}/draw`, { zpl, width, height })).pieces;

/** A label with the coordinates that each ^FT leaves out. width and height are its size in dots. */
export const place = async (printerId, zpl, { width, height }) =>
  (await request('POST', `${printerPath(printerId)}/place`, { zpl, width, height })).zpl;
