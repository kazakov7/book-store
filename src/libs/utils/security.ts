import { CookieOptions } from "express";
import { AUTH_TIMER } from "./config";

export function authCookieOptions(): CookieOptions {
  const sameSite = process.env.COOKIE_SAME_SITE || "lax";
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || sameSite === "none",
    sameSite: sameSite === "none" ? "none" : sameSite === "strict" ? "strict" : "lax",
    path: "/",
    maxAge: AUTH_TIMER * 60 * 60 * 1000,
  };
}
export function allowedOrigins(): string[] {
  return (process.env.CORS_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5000,http://127.0.0.1:5000")
    .split(",").map(origin => origin.trim()).filter(Boolean);
}
