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

            throw new Error("WhatsApp is not connected.");

        }

        /*
        |--------------------------------------------------------------------------
        | Input Validation
        |--------------------------------------------------------------------------
        */

        if (!recipient || !message) {

            throw new Error(
                "Recipient and message are required."
            );

        }

        /*
        |--------------------------------------------------------------------------
        | Normalize Phone Number
        |--------------------------------------------------------------------------
        */

        const phone = recipient
            .toString()
            .replace(/\D/g, "");

        /*
        |--------------------------------------------------------------------------
        | Phone Number Validation
        |--------------------------------------------------------------------------
        */

        if (phone.length < 10 || phone.length > 15) {

            throw new Error(
                "Invalid recipient number."
            );

        }

        /*
        |--------------------------------------------------------------------------
        | Socket Validation
        |--------------------------------------------------------------------------
        */

        const socket = getSocket();

        if (!socket) {

            throw new Error(
                "WhatsApp socket is unavailable."
            );

        }

        /*
        |--------------------------------------------------------------------------
        | Send WhatsApp Message
        |--------------------------------------------------------------------------
        */

        const jid = `${phone}@s.whatsapp.net`;

        logger.info(
            `Sending WhatsApp message to ${phone}`
        );

        const response = await socket.sendMessage(
            jid,
            {
                text: message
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

            data: response

        };

    }
    catch (error) {

        logger.error(
            `Failed to send WhatsApp message to ${recipient}.`,
            error
        );

        throw error;

    }

}

module.exports = {

    sendMessage

};