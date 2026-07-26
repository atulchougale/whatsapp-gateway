const {
    default: makeWASocket,
    DisconnectReason,
    useMultiFileAuthState
} = require("@whiskeysockets/baileys");

const P = require("pino");
const qrcode = require("qrcode-terminal");
const logger = require("../utils/logger");

let socket = null;

let isConnected = false;
let isConnecting = false;

let reconnectAttempts = 0;

const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAY = 3000;

async function connectWhatsApp() {

    if (isConnecting) {

        logger.info("Connection is already in progress.");

        return;

    }

    isConnecting = true;

    try {

        const { state, saveCreds } =
            await useMultiFileAuthState("auth_info");

        socket = makeWASocket({

            auth: state,

            logger: P({

                level: "silent"

            }),

            printQRInTerminal: false

        });

        socket.ev.on("connection.update", async (update) => {

            const {

                connection,
                qr,
                lastDisconnect

            } = update;

            if (qr) {

                logger.info("================================");
                logger.info("Scan QR Code");
                logger.info("================================");

                qrcode.generate(qr, {

                    small: true

                });

            }

            if (connection === "open") {

                isConnected = true;
                isConnecting = false;
                reconnectAttempts = 0;

                logger.info("================================");
                logger.info("WhatsApp Connected Successfully");
                logger.info("================================");

            }

            if (connection === "close") {

                isConnected = false;
                isConnecting = false;

                const statusCode =
                    lastDisconnect?.error?.output?.statusCode;

                const shouldReconnect =
                    statusCode !== DisconnectReason.loggedOut;

                logger.warn("================================");
                logger.warn("WhatsApp Disconnected");
                logger.warn(`Status Code : ${statusCode}`);
                logger.warn("================================");

                if (!shouldReconnect) {

                    logger.warn("User Logged Out.");

                    socket = null;

                    return;

                }

                if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {

                    logger.error(
                        "Maximum reconnect attempts reached."
                    );

                    socket = null;

                    return;

                }

                reconnectAttempts++;

                logger.info(
                    `Reconnect Attempt ${reconnectAttempts} of ${MAX_RECONNECT_ATTEMPTS}. Retrying in ${RECONNECT_DELAY / 1000} seconds.`
                );

                setTimeout(() => {

                    socket = null;

                    connectWhatsApp();

                }, RECONNECT_DELAY);

            }

        });

        socket.ev.on("creds.update", saveCreds);

        return socket;

    }
    catch (error) {

        isConnecting = false;
        isConnected = false;

        logger.error(
            "Failed to connect WhatsApp.",
            error
        );

        if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {

            reconnectAttempts++;

            logger.info(
                `Retrying connection (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`
            );

            setTimeout(() => {

                socket = null;

                connectWhatsApp();

            }, RECONNECT_DELAY);

        }
        else {

            logger.error(
                "Unable to establish WhatsApp connection."
            );

        }

    }

}

async function closeWhatsAppConnection() {

    try {

        logger.info("Closing WhatsApp Connection...");

        isConnected = false;
        isConnecting = false;

        reconnectAttempts = 0;

        socket = null;

        logger.info("WhatsApp Connection Closed.");

    }
    catch (error) {

        logger.error(
            "Failed to close WhatsApp Connection.",
            error
        );

    }

}

function getSocket() {

    return socket;

}

function isWhatsAppConnected() {

    return isConnected;

}

function getReconnectAttempts() {

    return reconnectAttempts;

}

module.exports = {

    connectWhatsApp,
    closeWhatsAppConnection,
    getSocket,
    isWhatsAppConnected,
    getReconnectAttempts

};