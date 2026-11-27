# Elif Book Store backend

Express, TypeScript, MongoDB and EJS backend for the Elif Book Store portfolio project. The React storefront uses `/user`; the server-rendered admin panel uses `/admin`.

## Local setup

Use Node.js 24 and npm. Copy `.env.example` to `.env`, set distinct session and JWT secrets, and configure `MONGO_URL`. MongoDB Atlas or a MongoDB replica set is required because orders, stock changes, cancellations and ratings use transactions. A standalone MongoDB server is not sufficient.

```sh
npm ci
npm run dev
```

The default port is 3077. Open `http://localhost:3077/admin` for the admin login. `GET /health` provides a basic health response.

To create the first admin, temporarily set `ADMIN_SIGNUP_ENABLED=true`, restart the server, and open `/admin/signup`. Disable registration and restart afterwards. Registration also refuses additional admins once one exists. Existing admins can continue signing in without enabling registration.

## Frontend connection

Set `CORS_ORIGINS` to a comma-separated list of exact storefront origins. Local defaults cover ports 5173 and 5000 on localhost and 127.0.0.1. Unlisted browser origins are rejected. Do not put paths or trailing slashes in the origin list.

Authentication uses an HttpOnly cookie. `GET /user/me` restores the current account; permissions and account status are checked against the database. Production cookies are Secure. For frontend and API on different sites, use HTTPS and `COOKIE_SAME_SITE=none`; browsers that block third-party cookies may still require hosting under the same site. Put the production values in `.env.production` and configure the HTTPS reverse proxy.

## Demo orders

This is a portfolio checkout. No payment provider is connected and no card details are collected. New orders always have payment status `PENDING`; clients cannot mark them paid.

`POST /user/order/create` accepts a delivery address, phone number, product IDs, positive integer quantities and an optional `requestId`. Reusing a request ID with the same account and payload returns the existing order. Reusing it for different contents is rejected. Prices are read from the database. Stock reservations and order writes commit together.

Customers can cancel their own pending, unpaid orders through `/user/order/update` with `orderStatus: "CANCELLED"`. Cancellation restores stock once. Other status changes are not exposed to customers. Rating a book requires a matching, non-cancelled order and order item.

`GET /user/product/all?pagination=true` returns `{ items, total, page, limit }`. Omitting `pagination=true` retains the array response for existing clients. Search text is treated literally and the page size is capped at 100.

## Validation

```sh
npm run build
npm test
```

Tests use a disposable MongoDB replica set, without production credentials or data. On the first run, `mongodb-memory-server` downloads its MongoDB binary. The tests cover role injection, blocked accounts, cookies, CORS, upload authentication, overselling, rollback, duplicate checkout, cancellation, rating ownership and pagination.

`npm run start:prod` runs the compiled app. `deploy.sh` uses a fast-forward pull, a locked install and PM2; it stops if an earlier step fails.
