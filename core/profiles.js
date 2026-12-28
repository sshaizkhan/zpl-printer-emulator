/**
 * Named sets of settings and behaviour, see profiles.json:
 * - settings: what the printer is changed to when the profile is chosen. Settings can still be changed later.
 * - silent: commands that the printer does not answer while it is held for one of these reasons, see faults.js
 * - verified: whether somebody has compared it with a real printer. source tells where it comes from.
 */
const { heldBy, reasonsOf } = require('./faults');
const profiles = require('./profiles.json');

const findProfile = (id) => profiles.find((profile) => profile.id === id);

/** Whether the profile of the printer leaves this command without an answer now. */
function isSilent(command, configs) {
  const reasons = findProfile(configs.profile)?.silent[command] ?? [];
  return reasonsOf(heldBy(configs)).some((reason) => reasons.includes(reason));
}

module.exports = { findProfile, isSilent, profiles };
