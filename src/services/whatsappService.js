const logger = require("../utils/logger");

const { GatewayError } = require("../utils/errors");

const { getSessionByToken } = require("../config/sessionManager");

function resolveSession(token) {
  if (!token) {
    throw new GatewayError("Gateway token is required.", 401);
  }

  const session = getSessionByToken(token);

  if (!session) {
    throw new GatewayError("Invalid or expired token. Please login again.", 401);
  }

  return session;
}

async function sendMessage(token, recipient, message) {
  const session = resolveSession(token);

  const status = session.connectionStatus;

  if (status !== "connected") {
    throw new GatewayError(
      `WhatsApp session is not connected. Current status: ${status}`,
      409,
    );
  }

  if (!recipient || typeof message !== "string" || !message.trim()) {
    throw new GatewayError("Recipient and message are required.", 400);
  }

  const phone = recipient.toString().replace(/\D/g, "");

  if (phone.length < 10 || phone.length > 15) {
    throw new GatewayError("Invalid recipient number.", 400);
  }

  const socket = session.socket;

  if (!socket) {
    throw new GatewayError("WhatsApp socket is unavailable. Please retry.", 503);
  }

  const jid = `${phone}@s.whatsapp.net`;

  logger.info(`Sending message from ${session.phoneNumber} to ${phone}`);

  const response = await socket.sendMessage(jid, { text: message });

  logger.info(
    `Message sent successfully from ${session.phoneNumber} to ${phone}`,
  );

  return {
    success: true,
    phoneNumber: session.phoneNumber,
    data: response,
  };
}

module.exports = { sendMessage };
