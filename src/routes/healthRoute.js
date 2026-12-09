const crypto = require("crypto");
const express = require("express");

const router = express.Router();

const { getAllSessions } = require("../config/sessionManager");

/*
 --------------------------------------------------------------------------
 GET : /api/health
 --------------------------------------------------------------------------
 Public:  gateway status and session counts only.

 Admin:   per-session details (phone numbers, status, masked token) are
          added only when the request carries
              x-admin-key: <ADMIN_API_KEY>
          and ADMIN_API_KEY is set in the environment.

 Client ids and full tokens are never returned.
 --------------------------------------------------------------------------
 */

function isAdmin(req) {
  const expected = process.env.ADMIN_API_KEY || "";
  const provided = req.headers["x-admin-key"] || "";

  if (!expected || typeof provided !== "string") {
    return false;
  }

  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(provided).digest();

  return crypto.timingSafeEqual(a, b);
}

router.get("/health", (req, res) => {
  const sessions = getAllSessions();

  const countBy = (status) => sessions.filter((s) => s.status === status).length;

  const summary = {
    total: sessions.length,
    connected: countBy("connected"),
    qr: countBy("qr"),
    connecting: countBy("connecting"),
    reconnecting: countBy("reconnecting"),
    disconnected: countBy("disconnected"),
    loggedOut: countBy("logged_out"),
  };

  const body = {
    success: true,
    application: "WhatsApp Gateway",
    status: "running",
    timestamp: new Date().toISOString(),
    summary,
  };

  if (isAdmin(req)) {
    body.sessions = sessions.map((session) => ({
      sessionId: session.sessionId,
      phoneNumber: session.phoneNumber,
      displayName: session.displayName,
      status: session.status,
      connected: session.connected,
      qrAvailable: session.qrAvailable,
      reconnectAttempts: session.reconnectAttempts,
      qrGeneratedAt: session.qrGeneratedAt,
      gatewayToken: session.gatewayToken
        ? `${session.gatewayToken.substring(0, 13)}...`
        : null,
    }));
  }

  return res.status(200).json(body);
});

module.exports = router;
