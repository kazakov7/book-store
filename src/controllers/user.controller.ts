import { T } from "../libs/types/common";
import { NextFunction, Request, Response } from "express";
import { ExtendedRequest } from "../libs/types/user.type";
import UserService from "../models/user.service";
import Errors, { HttpCode, Message } from "../libs/utils/errors";
import AuthService from "../models/auth.service";
import { authCookieOptions } from "../libs/utils/security";

const users = new UserService();
const auth = new AuthService();
const controller: T = {};
function fail(res: Response, error: unknown) {
  const failure = error instanceof Errors ? error : Errors.standart;
  res.status(failure.code).json({ code: failure.code, message: failure.message });
}
controller.postSignup = async (req: Request, res: Response) => {
  try {
    const member = await users.Signup({ ...req.body, memberImage: req.file?.path });
    res.cookie("accesToken", await auth.createToken(member), authCookieOptions());
    res.status(HttpCode.CREATED).json({ member });
  } catch (error) { fail(res, error); }
};
controller.postLogin = async (req: Request, res: Response) => {
  try {
    const member = await users.Login(req.body);
    res.cookie("accesToken", await auth.createToken(member), authCookieOptions());
    res.json({ member });
  } catch (error) { fail(res, error); }
};
controller.logout = (_req: Request, res: Response) => {
  const { maxAge, ...options } = authCookieOptions();
  res.clearCookie("accesToken", options).json({ logout: true });
};
controller.getMe = (req: ExtendedRequest, res: Response) => { res.json({ member: req.user }); };
controller.updateMember = async (req: ExtendedRequest, res: Response) => {
  try {
    const input = { ...req.body };
    delete input.memberImage;
    if (req.file) input.memberImage = req.file.path;
    res.json(await users.updateMember(req.user, input));
  } catch (error) { fail(res, error); }
};
controller.verifyAuth = async (req: ExtendedRequest, res: Response, next: NextFunction) => {
  try {
    const token = req.cookies.accesToken;
    if (typeof token !== "string") throw new Errors(HttpCode.UNAUTHORIZED, Message.NOT_AUTHENTICATED);
    req.user = await auth.checkAuth(token);
    next();
  } catch (error) { fail(res, error); }
};
controller.retrieveAuth = async (req: ExtendedRequest, _res: Response, next: NextFunction) => {
  try {
    if (typeof req.cookies.accesToken === "string") req.user = await auth.checkAuth(req.cookies.accesToken);
  } catch { /* Public details remain accessible with an expired cookie. */ }
  next();
};
export default controller;
