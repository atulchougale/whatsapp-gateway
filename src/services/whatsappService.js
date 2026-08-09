const logger = require("../utils/logger");

const {
  getSessionByToken,
  getSocket,
  getSessionStatus,
} = require("../config/sessionManager");

function resolveSession(token) {
  if (!token) {
    throw new Error("Gateway token is required.");
  }

  const session = getSessionByToken(token);

  if (!session) {
    throw new Error("Token expired. Please login again.");
  }

  return session;
}

async function sendMessage(token, recipient, message) {
  try {
    const session = resolveSession(token);

    const status = session.connectionStatus;

    if (status !== "connected") {
      throw new Error(
        `WhatsApp session is not connected. Current status: ${status}`,
      );
    }

    if (!recipient || !message) {
      throw new Error("Recipient and message are required.");
    }

    const phone = recipient.toString().replace(/\D/g, "");

    if (phone.length < 10 || phone.length > 15) {
      throw new Error("Invalid recipient number.");
    }

    const socket = session.socket;

    if (!socket) {
      throw new Error("WhatsApp socket is unavailable.");
    }

    const jid = `${phone}@s.whatsapp.net`;

    logger.info(`Sending message from ${session.phoneNumber} to ${phone}`);

    const response = await socket.sendMessage(jid, {
      text: message,
    });

    logger.info(
      `Message sent successfully from ${session.phoneNumber} to ${phone}`,
    );

    return {
      success: true,

      phoneNumber: session.phoneNumber,

      data: response,
    };
  } catch (error) {
    logger.error("Failed to send WhatsApp message.", error);

    throw error;
  }
}

module.exports = { sendMessage };
