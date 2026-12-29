/** An error that is answered with its HTTP status and message. */
class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details; // more properties for the answer
  }
}

/** Runs a function that throws when what the client has sent is not valid. */
function refuseInvalid(parse) {
  try {
    return parse();
  } catch (err) {
    throw new HttpError(400, err.message);
  }
}

module.exports = { HttpError, refuseInvalid };
