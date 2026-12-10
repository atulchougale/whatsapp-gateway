const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const env = require("./config/env");
const { apiLimiter } = require("./middlewares/rateLimit");
const noOperators = require("./middlewares/noOperators");
const { notFound, errorHandler } = require("./middlewares/errorHandler");

const authRoutes = require("./modules/auth/auth.routes");
const meRoutes = require("./modules/me/me.routes");
const adminAuthRoutes = require("./modules/adminAuth/adminAuth.routes");
const publicRoutes = require("./modules/public/public.routes");
const billingRoutes = require("./modules/billing/billing.routes");
const adminRoutes = require("./modules/admin/admin.routes");
const razorpayWebhook = require("./modules/webhooks/razorpayWebhook");
const whatsappRoutes = require("./modules/whatsapp/whatsapp.routes");
const adminWhatsappRoutes = require("./modules/admin/adminWhatsapp.routes");
const apiV1Routes = require("./modules/apiV1/v1.routes");
const messageRoutes = require("./modules/messages/messages.routes");
const webhookEndpointRoutes = require("./modules/webhookEndpoints/webhookEndpoints.routes");

const app = express();

// Behind Render's (or any) HTTPS proxy: real client IP and protocol.
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(helmet());

app.use(
  cors({
    origin(origin, cb) {
      // No Origin: same-origin or server-to-server (API clients).
      if (!origin || env.clientOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 600,
  }),
);

// Webhooks need the raw body for signature checks: before express.json().
app.use("/api/webhooks", razorpayWebhook);

app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use(noOperators);

app.use("/api", apiLimiter);

// Responses from the API are private and never cached.
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

app.get("/api/health", (req, res) => {
  res.json({ success: true, status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api/auth", authRoutes);
app.use("/api/me", meRoutes);
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/admin", adminWhatsappRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/whatsapp", whatsappRoutes);
app.use("/api/v1", apiV1Routes);
app.use("/api", publicRoutes);
app.use("/api", billingRoutes);
app.use("/api", messageRoutes);
app.use("/api/webhook-endpoints", webhookEndpointRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
