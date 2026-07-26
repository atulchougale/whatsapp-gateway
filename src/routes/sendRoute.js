const express = require("express");

const router = express.Router();

const logger = require("../utils/logger");

const {
    sendMessage
} = require("../services/whatsappService");

/*
|--------------------------------------------------------------------------
| POST : /api/send
|--------------------------------------------------------------------------
*/

router.post("/send", async (req, res) => {

    try {

        /*
        |--------------------------------------------------------------------------
        | Request Body
        |--------------------------------------------------------------------------
        */

        const {

            recipient,
            message

        } = req.body;

        /*
        |--------------------------------------------------------------------------
        | Request Validation
        |--------------------------------------------------------------------------
        */

        if (!recipient || !message) {

            logger.warn(
                "Send message request rejected. Recipient or message is missing."
            );

            return res.status(400).json({

                success: false,

                message: "Recipient and message are required."

            });

        }

        /*
        |--------------------------------------------------------------------------
        | Request Received
        |--------------------------------------------------------------------------
        */

        logger.info(
            `Send message request received for ${recipient}`
        );

        /*
        |--------------------------------------------------------------------------
        | Send WhatsApp Message
        |--------------------------------------------------------------------------
        */

        const result = await sendMessage(
            recipient,
            message
        );

        /*
        |--------------------------------------------------------------------------
        | Success Response
        |--------------------------------------------------------------------------
        */

        logger.info(
            `Send message request completed successfully for ${recipient}`
        );

        return res.status(200).json({

            success: result.success,

            message: "Message sent successfully.",

            data: result.data

        });

    }
    catch (error) {

        /*
        |--------------------------------------------------------------------------
        | Error Response
        |--------------------------------------------------------------------------
        */

        logger.error(
            "Send Route Error.",
            error
        );

        return res.status(500).json({

            success: false,

            message: error.message

        });

    }

});

module.exports = router;