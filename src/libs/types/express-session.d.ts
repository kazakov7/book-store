import "express-session";
import { Member } from "./user.type";
declare module "express-session" {
  interface SessionData { user?: Member; }
}
