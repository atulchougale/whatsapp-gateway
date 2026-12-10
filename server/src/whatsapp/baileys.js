/*
 Single entry point to Baileys, so tests can replace the socket factory
 and never open a real WhatsApp connection.
*/
let lib = null;
let socketFactory = null;

function getLib() {
  if (!lib) {
    // eslint-disable-next-line global-require
    lib = require("@whiskeysockets/baileys");
  }
  return lib;
}

function makeSocket(options) {
  if (socketFactory) return socketFactory(options);
  const l = getLib();
  return (l.makeWASocket || l.default)(options);
}

function setSocketFactory(fn) {
  socketFactory = fn;
}

function isFake() {
  return !!socketFactory;
}

module.exports = { getLib, makeSocket, setSocketFactory, isFake };
