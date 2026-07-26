const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const {
    isWhatsAppConnected,
    getReconnectAttempts
} = require("../config/baileys");

/*
|--------------------------------------------------------------------------
| GET : /api/health
|--------------------------------------------------------------------------
*/

router.get("/health", (req, res) => {

    try {

        /*
        |--------------------------------------------------------------------------
        | Health Status
        |--------------------------------------------------------------------------
        */

        const connected = isWhatsAppConnected();

        logger.info("Health check request received.");

        /*
        |--------------------------------------------------------------------------
        | Success Response
        |--------------------------------------------------------------------------
        */

        return res.status(200).json({

            success: true,

            service: "WhatsApp Gateway",

            status: connected
                ? "Connected"
                : "Disconnected",

            connected,

            reconnectAttempts:
                getReconnectAttempts(),

            uptime:
                Math.floor(process.uptime()),

            timestamp:
                new Date().toISOString()

        });

    }
    catch (error) {

        /*
        |--------------------------------------------------------------------------
        | Error Response
        |--------------------------------------------------------------------------
        */

        logger.error(
            "Health check request failed.",
            error
        );

        return res.status(500).json({

            success: false,

            message:
                "Unable to retrieve application health status."

        });

    }

});

module.exports = router;