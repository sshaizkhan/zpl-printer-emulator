/**
 * What a printer tells with its event trace, for a timeline and for recordings. Each is { type, ... }:
 *
 * - started, stopped                         the TCP server
 * - connected, disconnected                  { connection }, a number
 * - ended { connection }                     the client has finished sending, while some of its data is not handled yet
 * - received { connection, bytes, data }     as it arrives, before it is known where a job ends. Without a connection,
 *                                            it did not come over TCP, and is a job by itself: { job, bytes, data }
 * - job { job, connection, bytes }           the printer starts to handle what it has received
 * - command { job, command, message }        answered is false for a command that asks something and gets no answer
 * - reply { job, connection, bytes, data, result }
 *     result: "sending", "returned" (not over TCP), "suppressed" (tcpNoReply) or "not connected" any more
 * - reply-sent { connection, bytes, error }  the operating system has taken it, or why not. The client may still miss it
 * - dropped { connection, bytes, reason, waiting }    the printer has reset the connection
 *     reason: "tcpDropAfter", with that limit in bytes, or "full", with how many bytes are lost for sure
 *     waiting: with "full", how many bytes are still on the way. Their complete labels are printed if they fit then
 * - queued { job, label, copies, bytes }     label is a number, for all copies
 * - rendered { job, ms, error }              not for a copy that looks like the one before it
 * - printed { job, label, copy, id, waited, took, zpl, image, width, height }   waited and took are in milliseconds
 * - cancelled { copies, active }             by ~JA: how many copies do not start any more, and { label, copy } of the one
 *                                            that still comes out
 * - error { job, label, copy, isPrinted, message }   what could not be printed. Only with a label and copy if it was one,
 *                                            and with isPrinted if that is printed, but without a barcode
 * - not-saved { job, label, copy, message }  why a printed copy was not saved to disk
 * - status { waiting, heldBy, ... }          what stops the printer, or that it goes on
 * - settings { by, changes }                 by: "user", "printer" or "scenario"
 * - zpl-settings { settings }               what ZPL has set for later labels is as before again, see zplSettings of the printer
 * - roll { labels, left }, label-taken { id }, start-print, scenario { scenario }, scenario-cancelled
 */
const defaults = require('./defaults');

// Those that change by themselves, belong to the computer, or have events of their own
const UNTRACED = ['isOn', 'rollSize', 'labelsLeft', 'saveLabels', 'filetype', 'path', 'counter'];
const SETTINGS = Object.keys(defaults).filter((key) => !UNTRACED.includes(key));

const pickSettings = (configs) => Object.fromEntries(SETTINGS.map((key) => [key, configs[key] ?? defaults[key]]));

/** Without the values of ! U1 setvar, which can be passwords, and without the data of a label. */
function commandName(command) {
  const [name] = /^! U1\s+\w+\s+"[^"]*"|^~HQ[A-Z]*|^[\^~]\w{2}/i.exec(command) ?? [];
  return name ?? 'Other text';
}

module.exports = { SETTINGS, commandName, pickSettings };
