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

        if (

            typeof recipient !== "string" ||
            typeof message !== "string" ||

            recipient.trim() === "" ||
            message.trim() === ""

        ) {

            logger.warn(
                "Send message request rejected. Invalid recipient or message."
            );

            return res.status(400).json({

                success: false,

                message: "Recipient and message are required."

            });

        }

        const mobileNumber = recipient.trim();
        const textMessage = message.trim();

        /*
        |--------------------------------------------------------------------------
        | Request Received
        |--------------------------------------------------------------------------
        */

        logger.info(
            `Send message request received for ${mobileNumber}`
        );

        /*
        |--------------------------------------------------------------------------
        | Send WhatsApp Message
        |--------------------------------------------------------------------------
        */

        const result = await sendMessage(

            mobileNumber,
            textMessage

        );

        /*
        |--------------------------------------------------------------------------
        | Service Response Validation
        |--------------------------------------------------------------------------
        */

        if (!result || result.success !== true) {

            logger.warn(
                `Failed to send WhatsApp message to ${mobileNumber}`
            );

            return res.status(400).json({

                success: false,

                message: result?.message || "Failed to send message.",

                data: result?.data || null

            });

        }

        /*
        |--------------------------------------------------------------------------
        | Success Response
        |--------------------------------------------------------------------------
        */

        logger.info(
            `Send message request completed successfully for ${mobileNumber}`
        );

        return res.status(200).json({

            success: true,

            message: "Message sent successfully.",

            data: result.data || null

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

            message: error.message || "Internal Server Error."

        });

    }

});

module.exports = router;