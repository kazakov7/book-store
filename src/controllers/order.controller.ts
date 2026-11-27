import { Response } from "express";
import { T } from "../libs/types/common";
import { ExtendedRequest } from "../libs/types/user.type";
import OrderService from "../models/order.service";
import Errors, { HttpCode } from "../libs/utils/errors";

const service = new OrderService();
const controller: T = {};
function fail(res: Response, error: unknown) {
  const failure = error instanceof Errors ? error : Errors.standart;
  res.status(failure.code).json({ code: failure.code, message: failure.message });
}
controller.createOrder = async (req: ExtendedRequest, res: Response) => {
  try { res.status(HttpCode.CREATED).json({ result: await service.createOrder(req.user, req.body) }); }
  catch (error) { fail(res, error); }
};
controller.getMyOrders = async (req: ExtendedRequest, res: Response) => {
  try { res.json(await service.getMyOrders(req.user)); }
  catch (error) { fail(res, error); }
};
controller.updateOrder = async (req: ExtendedRequest, res: Response) => {
  try { res.json({ result: await service.updateOrder(req.user, req.body) }); }
  catch (error) { fail(res, error); }
};
export default controller;
