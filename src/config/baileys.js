const {
    default: makeWASocket,
    DisconnectReason,
    useMultiFileAuthState,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys");

const P = require("pino");
const qrcode = require("qrcode-terminal");
const logger = require("../utils/logger");

let socket = null;

let isConnected = false;
let isConnecting = false;

let reconnectAttempts = 0;
let reconnectTimer = null;

const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAY = 3000;

async function connectWhatsApp() {

    if (isConnecting) {

        logger.info("Connection is already in progress.");

        return;

    }

    isConnecting = true;

    try {

        /*
        |--------------------------------------------------------------------------
        | Authentication State
        |--------------------------------------------------------------------------
        */

        const { state, saveCreds } =
            await useMultiFileAuthState("auth_info");

        /*
        |--------------------------------------------------------------------------
        | Fetch Latest WhatsApp Web Version
        |--------------------------------------------------------------------------
        */

        const { version, isLatest } =
            await fetchLatestBaileysVersion();

        logger.info("================================");
        logger.info(
            `WhatsApp Web Version : ${version.join(".")}`
        );
        logger.info(
            `Latest Version : ${isLatest}`
        );
        logger.info("================================");

        /*
        |--------------------------------------------------------------------------
        | Create Socket
        |--------------------------------------------------------------------------
        */

        socket = makeWASocket({

            auth: state,

            version,

            logger: P({

                level: "silent"

            }),

            browser: [

                "AI Notification Engine",

                "Chrome",

                "1.0.0"

            ],

            markOnlineOnConnect: false,

            syncFullHistory: false,

            printQRInTerminal: false

        });

        /*
        |--------------------------------------------------------------------------
        | Connection Events
        |--------------------------------------------------------------------------
        */

        socket.ev.on("connection.update", async (update) => {

            const {

                connection,
                qr,
                lastDisconnect

            } = update;

            /*
            |--------------------------------------------------------------------------
            | QR Code
            |--------------------------------------------------------------------------
            */

            if (qr) {

                logger.info("================================");
                logger.info("Scan QR Code");
                logger.info("================================");

                qrcode.generate(qr, {

                    small: true

                });

            }

            /*
            |--------------------------------------------------------------------------
            | Connected
            |--------------------------------------------------------------------------
            */

            if (connection === "open") {

                isConnected = true;
                isConnecting = false;

                reconnectAttempts = 0;

                if (reconnectTimer) {

                    clearTimeout(reconnectTimer);

                    reconnectTimer = null;

                }

                logger.info("================================");
                logger.info("WhatsApp Connected Successfully");
                logger.info("================================");

            }

            /*
             Remaining "connection === close"
             block Part 2 मध्ये देतो.
            */
                       /*
            |--------------------------------------------------------------------------
            | Disconnected
            |--------------------------------------------------------------------------
            */

            if (connection === "close") {

                isConnected = false;
                isConnecting = false;

                const statusCode =
                    lastDisconnect?.error?.output?.statusCode;

                logger.warn("================================");
                logger.warn("WhatsApp Disconnected");
                logger.warn(`Status Code : ${statusCode}`);
                logger.warn(
                    `DisconnectReason.loggedOut : ${DisconnectReason.loggedOut}`
                );
                logger.warn(
                    `Status Code Type : ${typeof statusCode}`
                );
                logger.warn(
                    `LoggedOut Type : ${typeof DisconnectReason.loggedOut}`
                );
                logger.warn(
                    `Equal : ${statusCode === DisconnectReason.loggedOut}`
                );
                logger.warn("================================");

                console.dir(lastDisconnect, {
                    depth: null
                });

                const shouldReconnect =
                    statusCode !== DisconnectReason.loggedOut;

                if (!shouldReconnect) {

                    logger.warn(
                        "WhatsApp session has been logged out."
                    );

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

                if (reconnectTimer) {

                    clearTimeout(reconnectTimer);

                }

                reconnectTimer = setTimeout(() => {

                    reconnectTimer = null;

                    socket = null;

                    connectWhatsApp();

                }, RECONNECT_DELAY);

            }

        });

        /*
        |--------------------------------------------------------------------------
        | Credentials Update
        |--------------------------------------------------------------------------
        */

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

            if (reconnectTimer) {

                clearTimeout(reconnectTimer);

            }

            reconnectTimer = setTimeout(() => {

                reconnectTimer = null;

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

        if (reconnectTimer) {

            clearTimeout(reconnectTimer);

            reconnectTimer = null;

        }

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