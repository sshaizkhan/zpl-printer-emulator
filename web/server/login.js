const { createHash, randomBytes, timingSafeEqual } = require('crypto');
const { HttpError } = require('./http-error');

const SESSION_MS = 24 * 60 * 60 * 1000;
const MAX_WRONG = 10; // passwords per address and minute

// Digests have the same length, whatever the password is
const digest = (password) => createHash('sha256').update(password).digest();

/** The password in the header Authorization as a buffer, or undefined. Basic can have any user name. */
function passwordOf({ headers }) {
  const [, scheme, value] = headers.authorization?.match(/^(Bearer|Basic) (.+)$/i) ?? [];
  if (!scheme) return undefined;
  if (scheme.toLowerCase() === 'bearer') return Buffer.from(value, 'latin1'); // the bytes that were sent
  const credentials = Buffer.from(value, 'base64');
  return credentials.subarray(credentials.indexOf(':') + 1);
}

// A cookie is also sent by pages on other ports of this host, and CORS does not apply to WebSockets.
// Pages cannot set X-Forwarded-Host, only a reverse proxy does.
function refuseOtherSites({ headers }) {
  const site = headers.origin?.replace(/^https?:\/\//, '');
  if (!site || site === headers.host || site === headers['x-forwarded-host']) return;
  throw new HttpError(403, 'Requests from other websites are not allowed');
}

/**
 * Decides who may use the server: everybody, unless it has a password.
 * - sessionMs: how long a browser stays logged in
 * - onEnd: called with the session that was logged out or has expired
 */
class Login {
  constructor(password, { sessionMs = SESSION_MS, onEnd }) {
    this.required = !!password;
    this.expected = digest(password ?? '');
    this.sessionMs = sessionMs;
    this.onEnd = onEnd;
    // Browsers send the cookies of a host to all of its ports, so each server needs a name of its own. It cannot be
    // made from the port, because a reverse proxy can change that. Sessions do not survive a restart either.
    this.cookie = `zpl-session-${randomBytes(6).toString('hex')}`;
    this.sessions = new Map(); // token => timer that ends it
    this.wrong = new Map(); // address => wrong passwords in this minute
  }

  /** The session of a request, or undefined. */
  sessionOf(req) {
    const [, session] = req.headers.cookie?.match(new RegExp(`(?:^|; *)${this.cookie}=([\\w-]+)`)) ?? [];
    return this.sessions.has(session) ? session : undefined;
  }

  isLoggedIn(req) {
    return !this.required || !!this.sessionOf(req);
  }

  /** Throws unless the request may use the server. */
  check(req) {
    if (!this.required) return;
    refuseOtherSites(req);
    if (this.isLoggedIn(req)) return;
    const password = passwordOf(req);
    if (!password) throw new HttpError(401, 'A password is needed');
    this.checkPassword(req, password);
  }

  checkPassword({ socket: { remoteAddress } }, password) {
    const wrong = this.wrong.get(remoteAddress) ?? 0;
    // The right password is refused too, or guessing would go on
    if (wrong >= MAX_WRONG) throw new HttpError(429, 'Too many wrong passwords. Try again in a minute');
    if (timingSafeEqual(digest(password), this.expected)) return;
    if (!wrong) setTimeout(() => this.wrong.delete(remoteAddress), 60000).unref();
    this.wrong.set(remoteAddress, wrong + 1);
    throw new HttpError(401, 'Wrong password');
  }

  /** Gives the browser a session if the password is right. All tabs share it, so that it ends for all of them. */
  start(req, res) {
    if (!this.required) throw new HttpError(400, 'This server has no password');
    refuseOtherSites(req);
    if (typeof req.body?.password !== 'string') throw new HttpError(400, 'No password provided');
    this.checkPassword(req, req.body.password);

    const session = this.sessionOf(req) ?? randomBytes(32).toString('base64url');
    clearTimeout(this.sessions.get(session));
    this.sessions.set(session, setTimeout(() => this.end(session), this.sessionMs).unref());
    // Browsers send Origin with every login. Unlike this server, they know whether a proxy adds HTTPS.
    const secure = !!req.headers.origin?.startsWith('https:');
    res.cookie(this.cookie, session, { httpOnly: true, sameSite: 'strict', secure, maxAge: this.sessionMs });
  }

  end(session) {
    clearTimeout(this.sessions.get(session));
    if (this.sessions.delete(session)) this.onEnd(session);
  }

  /** Logs the browser out. */
  stop(req, res) {
    refuseOtherSites(req);
    this.end(this.sessionOf(req));
    res.clearCookie(this.cookie);
  }
}

module.exports = { Login };
