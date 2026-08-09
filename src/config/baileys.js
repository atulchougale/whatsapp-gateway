const {
    default: makeWASocket,
    DisconnectReason,
    useMultiFileAuthState,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys");

const P = require("pino");
//const qrcode = require("qrcode-terminal");
const qrcode = require("qrcode");

const logger = require("../utils/logger");

let socket = null;

let isConnected = false;
let isConnecting = false;

let reconnectAttempts = 0;
let reconnectTimer = null;

const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAY = 3000;

/*
|--------------------------------------------------------------------------
| QR Code State
|--------------------------------------------------------------------------
| latestQR         -> raw QR string received from Baileys (null if none)
| qrGeneratedAt    -> timestamp of when the current QR was generated
| connectionStatus -> "connecting" | "qr" | "connected" | "disconnected" | "logged_out"
*/

let latestQR = null;
let qrGeneratedAt = null;
let connectionStatus = "connecting";

async function connectWhatsApp() {

    if (isConnecting) {

        logger.info("Connection is already in progress.");

        return;

    }

    isConnecting = true;

    try {

        const { state, saveCreds } =
            await useMultiFileAuthState("auth_info");

        const { version, isLatest } =
            await fetchLatestBaileysVersion();

        logger.info("================================");
        logger.info(`WhatsApp Web Version : ${version.join(".")}`);
        logger.info(`Latest Version : ${isLatest}`);
        logger.info("================================");

        socket = makeWASocket({
            auth: state,
            version,
            logger: P({ level: "silent" }),
            browser: ["AI Notification Engine", "Chrome", "1.0.0"],
            markOnlineOnConnect: false,
            syncFullHistory: false,
            printQRInTerminal: false
        });

        socket.ev.on("connection.update", async (update) => {

            const { connection, qr, lastDisconnect } = update;

            if (qr) {

                latestQR = qr;
                qrGeneratedAt = Date.now();
                connectionStatus = "qr";

                logger.info("================================");
                logger.info("New QR Code generated. Fetch it via GET /api/qr");
                logger.info("================================");

            }

            if (connection === "open") {

                isConnected = true;
                isConnecting = false;
                connectionStatus = "connected";

                latestQR = null;
                qrGeneratedAt = null;

                reconnectAttempts = 0;

                if (reconnectTimer) {
                    clearTimeout(reconnectTimer);
                    reconnectTimer = null;
                }

                logger.info("================================");
                logger.info("WhatsApp Connected Successfully");
                logger.info("================================");

            }

            if (connection === "close") {

                isConnected = false;
                isConnecting = false;
                connectionStatus = "disconnected";

                const statusCode = lastDisconnect?.error?.output?.statusCode;

                logger.warn("================================");
                logger.warn("WhatsApp Disconnected");
                logger.warn(`Status Code : ${statusCode}`);
                logger.warn(`DisconnectReason.loggedOut : ${DisconnectReason.loggedOut}`);
                logger.warn(`Status Code Type : ${typeof statusCode}`);
                logger.warn(`LoggedOut Type : ${typeof DisconnectReason.loggedOut}`);
                logger.warn(`Equal : ${statusCode === DisconnectReason.loggedOut}`);
                logger.warn("================================");

                console.dir(lastDisconnect, { depth: null });

                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

                if (!shouldReconnect) {

                    logger.warn("WhatsApp session has been logged out.");

                    connectionStatus = "logged_out";

                    latestQR = null;
                    qrGeneratedAt = null;

                    socket = null;

                    return;

                }

                if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
                    logger.error("Maximum reconnect attempts reached.");
                    socket = null;
                    return;
                }

                reconnectAttempts++;

                logger.info(`Reconnect Attempt ${reconnectAttempts} of ${MAX_RECONNECT_ATTEMPTS}. Retrying in ${RECONNECT_DELAY / 1000} seconds.`);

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

        socket.ev.on("creds.update", saveCreds);

        return socket;

    }
    catch (error) {

        isConnecting = false;
        isConnected = false;

        logger.error("Failed to connect WhatsApp.", error);

        if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {

            reconnectAttempts++;

            logger.info(`Retrying connection (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);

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
            logger.error("Unable to establish WhatsApp connection.");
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
        logger.error("Failed to close WhatsApp Connection.", error);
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

/*
|--------------------------------------------------------------------------
| QR Code Getters
|--------------------------------------------------------------------------
*/

function getConnectionStatus() {
    return connectionStatus;
}

function getLatestQR() {
    return latestQR;
}

function getQRGeneratedAt() {
    return qrGeneratedAt;
}

/*
|--------------------------------------------------------------------------
| Generate QR as Base64 PNG Data URL
|--------------------------------------------------------------------------
*/

async function getQRAsDataURL() {

    if (!latestQR) {
        return null;
    }

    return qrcode.toDataURL(latestQR, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 320
    });

}

/*
|--------------------------------------------------------------------------
| Generate QR as Raw PNG Buffer
|--------------------------------------------------------------------------
*/

async function getQRAsPNGBuffer() {

    if (!latestQR) {
        return null;
    }

    return qrcode.toBuffer(latestQR, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 320,
        type: "png"
    });

}

module.exports = {

    connectWhatsApp,
    closeWhatsAppConnection,
    getSocket,
    isWhatsAppConnected,
    getReconnectAttempts,
    getConnectionStatus,
    getLatestQR,
    getQRGeneratedAt,
    getQRAsDataURL,
    getQRAsPNGBuffer

};