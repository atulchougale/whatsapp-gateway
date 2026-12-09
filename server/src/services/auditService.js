const AuditLog = require("../models/AuditLog");
const logger = require("../config/logger");

/*
 Records a security-relevant event. Never throws: a failed audit write
 must not break the request that triggered it.
*/
async function audit(req, { action, actorId = null, actorRole, targetType, targetId, meta } = {}) {
  try {
    await AuditLog.create({
      action,
      actorId: actorId ?? req?.auth?.userId ?? null,
      actorRole: actorRole ?? req?.auth?.role ?? "anonymous",
      targetType,
      targetId: targetId != null ? String(targetId) : undefined,
      ip: req?.ip,
      userAgent: req?.get?.("user-agent")?.slice(0, 300),
      meta,
    });
  } catch (err) {
    logger.error({ err, action }, "Failed to write audit log");
  }
}

module.exports = { audit };
