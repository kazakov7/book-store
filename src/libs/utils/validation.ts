import { Types } from "mongoose";
import Errors, { HttpCode, Message } from "./errors";

export function invalidInput(): never {
  throw new Errors(HttpCode.BAD_REQUEST, Message.WRONG_INPUT);
}
export function objectId(value: unknown): Types.ObjectId {
  if (value instanceof Types.ObjectId) return value;
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) invalidInput();
  return new Types.ObjectId(value);
}
export function text(value: unknown, max: number, min = 0): string {
  if (typeof value !== "string") invalidInput();
  const result = value.trim();
  if (result.length < min || result.length > max) invalidInput();
  return result;
}
export function password(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || Buffer.byteLength(value) > 72) invalidInput();
  return value;
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalidInput();
  return value as Record<string, unknown>;
}
