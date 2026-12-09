const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const { getClientId } = require("../utils/cookies");

const {
  ensureSessionRunning,
  sessionExists,
  getSession,
  getSessionStatus,
  getQRAsDataURL,
  getGatewayToken,
} = require("../config/sessionManager");

router.get("/session/:sessionId", async (req, res) => {
  try {
    const { sessionId } = req.params;

    // Only the browser that created the session (same clientId cookie) may
    // see it: this page shows the gateway token. Anyone else gets the same
    // "not found" page, so session ids cannot be probed.
    const clientId = getClientId(req);

    const owned =
      sessionExists(sessionId) &&
      clientId !== null &&
      getSession(sessionId)?.clientId === clientId;

    if (!owned) {
      return res.status(404).send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>WhatsApp Gateway</title>
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        height: 100vh;
                        margin: 0;
                        background: #f0f2f5;
                    }
                    .card {
                        background: #fff;
                        padding: 40px;
                        border-radius: 12px;
                        box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                        text-align: center;
                        max-width: 420px;
                    }
                    h2 { color: #e53935; }
                    p { color: #555; }
                </style>
            </head>
            <body>
                <div class="card">
                    <h2>Invalid Session</h2>
                    <p>The requested session was not found.</p>
                </div>
            </body>
            </html>
        `);
    }

    // A session that logged out or gave up reconnecting gets restarted here,
    // so the page shows a new QR instead of waiting forever.
    await ensureSessionRunning(sessionId);

    const session = getSession(sessionId);

    if (session?.isConnected) {
      const token = getGatewayToken(sessionId);

      return res.status(200).send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>WhatsApp Gateway</title>
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        height: 100vh;
                        margin: 0;
                        background: #f0f2f5;
                    }
                    .card {
                        background: #fff;
                        padding: 40px;
                        border-radius: 12px;
                        box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                        text-align: center;
                        max-width: 560px;
                        width: 100%;
                    }
                    h2 {
                        color: #25D366;
                        margin-bottom: 10px;
                    }
                    p {
                        color: #555;
                    }
                    .token-box {
                        margin-top: 20px;
                        background: #f7f7f7;
                        border: 1px solid #ddd;
                        border-radius: 8px;
                        padding: 15px;
                        font-family: monospace;
                        font-size: 14px;
                        word-break: break-all;
                        text-align: left;
                    }
                    .btn {
                        margin-top: 20px;
                        display: inline-block;
                        padding: 12px 20px;
                        border: none;
                        border-radius: 8px;
                        cursor: pointer;
                        font-size: 15px;
                    }
                    .copy-btn {
                        background: #1976D2;
                        color: #fff;
                        margin-right: 10px;
                    }
                    .logout-btn {
                        background: #d32f2f;
                        color: #fff;
                    }
                </style>
            </head>
            <body>
                <div class="card">
                    <h2>WhatsApp Connected</h2>
                    <p>This WhatsApp account has been connected successfully.</p>
                    <p><strong>Phone:</strong> ${session.phoneNumber || "Unknown"}</p>
                    <p><strong>Gateway Token</strong></p>
                    <div class="token-box" id="gatewayToken">
                        ${token || "Token not available"}
                    </div>
                    <button class="btn copy-btn" onclick="copyToken()">
                        Copy Token
                    </button>
                    <button class="btn logout-btn" onclick="logout()">
                        Logout
                    </button>
                </div>

                <script>
                    async function copyToken() {
                        const token = document.getElementById("gatewayToken").innerText;
                        await navigator.clipboard.writeText(token);
                        alert("Gateway token copied successfully.");
                    }

                    async function logout() {
                        await fetch("/api/logout", {
                            method: "POST"
                        });

                        window.location.href = "/";
                    }
                </script>
            </body>
            </html>
        `);
    }

    const qrDataURL = await getQRAsDataURL(sessionId);

    if (!qrDataURL) {
      return res.status(200).send(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>WhatsApp Gateway</title>
                <meta name="viewport" content="width=device-width, initial-scale=1">
                <meta http-equiv="refresh" content="3">
                <style>
                    body {
                        font-family: Arial, sans-serif;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        height: 100vh;
                        margin: 0;
                        background: #f0f2f5;
                    }
                    .card {
                        background: #fff;
                        padding: 40px;
                        border-radius: 12px;
                        box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                        text-align: center;
                        max-width: 420px;
                    }
                    h2 { color: #1976D2; }
                    p { color: #555; }
                </style>
            </head>
            <body>
                <div class="card">
                    <h2>Preparing QR Code</h2>
                    <p>Status: ${getSessionStatus(sessionId)}</p>
                    <p>Please wait. This page will refresh automatically.</p>
                </div>
            </body>
            </html>
        `);
    }

    return res.status(200).send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>WhatsApp Gateway - Scan QR</title>
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <meta http-equiv="refresh" content="5">
            <style>
                body {
                    font-family: Arial, sans-serif;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    height: 100vh;
                    margin: 0;
                    background: #f0f2f5;
                }
                .card {
                    background: #fff;
                    padding: 30px;
                    border-radius: 12px;
                    box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                    text-align: center;
                    max-width: 420px;
                }
                img {
                    width: 280px;
                    height: 280px;
                    margin-top: 10px;
                }
                p {
                    color: #555;
                }
            </style>
        </head>
        <body>
            <div class="card">
                <h2>Scan WhatsApp QR Code</h2>
                <img src="${qrDataURL}" alt="WhatsApp QR Code" />
                <p>Scan this QR code using your WhatsApp mobile app to connect this session.</p>
            </div>
        </body>
        </html>
    `);
  } catch (error) {
    logger.error("Failed to render session page.", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load session page.",
    });
  }
});

module.exports = router;
