const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const {
    sessionExists,
    isSessionConnected,
    getSessionStatus,
    getQRGeneratedAt,
    getQRAsDataURL,
    getQRAsPNGBuffer
} = require("../config/sessionManager");

/*
|--------------------------------------------------------------------------
| GET : /api/qr/:sessionId
|--------------------------------------------------------------------------
| Returns the QR code for a SPECIFIC session as a base64 PNG
| data URL (JSON). Prtyek sessionId cha data vegla asto,
| konalahi dusryachya sessionId cha QR yeu shakat nahi.
*/

router.get("/qr/:sessionId", async (req, res) => {

    try {

        const { sessionId } = req.params;

        if (!sessionExists(sessionId)) {

            logger.warn(`QR request received for unknown sessionId : ${sessionId}`);

            return res.status(404).json({
                success: false,
                message: "Session sapadli nahi. Kripaya /api/session/start call karun navin session tayar kara.",
                qr: null
            });

        }

        if (isSessionConnected(sessionId)) {

            logger.info(`QR request received but session ${sessionId} is already connected.`);

            return res.status(200).json({
                success: true,
                status: "connected",
                message: "Ha WhatsApp session aadhich connect zala aahe. QR chi garaj nahi.",
                qr: null
            });

        }

        const dataURL = await getQRAsDataURL(sessionId);

        if (!dataURL) {

            logger.warn(`QR request received but no QR is available yet for session ${sessionId}.`);

            return res.status(202).json({
                success: false,
                status: getSessionStatus(sessionId),
                message: "QR code ajun tayar zala nahi. Krupaya thodya velane parat try kara.",
                qr: null
            });

        }

        logger.info(`QR code served successfully for session ${sessionId}.`);

        return res.status(200).json({
            success: true,
            sessionId,
            status: getSessionStatus(sessionId),
            generatedAt: getQRGeneratedAt(sessionId),
            qr: dataURL
        });

    }
    catch (error) {

        logger.error("QR Route Error.", error);

        return res.status(500).json({
            success: false,
            message: error.message || "Internal Server Error."
        });

    }

});

/*
|--------------------------------------------------------------------------
| GET : /api/qr/:sessionId/image
|--------------------------------------------------------------------------
| Returns the QR code for a SPECIFIC session as a raw PNG image.
| Ha URL browser madhe thet ughadun scan karta yeto.
*/

router.get("/qr/:sessionId/image", async (req, res) => {

    try {

        const { sessionId } = req.params;

        if (!sessionExists(sessionId)) {

            return res.status(404).json({
                success: false,
                message: "Session sapadli nahi. Kripaya /api/session/start call karun navin session tayar kara."
            });

        }

        if (isSessionConnected(sessionId)) {

            return res.status(200).json({
                success: true,
                status: "connected",
                message: "Ha WhatsApp session aadhich connect zala aahe. QR chi garaj nahi."
            });

        }

        const buffer = await getQRAsPNGBuffer(sessionId);

        if (!buffer) {

            return res.status(202).json({
                success: false,
                status: getSessionStatus(sessionId),
                message: "QR code ajun tayar zala nahi. Krupaya thodya velane parat try kara."
            });

        }

        logger.info(`QR code image served successfully for session ${sessionId}.`);

        res.set("Content-Type", "image/png");
        res.set("Cache-Control", "no-store");

        return res.status(200).send(buffer);

    }
    catch (error) {

        logger.error("QR Image Route Error.", error);

        return res.status(500).json({
            success: false,
            message: error.message || "Internal Server Error."
        });

    }

});

module.exports = router;