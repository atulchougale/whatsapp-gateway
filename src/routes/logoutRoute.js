const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const { getClientId, buildClientCookie } = require("../utils/cookies");

const {
  getSessionIdByClient,
  closeSession,
} = require("../config/sessionManager");

router.post("/logout", async (req, res) => {
  try {
    const clientId = getClientId(req);

    if (!clientId) {
      return res.status(400).json({
        success: false,

        message: "Client is not identified.",
      });
    }

    const sessionId = getSessionIdByClient(clientId);

    if (sessionId) {
      await closeSession(sessionId, { logout: true });

      logger.info(`Client ${clientId} logged out successfully.`);
    }

    res.setHeader("Set-Cookie", buildClientCookie(req, "", 0));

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
