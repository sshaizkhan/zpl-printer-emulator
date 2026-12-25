/** An error that is answered with its HTTP status and message. */
class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details; // more properties for the answer
  }
}

module.exports = { HttpError };
