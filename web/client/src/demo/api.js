// Replaces src/api.js in the online demo
import { call } from './connection';

const remote =
  (name) =>
  (...args) =>
    call(name, ...args);

// There is no password
export const logIn = async () => {};
export const logOut = async () => {};

export const addPrinter = remote('addPrinter');
export const removePrinter = remote('removePrinter');
export const configurePrinter = remote('configurePrinter');
export const startPrinter = remote('startPrinter');
export const stopPrinter = remote('stopPrinter');
export const clearLabels = remote('clearLabels');
export const removeLabel = remote('removeLabel');
export const refill = remote('refill');
export const takeLabel = remote('takeLabel');
export const startPrint = remote('startPrint');
export const getDiagnostics = remote('getDiagnostics');
export const clearDiagnostics = remote('clearDiagnostics');
export const keepData = remote('keepData');
export const startRecording = remote('startRecording');
export const getRecording = remote('getRecording');
export const removeRecording = remote('removeRecording');
export const replay = remote('replay');
export const print = remote('print');
export const check = remote('check');
export const renderPreview = remote('renderPreview');
export const listCommands = remote('listCommands');
export const listFiles = remote('listFiles');
export const draw = remote('draw');
export const place = remote('place');
