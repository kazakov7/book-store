import { Request, Response } from "express";
import { T } from "../libs/types/common";
import { ExtendedRequest } from "../libs/types/user.type";
import { BookInquery } from "../libs/types/product.type";
import { BookCategory } from "../libs/enums/product.enum";
import Errors from "../libs/utils/errors";
import { invalidInput } from "../libs/utils/validation";
import ProductService from "../models/product.service";

const products = new ProductService();
const controller: T = {};
function fail(res: Response, error: unknown) {
  const failure = error instanceof Errors ? error : Errors.standart;
  res.status(failure.code).json({ code: failure.code, message: failure.message });
}
controller.getBook = async (req: ExtendedRequest, res: Response) => {
  try { res.json(await products.getBook(req.user?._id ?? null, String(req.params.id))); }
  catch (error) { fail(res, error); }
};
controller.rateBook = async (req: ExtendedRequest, res: Response) => {
  try {
    const { rating, orderid, orderItemId } = req.body;
    if (typeof rating !== "number") invalidInput();
    res.json({ result: await products.rateBook(req.user._id, String(req.params.id), rating, orderid, orderItemId) });
  } catch (error) { fail(res, error); }
};
controller.getProducts = async (req: Request, res: Response) => {
  try {
    const query = req.query;
    for (const value of Object.values(query)) if (typeof value !== "string") invalidInput();
    const input: BookInquery = {
      order: query.order === undefined ? "createdAt" : String(query.order),
      page: query.page === undefined ? 1 : Number(query.page),
      limit: query.limit === undefined ? 10 : Number(query.limit),
      category: query.category as BookCategory | undefined,
      language: query.language as string | undefined,
      search: query.search as string | undefined,
      ...(query.rating !== undefined ? { rating: Number(query.rating) } : {}),
    };
    const result = await products.getProducts(input);
    res.json(query.pagination === "true" ? result : result.items);
  } catch (error) { fail(res, error); }
};
export default controller;
