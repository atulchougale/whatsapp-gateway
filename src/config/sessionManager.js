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
const { GatewayError } = require("../utils/errors");

/*
 --------------------------------------------------------------------------
 State
 --------------------------------------------------------------------------
 sessions       sessionId -> session record
 clientSessions clientId  -> sessionId   (browser cookie -> session)
 tokenSessions  token     -> sessionId   (API token     -> session)

 Paired sessions (sessionId, clientId, gatewayToken) are also written to
 auth_info/sessions.json so they survive a restart or redeploy, together
 with the Baileys credentials in auth_info/<sessionId>/.
 --------------------------------------------------------------------------
 */

const sessions = new Map();
const clientSessions = new Map();
const tokenSessions = new Map();

const AUTH_ROOT = path.join(process.cwd(), "auth_info");
const INDEX_FILE = path.join(AUTH_ROOT, "sessions.json");

const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAY = 3000;

// A session that has not been paired within this time is removed.
const PENDING_SESSION_TTL_MS =
    (parseInt(process.env.PENDING_SESSION_TTL_MINUTES || "15", 10) || 15) * 60 * 1000;

// Upper limit on sessions waiting for a QR scan at the same time.
const MAX_PENDING_SESSIONS =
    parseInt(process.env.MAX_PENDING_SESSIONS || "50", 10) || 50;

const CLEANUP_INTERVAL_MS = 60 * 1000;

// Disconnects after which reconnecting cannot help.
const LOGGED_OUT_CODES = new Set([
    DisconnectReason.loggedOut,
    DisconnectReason.forbidden,
    DisconnectReason.badSession
]);

let cachedWaVersion = null;
let cleanupTimer = null;

/*
 --------------------------------------------------------------------------
 Helpers
 --------------------------------------------------------------------------
 */

function createSessionId() {
    return crypto.randomUUID();
}

function createGatewayToken() {
    return `wgp_live_${crypto.randomBytes(32).toString("hex")}`;
}

function getAuthDir(sessionId) {
    return path.join(AUTH_ROOT, sessionId);
}

function removeAuthDir(sessionId) {
    try {
        fs.rmSync(getAuthDir(sessionId), { recursive: true, force: true });
    }
    catch (error) {
        logger.error(`Failed to remove auth data of session ${sessionId}.`, error);
    }
}

/*
 True when the session's saved credentials belong to a paired WhatsApp
 account (creds.json exists before pairing too, but has no "me" yet).
*/
function hasPairedCreds(sessionId) {
    try {
        const creds = JSON.parse(
            fs.readFileSync(path.join(getAuthDir(sessionId), "creds.json"), "utf8")
        );

        return !!creds?.me?.id;
    }
    catch {
        return false;
    }
}

function persistIndex() {
    const data = {};

    for (const [sessionId, session] of sessions) {
        if (session.gatewayToken) {
            data[sessionId] = {
                clientId: session.clientId,
                gatewayToken: session.gatewayToken
            };
        }
    }

    try {
        fs.mkdirSync(AUTH_ROOT, { recursive: true });

        const tmpFile = `${INDEX_FILE}.tmp`;

        fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { mode: 0o600 });
        fs.renameSync(tmpFile, INDEX_FILE);
    }
    catch (error) {
        logger.error("Failed to save sessions index.", error);
    }
}

function readIndex() {
    try {
        return JSON.parse(fs.readFileSync(INDEX_FILE, "utf8")) || {};
    }
    catch {
        return {};
    }
}

async function getWaVersion() {
    if (cachedWaVersion) {
        return cachedWaVersion;
    }

    try {
        const { version } = await fetchLatestBaileysVersion();

        cachedWaVersion = version;
    }
    catch (error) {
        logger.warn("Could not fetch latest WhatsApp Web version. Using Baileys default.");
    }

    return cachedWaVersion;
}

function countPendingSessions() {
    let count = 0;

    for (const session of sessions.values()) {
        if (!session.gatewayToken) {
            count++;
        }
    }

    return count;
}

/*
 --------------------------------------------------------------------------
 Lookups
 --------------------------------------------------------------------------
 */

function getSessionIdByClient(clientId) {
    return clientSessions.get(clientId) || null;
}

function getSessionIdByToken(token) {
    return tokenSessions.get(token) || null;
}

function getSessionByToken(token) {
    const sessionId = getSessionIdByToken(token);

    return sessionId ? sessions.get(sessionId) || null : null;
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

function isSessionConnected(sessionId) {
    return sessions.get(sessionId)?.isConnected === true;
}

function getSessionStatus(sessionId) {
    return sessions.get(sessionId)?.connectionStatus || "unknown";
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

/*
 --------------------------------------------------------------------------
 Session lifecycle
 --------------------------------------------------------------------------
 */

function createRecord(clientId, gatewayToken = null) {
    return {
        clientId,
        gatewayToken,
        socket: null,
        phoneNumber: null,
        displayName: null,
        whatsappJid: null,
        isConnected: false,
        isConnecting: false,
        reconnectAttempts: 0,
        reconnectTimer: null,
        latestQR: null,
        qrGeneratedAt: null,
        connectionStatus: "connecting",
        createdAt: Date.now(),
        destroyed: false
    };
}

async function ensureClientSession(clientId) {
    const existingSessionId = getSessionIdByClient(clientId);

    if (existingSessionId && sessionExists(existingSessionId)) {
        await ensureSessionRunning(existingSessionId);

        return existingSessionId;
    }

    if (countPendingSessions() >= MAX_PENDING_SESSIONS) {
        throw new GatewayError(
            "Too many sessions are waiting for a QR scan. Please try again later.",
            503
        );
    }

    const sessionId = createSessionId();

    clientSessions.set(clientId, sessionId);

    await startSession(sessionId, clientId);

    return sessionId;
}

/*
 Restarts a session that has stopped (logged out, or gave up reconnecting),
 so the user gets a fresh QR code instead of waiting forever.
*/
async function ensureSessionRunning(sessionId) {
    const session = sessions.get(sessionId);

    if (!session || session.destroyed || session.isConnecting) {
        return;
    }

    if (
        session.connectionStatus === "logged_out" ||
        session.connectionStatus === "disconnected"
    ) {
        logger.info(`Restarting stopped session ${sessionId}.`);

        session.reconnectAttempts = 0;

        // Give the restarted login a full pairing window before cleanup.
        session.createdAt = Date.now();

        await startSession(sessionId, session.clientId);
    }
}

async function startSession(sessionId, clientId) {
    const existing = sessions.get(sessionId);

    if (existing?.destroyed) {
        return;
    }

    if (existing?.isConnecting) {
        logger.info(`Session ${sessionId} connection is already in progress.`);

        return;
    }

    const record = existing || createRecord(clientId);

    record.clientId = clientId;
    record.isConnecting = true;
    record.connectionStatus = "connecting";

    sessions.set(sessionId, record);

    try {
        const { state, saveCreds } =
            await useMultiFileAuthState(getAuthDir(sessionId));

        const version = await getWaVersion();

        if (record.destroyed) {
            return;
        }

        const socket = makeWASocket({
            auth: state,
            ...(version ? { version } : {}),
            logger: P({ level: "silent" }),
            browser: ["WhatsApp Gateway", "Chrome", "1.0.0"],
            markOnlineOnConnect: false,
            syncFullHistory: false,
            printQRInTerminal: false
        });

        record.socket = socket;

        socket.ev.on("connection.update", (update) => {
            // Ignore events from a socket that has been replaced or closed on purpose.
            if (record.destroyed || record.socket !== socket) {
                return;
            }

            handleConnectionUpdate(sessionId, record, socket, update);
        });

        socket.ev.on("creds.update", saveCreds);
    }
    catch (error) {
        record.isConnecting = false;
        record.connectionStatus = "disconnected";

        logger.error(`Failed to start session ${sessionId}.`, error);
    }
}

function handleConnectionUpdate(sessionId, record, socket, update) {
    const { connection, qr, lastDisconnect } = update;

    if (qr) {
        record.latestQR = qr;
        record.qrGeneratedAt = new Date();
        record.connectionStatus = "qr";

        logger.info(`QR generated for session ${sessionId}`);
    }

    if (connection === "open") {
        record.isConnected = true;
        record.isConnecting = false;
        record.reconnectAttempts = 0;
        record.connectionStatus = "connected";
        record.latestQR = null;

        const user = socket.user;

        record.whatsappJid = user?.id || null;
        record.phoneNumber = user?.id ? user.id.split(":")[0] : null;
        record.displayName = user?.name || record.phoneNumber || "WhatsApp User";

        if (!record.gatewayToken) {
            record.gatewayToken = createGatewayToken();
        }

        tokenSessions.set(record.gatewayToken, sessionId);

        persistIndex();

        logger.info(`Session ${sessionId} connected successfully.`);
        logger.info(`WhatsApp Account : ${record.phoneNumber}`);
    }

    if (connection === "close") {
        record.isConnected = false;
        record.isConnecting = false;
        record.socket = null;

        const statusCode = lastDisconnect?.error?.output?.statusCode;

        logger.warn(`Session ${sessionId} disconnected. Status: ${statusCode}`);

        if (LOGGED_OUT_CODES.has(statusCode)) {
            // Credentials are no longer valid: drop them and the token, so the
            // next visit starts a fresh QR login.
            record.connectionStatus = "logged_out";
            record.latestQR = null;

            if (record.gatewayToken) {
                tokenSessions.delete(record.gatewayToken);
                record.gatewayToken = null;
            }

            removeAuthDir(sessionId);
            persistIndex();

            logger.warn(`Session ${sessionId} logged out.`);

            return;
        }

        if (statusCode === DisconnectReason.connectionReplaced) {
            // Another connection took over this account; reconnecting would
            // only fight with it.
            record.connectionStatus = "disconnected";

            logger.warn(`Session ${sessionId} was replaced by another connection.`);

            return;
        }

        if (record.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
            record.connectionStatus = "disconnected";

            logger.error(`Session ${sessionId} exceeded reconnect limit.`);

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

        record.reconnectTimer = setTimeout(async () => {
            record.reconnectTimer = null;

            await startSession(sessionId, record.clientId);
        }, RECONNECT_DELAY);
    }
}

/*
 Stops a session's socket without logging it out of WhatsApp.
*/
function stopSocket(session) {
    session.destroyed = true;

    if (session.reconnectTimer) {
        clearTimeout(session.reconnectTimer);
        session.reconnectTimer = null;
    }

    try {
        session.socket?.end?.(undefined);
    }
    catch {}

    try {
        session.socket?.ws?.close?.();
    }
    catch {}

    session.socket = null;
    session.isConnected = false;
    session.isConnecting = false;
}

/*
 Removes a session from the gateway.
   logout: true  -> also logs the device out of WhatsApp (user pressed Logout)
   logout: false -> just forgets it (e.g. an abandoned, never-paired session)
 Its credentials and index entry are deleted either way.
*/
async function closeSession(sessionId, { logout = true } = {}) {
    const session = sessions.get(sessionId);

    if (!session) {
        return;
    }

    // Mark first, so the close event that logout() triggers is ignored.
    session.destroyed = true;

    if (logout && session.socket) {
        try {
            await session.socket.logout();
        }
        catch {}
    }

    stopSocket(session);

    if (session.gatewayToken) {
        tokenSessions.delete(session.gatewayToken);
    }

    if (clientSessions.get(session.clientId) === sessionId) {
        clientSessions.delete(session.clientId);
    }

    sessions.delete(sessionId);

    removeAuthDir(sessionId);
    persistIndex();

    logger.info(`Session ${sessionId} closed.`);
}

/*
 Used on application shutdown: closes every socket but keeps credentials
 and tokens on disk, so sessions come back after a restart or redeploy.
*/
async function shutdownAllSessions() {
    if (cleanupTimer) {
        clearInterval(cleanupTimer);
        cleanupTimer = null;
    }

    for (const session of sessions.values()) {
        stopSocket(session);
    }
}

/*
 Removes sessions that were never paired within PENDING_SESSION_TTL_MS
 (browsers that opened the page but never scanned, crawlers, bots).
*/
async function cleanupPendingSessions() {
    const now = Date.now();

    for (const [sessionId, session] of Array.from(sessions.entries())) {
        if (
            !session.gatewayToken &&
            !session.isConnected &&
            now - session.createdAt > PENDING_SESSION_TTL_MS
        ) {
            logger.info(`Removing session ${sessionId}: not paired in time.`);

            await closeSession(sessionId, { logout: false });
        }
    }
}

/*
 Called once at startup: reconnects every paired session saved in the
 index and removes leftover auth folders of sessions that never paired.
*/
async function restoreSessions() {
    const index = readIndex();

    let entries = [];

    try {
        entries = fs.readdirSync(AUTH_ROOT, { withFileTypes: true });
    }
    catch {}

    for (const entry of entries) {
        if (entry.isDirectory() && !index[entry.name]) {
            removeAuthDir(entry.name);
        }
    }

    let restored = 0;

    for (const [sessionId, saved] of Object.entries(index)) {
        if (!saved?.clientId || !saved?.gatewayToken || !hasPairedCreds(sessionId)) {
            removeAuthDir(sessionId);
            continue;
        }

        const record = createRecord(saved.clientId, saved.gatewayToken);

        sessions.set(sessionId, record);
        clientSessions.set(saved.clientId, sessionId);
        tokenSessions.set(saved.gatewayToken, sessionId);

        await startSession(sessionId, saved.clientId);

        restored++;
    }

    persistIndex();

    logger.info(`Restored ${restored} WhatsApp session(s).`);

    if (!cleanupTimer) {
        cleanupTimer = setInterval(() => {
            cleanupPendingSessions().catch((error) =>
                logger.error("Pending session cleanup failed.", error)
            );
        }, CLEANUP_INTERVAL_MS);

        cleanupTimer.unref();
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
    ensureSessionRunning,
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
    shutdownAllSessions,
    restoreSessions,
    getAllSessions
};
