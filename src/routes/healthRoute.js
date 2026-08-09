const express = require("express");

const router = express.Router();

const { getAllSessions } = require("../config/sessionManager");

/*                                                                         
 -------------------------------------------------------------------------- 
 GET : /api/health                                                          
 -------------------------------------------------------------------------- 
 Administrative monitoring endpoint.                                        
                                                                            
 Returns:                                                                   
 - Gateway status                                                           
 - Session summary                                                          
 - Connected WhatsApp accounts                                              
 - Gateway token (masked)                                                   
 - Phone numbers                                                            
 - Current connection status                                                
 -------------------------------------------------------------------------- 
 */

router.get("/health", (req, res) => {
  const sessions = getAllSessions();

  const summary = {
    total: sessions.length,

    connected: sessions.filter((s) => s.status === "connected").length,

    qr: sessions.filter((s) => s.status === "qr").length,

    connecting: sessions.filter((s) => s.status === "connecting").length,

    reconnecting: sessions.filter((s) => s.status === "reconnecting").length,

    disconnected: sessions.filter((s) => s.status === "disconnected").length,

    loggedOut: sessions.filter((s) => s.status === "logged_out").length,
  };

  const sanitizedSessions = sessions.map((session) => ({
    sessionId: session.sessionId,

    clientId: session.clientId,

    phoneNumber: session.phoneNumber,

    displayName: session.displayName,

    status: session.status,

    connected: session.connected,

    qrAvailable: session.qrAvailable,

    reconnectAttempts: session.reconnectAttempts,

    qrGeneratedAt: session.qrGeneratedAt,

    gatewayToken: session.gatewayToken
      ? `${session.gatewayToken.substring(0, 20)}...`
      : null,
  }));

  return res.status(200).json({
    success: true,

    application: "WhatsApp Gateway",

    status: "running",

    timestamp: new Date().toISOString(),

    summary,

    sessions: sanitizedSessions,
  });
});

module.exports = router;
