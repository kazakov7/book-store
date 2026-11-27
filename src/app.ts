import express, { ErrorRequestHandler } from "express";
import session from "express-session";
import path from "path";
import fs from "fs";
import cookieParser from "cookie-parser";
import cors from "cors";
import multer from "multer";
import adminRouter from "./admin";
import userRouter from "./user";
import Errors, { HttpCode, Message } from "./libs/utils/errors";
import { allowedOrigins, authCookieOptions } from "./libs/utils/security";

export function createApp(store: session.Store) {
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); next(); });
  if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const origin = req.get("origin");
    const ownOrigin = `${req.protocol}://${req.get("host")}`;
    if (origin && origin !== ownOrigin && !allowedOrigins().includes(origin)) {
      res.status(HttpCode.FORBIDDEN).json({ message: "Origin is not allowed" });
      return;
    }
    next();
  });
  app.use(cors({
    origin: (origin, callback) => callback(null, origin || false),
    credentials: true,
  }));
  const publicDir = fs.existsSync(path.join(__dirname, "public")) ? path.join(__dirname, "public") : path.join(__dirname, "..", "src", "public");
  const viewsDir = fs.existsSync(path.join(__dirname, "views")) ? path.join(__dirname, "views") : path.join(__dirname, "..", "src", "views");
  app.use(express.static(publicDir));
  app.use("/uploads", express.static(path.resolve("uploads"), { dotfiles: "deny" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));
  app.use(express.json({ limit: "100kb" }));
  const cookie = authCookieOptions();
  app.use(session({
    secret: process.env.SECRET as string, resave: false, saveUninitialized: false, store,
    cookie: { httpOnly: true, secure: cookie.secure, sameSite: cookie.sameSite, maxAge: 14 * 24 * 60 * 60 * 1000 },
  }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    res.locals.user = req.session.user;
    res.locals.currentPath = req.originalUrl;
    next();
  });
  app.set("views", viewsDir);
  app.set("view engine", "ejs");
  app.get("/health", (_req, res) => { res.json({ status: "ok" }); });
  app.use("/user", userRouter);
  app.use("/admin", adminRouter);
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    const code = error instanceof Errors ? error.code
      : error instanceof multer.MulterError || error instanceof SyntaxError ? HttpCode.BAD_REQUEST
      : HttpCode.INTERNAL_SERVER_ERROR;
    res.status(code).json({ code, message: code === HttpCode.BAD_REQUEST ? Message.WRONG_INPUT : Message.SOMETHING_VENT_WRONG });
  };
  app.use(handleError);
  return app;
}
