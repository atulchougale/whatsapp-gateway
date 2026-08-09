const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const {
  getSessionIdByClient,
  closeSession,
} = require("../config/sessionManager");

function parseCookies(cookieHeader = "") {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((v) => v.trim())
      .filter(Boolean)
      .map((v) => {
        const index = v.indexOf("=");

        return [
          decodeURIComponent(v.slice(0, index)),
          decodeURIComponent(v.slice(index + 1)),
        ];
      }),
  );
}

router.post("/logout", async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie || "");

    const clientId = cookies.clientId;

    if (!clientId) {
      return res.status(400).json({
        success: false,

        message: "Client is not identified.",
      });
    }

    const sessionId = getSessionIdByClient(clientId);

    if (sessionId) {
      await closeSession(sessionId);

      logger.info(`Client ${clientId} logged out successfully.`);
    }

    res.setHeader(
      "Set-Cookie",
      "clientId=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
    );

    return res.status(200).json({
      success: true,

      message: "Logged out successfully.",
    });
  } catch (error) {
    logger.error("Logout failed.", error);

    return res.status(500).json({
      success: false,

      message: "Logout failed.",
    });
  }
});

module.exports = router;
