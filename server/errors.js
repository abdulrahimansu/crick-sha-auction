'use strict';

/** An error that maps straight to an HTTP status and a message the browser shows to the user. */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const notFound = (message) => new HttpError(404, message);
// 409 is what the .NET app returned for every rule violation ("InvalidOperationException").
const conflict = (message) => new HttpError(409, message);
const forbidden = (message = 'Your access link does not allow this action.') => new HttpError(403, message);

/** Throws a rule violation (HTTP 409) with the given message when the condition is false. */
function need(condition, message) {
  if (!condition) throw conflict(message);
}

module.exports = { HttpError, notFound, conflict, forbidden, need };
