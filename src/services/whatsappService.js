const logger = require("../utils/logger");

const {
    getSocket,
    isWhatsAppConnected
} = require("../config/baileys");

async function sendMessage(recipient, message) {

    try {

        /*
        |--------------------------------------------------------------------------
        | Connection Validation
        |--------------------------------------------------------------------------
        */

        if (!isWhatsAppConnected()) {

            return {

                success: false,

                message: "WhatsApp is not connected."

            };

        }

        /*
        |--------------------------------------------------------------------------
        | Input Validation
        |--------------------------------------------------------------------------
        */

        if (

            typeof recipient !== "string" &&
            typeof recipient !== "number"

        ) {

            return {

                success: false,

                message: "Invalid recipient."

            };

        }

        if (

            typeof message !== "string" ||
            message.trim() === ""

        ) {

            return {

                success: false,

                message: "Message is required."

            };

        }

        /*
        |--------------------------------------------------------------------------
        | Normalize Phone Number
        |--------------------------------------------------------------------------
        */

        const phone = recipient
            .toString()
            .trim()
            .replace(/\D/g, "");

        /*
        |--------------------------------------------------------------------------
        | Phone Number Validation
        |--------------------------------------------------------------------------
        */

        if (phone.length < 10 || phone.length > 15) {

            return {

                success: false,

                message: "Invalid recipient number."

            };

        }

        /*
        |--------------------------------------------------------------------------
        | Socket Validation
        |--------------------------------------------------------------------------
        */

        const socket = getSocket();

        if (!socket) {

            return {

                success: false,

                message: "WhatsApp socket is unavailable."

            };

        }

        /*
        |--------------------------------------------------------------------------
        | WhatsApp JID
        |--------------------------------------------------------------------------
        */

        const jid = `${phone}@s.whatsapp.net`;

        logger.info(
            `Sending WhatsApp message to ${phone}`
        );

        /*
        |--------------------------------------------------------------------------
        | Send Message
        |--------------------------------------------------------------------------
        */

        const response = await socket.sendMessage(

            jid,

            {

                text: message.trim()

            }

        );

        logger.info(
            `Message sent successfully to ${phone}`
        );

        /*
        |--------------------------------------------------------------------------
        | Success Response
        |--------------------------------------------------------------------------
        */

        return {

            success: true,

            message: "Message sent successfully.",

            data: response

        };

    }
    catch (error) {

        logger.error(

            `Failed to send WhatsApp message to ${recipient}.`,

            error

        );

        return {

            success: false,

            message: error.message || "Failed to send WhatsApp message."

        };

    }

}

module.exports = {

    sendMessage

};