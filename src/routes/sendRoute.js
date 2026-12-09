const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const {
sendMessage
} = require("../services/whatsappService");

 /*                                                                         |
| -------------------------------------------------------------------------- |
| Extract Bearer Token                                                       |
| -------------------------------------------------------------------------- |
| Reads the Authorization header.                                            |
| Example:                                                                   |
| Authorization: Bearer wgp_live_xxxxxxxxx                                   |
| -------------------------------------------------------------------------- |
| */                                                                         

function extractBearerToken(req) {


const authHeader = req.headers.authorization || "";

if (!authHeader.startsWith("Bearer ")) {
    return null;
}

return authHeader.substring(7).trim();


}

/*                                                                         |
| -------------------------------------------------------------------------- |
| POST : /api/send                                                           |
| -------------------------------------------------------------------------- |
| Sends a WhatsApp message using the Gateway Token.                          |
| -------------------------------------------------------------------------- |
| */                                                                         

router.post("/send", async (req, res) => {

try {

    const token = extractBearerToken(req);

    if (!token) {

        logger.warn(
            "Send request rejected. Gateway token is missing."
        );

        return res.status(401).json({

            success: false,

            message: "Gateway token is required."

        });

    }

    const {
        recipient,
        message
    } = req.body || {};

    if (!recipient || !message) {

        logger.warn(
            "Send request rejected. Recipient or message is missing."
        );

        return res.status(400).json({

            success: false,

            message: "Recipient and message are required."

        });

    }

    logger.info(
        "Send request received."
    );

    const result = await sendMessage(
        token,
        recipient,
        message
    );

    logger.info(
        "Message sent successfully."
    );

    return res.status(200).json({

        success: true,

        message: "Message sent successfully.",

        data: result.data

    });

}
catch (error) {

    // Known errors carry their own status (400/401/409/503); anything
    // else is internal and its details are only logged, not returned.
    const statusCode = error.statusCode || 500;

    if (statusCode < 500) {
        logger.warn(`Send request rejected (${statusCode}): ${error.message}`);
    }
    else {
        logger.error("Send Route Error.", error);
    }

    return res.status(statusCode).json({

        success: false,

        message: statusCode === 500
            ? "Failed to send WhatsApp message."
            : error.message

    });

}


});

module.exports = router;
