# Deploying MsgBridge

One Node process serves both the website (`client/dist`) and the API
(`/api`), so they share one HTTPS origin and the login cookies stay
`SameSite=Strict`.

## Requirements

- Node 20+
- MongoDB Atlas (or any MongoDB 6+)
- An HTTPS host or proxy in front of the app (Render, Railway, a VPS with
  Nginx/Caddy, Cloudflare)
- **Exactly one instance.** WhatsApp connections, the send queue worker and
  the rate limits live in this one process. Do not scale out to several
  instances; scale up (more RAM/CPU) instead.

WhatsApp logins are stored encrypted in MongoDB, so the server needs no
persistent disk.

## Build and start

From the repository root:

```sh
npm run build    # installs server + client, builds client/dist
npm start        # starts the server (serves the website and /api)
```

`npm run build` installs the client's dev dependencies (Vite) even when
`NODE_ENV=production` is set, so it works on hosts that set it during build.

`/api/health` returns 503 while the database is unreachable.

## Render

- Runtime: Node (version from `.node-version`)
- Build command: `npm run build`
- Start command: `npm start`
- Health check path: `/api/health`
- Instances: 1 (see Requirements)
- Environment: the keys below, with `NODE_ENV=production`,
  `CLIENT_ORIGINS=https://<your-service>.onrender.com`, `TRUST_PROXY=1`,
  `SERVE_CLIENT=true`. Leave `PORT` unset; Render sets it.

On the free plan the service sleeps after about 15 minutes without
visits. While asleep, WhatsApp numbers are offline and queued messages
wait; they reconnect from the saved (encrypted) login when it wakes.

## Environment

Copy `server/.env.example` and fill it in (on a host, set the same keys in
its environment settings). In production the server **refuses to start** if:

- any value still contains `CHANGE_ME` / `xxxxxxxx`, or `ENCRYPTION_KEY` is
  the all-zero example
- the four secrets are not all different
- `CLIENT_ORIGINS` is not your `https://` address (no localhost, no trailing
  slash)
- `WEBHOOK_ALLOW_PRIVATE=true` (development only)
- only some of the three `RAZORPAY_*` values are set

Generate secrets with:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # JWT_*, OTP_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # ENCRYPTION_KEY
```

Keep a safe copy of `ENCRYPTION_KEY`: if it is lost or changed, saved
WhatsApp logins and authenticator secrets cannot be read.

## First run

```sh
npm run seed:admin --prefix server    # asks for mobile, name, password; prints the authenticator QR
npm run seed:plans --prefix server
npm run seed:pages --prefix server    # legal pages from docs/legal/*.txt; edit later in Admin → Legal pages
```

Locked out? `npm run seed:admin --prefix server -- --reset-password` or
`-- --reset-totp`.

Then sign in at `/admin/login`, link the **system WhatsApp number** on the
dashboard (it sends OTPs), set up Google Authenticator under Security, and
fill in Settings and the legal pages.

## Razorpay

1. Switch the dashboard to Live mode and create live API keys.
2. Webhooks → Add: URL `https://<your-site>/api/webhooks/razorpay`, events
   `payment.captured`, `payment.failed`, `order.paid`, and a secret that you
   also put in `RAZORPAY_WEBHOOK_SECRET`.
3. The legal pages (terms, privacy, refund, contact) must be published
   before Razorpay approves the account.

The server logs a warning at startup if it runs in production with
`rzp_test_` keys.

## Security notes

- Cookies are `Secure` + `HttpOnly` + `SameSite=Strict` in production; HSTS
  is sent for one year.
- The Content Security Policy allows only this site plus Razorpay Checkout.
- Message text and media are deleted after sending; message metadata is kept
  for `MESSAGE_LOG_DAYS` days.
- Never commit `.env` files.
