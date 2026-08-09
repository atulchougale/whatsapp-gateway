const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const {
    default: makeWASocket,
    DisconnectReason,
    useMultiFileAuthState,
    fetchLatestBaileysVersion
} = require("@whiskeysockets/baileys");

const P = require("pino");
const QRCode = require("qrcode");

const logger = require("../utils/logger");

const sessions = new Map();
const clientSessions = new Map();
const tokenSessions = new Map();

const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAY = 3000;

function createSessionId() {
    return crypto.randomUUID();
}

function createGatewayToken() {
    return `wgp_live_${crypto.randomBytes(32).toString("hex")}`;
}

function getSessionIdByClient(clientId) {
    return clientSessions.get(clientId) || null;
}

function getSessionIdByToken(token) {
    return tokenSessions.get(token) || null;
}

function getSessionByToken(token) {
    const sessionId = getSessionIdByToken(token);

    if (!sessionId) {
        return null;
    }

    return sessions.get(sessionId) || null;
}

function getGatewayToken(sessionId) {
    return sessions.get(sessionId)?.gatewayToken || null;
}

function sessionExists(sessionId) {
    return sessions.has(sessionId);
}

function getSession(sessionId) {
    return sessions.get(sessionId) || null;
}

async function ensureClientSession(clientId) {
    const existingSessionId = getSessionIdByClient(clientId);

    if (existingSessionId && sessionExists(existingSessionId)) {
        return existingSessionId;
    }

    const sessionId = createSessionId();

    clientSessions.set(clientId, sessionId);

    await startSession(sessionId, clientId);

    return sessionId;
}

async function startSession(sessionId, clientId) {
    const existing = sessions.get(sessionId);

    if (existing?.isConnecting) {
        logger.info(
            `Session ${sessionId} connection is already in progress.`
        );

        return;
    }

    const record = existing || {

        clientId,

        gatewayToken: null,

        socket: null,

        phoneNumber: null,

        displayName: null,

        whatsappJid: null,

        isConnected: false,

        isConnecting: true,

        reconnectAttempts: 0,

        reconnectTimer: null,

        latestQR: null,

        qrGeneratedAt: null,

        connectionStatus: "connecting"

    };

    record.clientId = clientId;
    record.isConnecting = true;
    record.connectionStatus = "connecting";

    sessions.set(sessionId, record);

    try {

        const { state, saveCreds } =
            await useMultiFileAuthState(`auth_info/${sessionId}`);

        const { version } =
            await fetchLatestBaileysVersion();

        const socket = makeWASocket({

            auth: state,

            version,

            logger: P({
                level: "silent"
            }),

            browser: [
                "WhatsApp Gateway",
                "Chrome",
                "1.0.0"
            ],

            markOnlineOnConnect: false,

            syncFullHistory: false,

            printQRInTerminal: false

        });

        record.socket = socket;

        socket.ev.on(
            "connection.update",
            async (update) => {

                const {
                    connection,
                    qr,
                    lastDisconnect
                } = update;

                if (qr) {

                    record.latestQR = qr;

                    record.qrGeneratedAt = new Date();

                    record.connectionStatus = "qr";

                    logger.info(
                        `QR generated for session ${sessionId}`
                    );

                }

                if (connection === "open") {

                    record.isConnected = true;

                    record.isConnecting = false;

                    record.reconnectAttempts = 0;

                    record.connectionStatus = "connected";

                    record.latestQR = null;

                    const user = socket.user;

                    record.whatsappJid = user?.id || null;

                    record.phoneNumber = user?.id
                        ? user.id.split(":")[0]
                        : null;

                    record.displayName =
                        user?.name ||
                        record.phoneNumber ||
                        "WhatsApp User";

                    if (!record.gatewayToken) {

                        record.gatewayToken = createGatewayToken();

                    }

                    tokenSessions.set(
                        record.gatewayToken,
                        sessionId
                    );

                    logger.info(
                        `Session ${sessionId} connected successfully.`
                    );

                    logger.info(
                        `WhatsApp Account : ${record.phoneNumber}`
                    );

                }

                if (connection === "close") {

                    record.isConnected = false;

                    record.isConnecting = false;

                    const statusCode =
                        lastDisconnect?.error?.output?.statusCode;

                    const shouldReconnect =
                        statusCode !== DisconnectReason.loggedOut;

                    logger.warn(
                        `Session ${sessionId} disconnected. Status: ${statusCode}`
                    );

                    if (!shouldReconnect) {

                        record.connectionStatus = "logged_out";

                        if (record.gatewayToken) {

                            tokenSessions.delete(
                                record.gatewayToken
                            );

                            record.gatewayToken = null;

                        }

                        logger.warn(
                            `Session ${sessionId} logged out.`
                        );

                        return;

                    }

                    if (
                        record.reconnectAttempts >=
                        MAX_RECONNECT_ATTEMPTS
                    ) {

                        record.connectionStatus = "disconnected";

                        logger.error(
                            `Session ${sessionId} exceeded reconnect limit.`
                        );

                        return;

                    }

                    record.reconnectAttempts++;

                    record.connectionStatus = "reconnecting";

                    logger.info(
                        `Reconnecting session ${sessionId} (${record.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`
                    );

                    if (record.reconnectTimer) {

                        clearTimeout(record.reconnectTimer);

                    }

                    record.reconnectTimer = setTimeout(
                        async () => {

                            record.reconnectTimer = null;

                            await startSession(
                                sessionId,
                                record.clientId
                            );

                        },
                        RECONNECT_DELAY
                    );

                }

            }
        );

        socket.ev.on(
            "creds.update",
            saveCreds
        );

    }
    catch (error) {

        record.isConnecting = false;

        record.connectionStatus = "disconnected";

        logger.error(
            `Failed to start session ${sessionId}.`,
            error
        );

    }

}

function isSessionConnected(sessionId) {
    const session = sessions.get(sessionId);

    return session?.isConnected === true;
}

function getSessionStatus(sessionId) {
    const session = sessions.get(sessionId);

    return session?.connectionStatus || "unknown";
}

function getSocket(sessionId) {
    return sessions.get(sessionId)?.socket || null;
}

async function getQRAsDataURL(sessionId) {
    const session = sessions.get(sessionId);

    if (!session?.latestQR) {
        return null;
    }

    return await QRCode.toDataURL(session.latestQR);
}

async function closeSession(sessionId) {
    const session = sessions.get(sessionId);

    if (!session) {
        return;
    }

    if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer);
    }

    try {
        await session.socket?.logout();
    }
    catch {}

    try {
        session.socket?.ws?.close?.();
    }
    catch {}

    if (session.gatewayToken) {
        tokenSessions.delete(session.gatewayToken);
    }

    clientSessions.delete(session.clientId);

    sessions.delete(sessionId);

    try {
        fs.rmSync(
            path.join(
                process.cwd(),
                "auth_info",
                sessionId
            ),
            {
                recursive: true,
                force: true
            }
        );
    }
    catch {}

    logger.info(`Session ${sessionId} closed.`);
}

async function closeAllSessions() {
    const ids = Array.from(sessions.keys());

    for (const id of ids) {
        await closeSession(id);
    }
}

function getAllSessions() {
    return Array.from(sessions.entries()).map(([sessionId, session]) => ({

        sessionId,

        clientId: session.clientId,

        gatewayToken: session.gatewayToken,

        phoneNumber: session.phoneNumber,

        displayName: session.displayName,

        whatsappJid: session.whatsappJid,

        status: session.connectionStatus,

        connected: session.isConnected,

        qrAvailable: !!session.latestQR,

        reconnectAttempts: session.reconnectAttempts,

        qrGeneratedAt: session.qrGeneratedAt

    }));
}

module.exports = {

    createSessionId,

    createGatewayToken,

    ensureClientSession,

    getSessionIdByClient,

    getSessionIdByToken,

    getSessionByToken,

    getGatewayToken,

    sessionExists,

    getSession,

    startSession,

    isSessionConnected,

    getSessionStatus,

    getSocket,

    getQRAsDataURL,

    closeSession,

    closeAllSessions,

    getAllSessions

};