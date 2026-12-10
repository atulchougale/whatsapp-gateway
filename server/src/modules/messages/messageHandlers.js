const multer = require("multer");
const { z } = require("zod");
const Message = require("../../models/Message");
const AppError = require("../../utils/AppError");
const { sniff, safeFileName } = require("../../utils/media");
const messages = require("../../services/messageService");

/*
 Request handlers shared by the public API (/api/v1, API token) and the
 user panel (/api/messages, login). ctx(req) returns
 { user, subscription, tokenId, source }.
*/
const HARD_MAX_BYTES = 16 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: HARD_MAX_BYTES, files: 1, fields: 5, fieldSize: 8 * 1024, parts: 7 },
}).single("file");

// multer errors -> clean API errors.
function uploadFile(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") return next(new AppError(413, "File can be at most 16 MB.", "MEDIA_TOO_LARGE"));
    return next(AppError.badRequest('Invalid upload. Send one file in the "file" field.', "INVALID_UPLOAD"));
  });
}

const idempotencyKey = z.string().trim().min(8).max(100).regex(/^[\w.:-]+$/).optional();

const textBody = z
  .object({
    to: z.string().trim().min(8).max(20),
    text: z.string().min(1).max(messages.MAX_TEXT),
    idempotencyKey,
  })
  .strict();

const mediaFields = z
  .object({
    to: z.string().trim().min(8).max(20),
    caption: z.string().max(messages.MAX_CAPTION).optional(),
    idempotencyKey,
  })
  .strict();

const listQuery = z
  .object({
    status: z.enum(Message.STATUSES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

const idParams = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/i) }).strict();

function parseOrThrow(schema, value) {
  const parsed = schema.safeParse(value ?? {});
  if (!parsed.success) {
    throw AppError.badRequest(
      "Validation failed.",
      "VALIDATION_ERROR",
      parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    );
  }
  return parsed.data;
}

function keyFrom(req, bodyKey) {
  const header = req.get("idempotency-key");
  if (header && !idempotencyKey.safeParse(header).success) {
    throw AppError.badRequest("Invalid Idempotency-Key header.", "VALIDATION_ERROR");
  }
  return bodyKey || header || undefined;
}

function respond(res, { message, duplicate }) {
  res.status(duplicate ? 200 : 202).json({
    success: true,
    data: { message: message.toPublic(), duplicate },
    message: duplicate ? "Already accepted earlier (same Idempotency-Key)." : "Message queued for sending.",
  });
}

function messageId(req) {
  const p = idParams.safeParse(req.params);
  if (!p.success) throw AppError.notFound("Message not found.");
  return p.data.id;
}

function handlers(ctx) {
  return {
    sendText: async (req, res) => {
      const body = parseOrThrow(textBody, req.body);
      const result = await messages.enqueue({
        ...ctx(req),
        to: body.to,
        text: body.text,
        idempotencyKey: keyFrom(req, body.idempotencyKey),
      });
      respond(res, result);
    },

    sendMedia: [
      uploadFile,
      async (req, res) => {
        const body = parseOrThrow(mediaFields, req.body);
        if (!req.file?.buffer?.length) throw AppError.badRequest('Attach the file in the "file" field.', "FILE_REQUIRED");

        const kind = sniff(req.file.buffer, req.file.originalname);
        if (!kind) {
          throw new AppError(415, "Unsupported file. Allowed: JPG, PNG, WEBP, MP4, MP3, OGG, PDF, DOCX, XLSX, PPTX.", "UNSUPPORTED_MEDIA");
        }

        const result = await messages.enqueue({
          ...ctx(req),
          to: body.to,
          text: body.caption || "",
          idempotencyKey: keyFrom(req, body.idempotencyKey),
          media: {
            buffer: req.file.buffer,
            size: req.file.size,
            type: kind.type,
            mime: kind.mime,
            fileName: safeFileName(req.file.originalname, kind.ext),
          },
        });
        respond(res, result);
      },
    ],

    get: async (req, res) => {
      const msg = await Message.findOne({ _id: messageId(req), userId: ctx(req).user._id });
      if (!msg) throw AppError.notFound("Message not found.");
      res.json({ success: true, data: { message: msg.toPublic() } });
    },

    list: async (req, res) => {
      const { status, page, limit } = parseOrThrow(listQuery, req.query);
      const filter = { userId: ctx(req).user._id, ...(status ? { status } : {}) };
      const [total, items] = await Promise.all([
        Message.countDocuments(filter),
        Message.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      ]);
      res.json({ success: true, data: { items: items.map((m) => m.toPublic()), page, limit, total } });
    },

    cancel: async (req, res) => {
      const msg = await messages.cancel(ctx(req).user._id, messageId(req));
      res.json({ success: true, data: { message: msg.toPublic() } });
    },

    usage: async (req, res) => {
      const c = ctx(req);
      res.json({ success: true, data: await messages.usageSummary(c.user._id, c.subscription) });
    },
  };
}

module.exports = { handlers };
