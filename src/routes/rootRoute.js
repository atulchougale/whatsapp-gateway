const express = require("express");
const crypto = require("crypto");

const router = express.Router();

const logger = require("../utils/logger");

const {
    ensureClientSession,
    getSessionIdByClient,
    getSession,
    getGatewayToken
} = require("../config/sessionManager");

/*
|--------------------------------------------------------------------------
| Parse Cookies
|--------------------------------------------------------------------------
| Reads browser cookies and converts them into an object.
| Example:
|   clientId=abc123; theme=dark
| becomes:
|   { clientId: "abc123", theme: "dark" }
|--------------------------------------------------------------------------
*/

function parseCookies(cookieHeader = "") {

    return Object.fromEntries(

        cookieHeader
            .split(";")
            .map(v => v.trim())
            .filter(Boolean)
            .map(v => {

                const index = v.indexOf("=");

                return [
                    decodeURIComponent(v.slice(0, index)),
                    decodeURIComponent(v.slice(index + 1))
                ];

            })

    );

}

/*
|--------------------------------------------------------------------------
| GET : /
|--------------------------------------------------------------------------
| This is the only public entry point of the gateway.
|
| Flow:
|   1. Read clientId from browser cookie.
|   2. If clientId does not exist, create a new client.
|   3. Create or restore the WhatsApp session.
|   4. If already connected, show Connected Page with:
|        - Phone Number
|        - Gateway Token
|        - Copy Token button
|        - Logout button
|   5. If not connected, redirect to QR page.
|--------------------------------------------------------------------------
*/

router.get("/", async (req, res) => {

    try {

        /*
        |--------------------------------------------------------------------------
        | Read Existing Browser Cookie
        |--------------------------------------------------------------------------
        */

        const cookies = parseCookies(req.headers.cookie || "");

        let clientId = cookies.clientId;

        /*
        |--------------------------------------------------------------------------
        | Create New Client (First Time User)
        |--------------------------------------------------------------------------
        */

        if (!clientId) {

            clientId = `cli_${crypto.randomUUID()}`;

            res.setHeader(
                "Set-Cookie",
                `clientId=${clientId}; HttpOnly; SameSite=Lax; Path=/`
            );

            logger.info(`New client created : ${clientId}`);

        }

        /*
        |--------------------------------------------------------------------------
        | Create or Restore Session
        |--------------------------------------------------------------------------
        */

        const sessionId = await ensureClientSession(clientId);

        const session = getSession(sessionId);

        /*
        |--------------------------------------------------------------------------
        | If WhatsApp Already Connected
        |--------------------------------------------------------------------------
        | Instead of showing QR again, show Connected Page.
        | The browser can be closed and reopened any time.
        |--------------------------------------------------------------------------
        */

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

                        <p>
                            This WhatsApp account has been connected successfully.
                        </p>

                        <p>
                            <strong>Phone:</strong>
                            ${session.phoneNumber || "Unknown"}
                        </p>

                        <p>
                            <strong>Gateway Token</strong>
                        </p>

                        <div class="token-box" id="gatewayToken">
                            ${token || "Token not available"}
                        </div>

                        <button
                            class="btn copy-btn"
                            onclick="copyToken()"
                        >
                            Copy Token
                        </button>

                        <button
                            class="btn logout-btn"
                            onclick="logout()"
                        >
                            Logout
                        </button>

                    </div>

                    <script>

                        async function copyToken() {

                            const token =
                                document.getElementById("gatewayToken").innerText;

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

        /*
        |--------------------------------------------------------------------------
        | Not Connected Yet
        |--------------------------------------------------------------------------
        | Redirect user to QR page for WhatsApp login.
        |--------------------------------------------------------------------------
        */

        return res.redirect(`/session/${sessionId}`);

    }
    catch (error) {

        logger.error(
            "Failed to initialize client session.",
            error
        );

        return res.status(500).json({

            success: false,

            message: "Failed to initialize WhatsApp session."

        });

    }

});

module.exports = router;