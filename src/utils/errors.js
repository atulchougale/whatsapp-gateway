/*
 --------------------------------------------------------------------------
 GatewayError
 --------------------------------------------------------------------------
 An error that carries the HTTP status code the API should answer with.
 Routes use `statusCode` to pick the response status; any other error is
 treated as an internal (500) error and its message is not exposed.
 --------------------------------------------------------------------------
 */

class GatewayError extends Error {
  constructor(message, statusCode = 500) {
    super(message);

    this.name = "GatewayError";
    this.statusCode = statusCode;
  }
}

module.exports = { GatewayError };
