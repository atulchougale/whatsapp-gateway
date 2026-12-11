const fs = require("fs");
const path = require("path");
const express = require("express");
const mongoose = require("mongoose");
const helmet = require("helmet");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const env = require("./config/env");
const { apiLimiter } = require("./middlewares/rateLimit");
const noOperators = require("./middlewares/noOperators");
const requestLogger = require("./middlewares/requestLogger");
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

// Behind an HTTPS proxy (Render etc.): real client IP and protocol.
// TRUST_PROXY = number of proxies in front of the app.
app.set("trust proxy", env.TRUST_PROXY);
app.disable("x-powered-by");

const RAZORPAY = ["https://checkout.razorpay.com", "https://api.razorpay.com"];

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        // Razorpay Checkout script, its payment iframe and its API calls.
        "script-src": ["'self'", "https://checkout.razorpay.com"],
        "frame-src": ["'self'", ...RAZORPAY],
        "connect-src": ["'self'", ...RAZORPAY, "https://lumberjack.razorpay.com"],
        // QR codes are data: URLs.
        "img-src": ["'self'", "data:", "https://*.razorpay.com"],
        "style-src": ["'self'", "'unsafe-inline'"],
        "font-src": ["'self'", "data:"],
        "object-src": ["'none'"],
        "base-uri": ["'self'"],
        "form-action": ["'self'"],
        "frame-ancestors": ["'none'"],
        "upgrade-insecure-requests": env.isProd ? [] : null,
      },
    },
    // Razorpay netbanking opens a bank popup that must talk back to us.
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    strictTransportSecurity: env.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  }),
);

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

// One log line per API call (user, API, status, time, error).
app.use(requestLogger);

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

// For uptime monitors / the host's health check: 503 while the database
// is unreachable.
app.get("/api/health", (req, res) => {
  const db = mongoose.connection.readyState === 1;
  res.status(db ? 200 : 503).json({ success: db, status: db ? "ok" : "degraded", db: db ? "up" : "down", timestamp: new Date().toISOString() });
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

// Production: the built React app (client/dist) is served from here, so the
// app and the API share one origin (cookies stay SameSite=Strict).
const clientDist = path.resolve(__dirname, "..", "..", "client", "dist");

if (env.SERVE_CLIENT === "true" && fs.existsSync(path.join(clientDist, "index.html"))) {
  // Hashed file names: cache for a year.
  app.use("/assets", express.static(path.join(clientDist, "assets"), { immutable: true, maxAge: "1y", index: false }));
  app.use(express.static(clientDist, { index: false, maxAge: "1h" }));

  // Any other page is a client-side route: send index.html (never cached,
  // so a new deploy is picked up at once).
  app.get(/^(?!\/api(\/|$)).*/, (req, res) => {
    res.set("Cache-Control", "no-cache");
    res.sendFile("index.html", { root: clientDist });
  });
}

app.use(notFound);
app.use(errorHandler);

module.exports = app;
