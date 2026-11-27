import mongoose, { Types } from "mongoose";
import { Book, BookInput, BookInquery, BookUpdateInput } from "../libs/types/product.type";
import { Order } from "../libs/types/order";
import Errors, { HttpCode, Message } from "../libs/utils/errors";
import { invalidInput, objectId, record, text } from "../libs/utils/validation";
import { BookCategory, BookLanguage, BookStatus } from "../libs/enums/product.enum";
import { OrderStatus } from "../libs/enums/order.enums";
import books from "../schema/product.models";
import ratings from "../schema/rating.model";
import orderItems from "../schema/order.item.model";
import orders from "../schema/order.model";
import RatingService from "./rating.service";
import ViewService from "./VIew.service";
import { ViewGroup } from "../libs/enums/view.group";

class ProductService {
  public viewService = new ViewService();

  private bookFields(input: unknown) {
    const data = record(input), result: Record<string, unknown> = {};
    for (const field of ["title", "author", "isbn", "category", "publishedYear", "language", "price", "stock", "status", "images", "description", "pages"] as const) {
      if (Object.hasOwn(data, field)) result[field] = data[field];
    }
    if (result.stock !== undefined) {
      const stock = Number(result.stock);
      if (!Number.isSafeInteger(stock) || stock < 0) invalidInput();
      result.stock = stock;
      result.status = stock === 0 ? BookStatus.OUT_OF_STOCK : BookStatus.ACTIVE;
    }
    return result;
  }
  public async addBook(input: BookInput): Promise<Book> {
    return await books.create(this.bookFields(input)) as unknown as Book;
  }
  public async getBooks(): Promise<Book[]> { return await books.find().lean().exec() as unknown as Book[]; }
  public async getOrders(): Promise<Order[]> { return await orders.find().lean().exec() as unknown as Order[]; }
  public async updateBook(input: BookUpdateInput): Promise<Book> {
    const result = await books.findByIdAndUpdate(objectId(input.bookId), { $set: this.bookFields(input) }, { returnDocument: "after", runValidators: true }).exec();
    if (!result) throw new Errors(HttpCode.NOT_FOUND, Message.NO_DATA_FOUND);
    return result as unknown as Book;
  }

  public async getBook(memberId: Types.ObjectId | null, bookId: string) {
    const productId = objectId(bookId);
    const book = await books.findById(productId).exec();
    if (!book) throw new Errors(HttpCode.NOT_FOUND, Message.NO_DATA_FOUND);
    if (memberId) {
      const view = { memberId, viewRefId: productId, viewGroup: ViewGroup.PRODUCT };
      if (!(await this.viewService.checkViewExitence(view))) {
        await this.viewService.insertMemberView(view);
        await books.updateOne({ _id: productId }, { $inc: { views: 1 } });
        book.views += 1;
      }
    }
    const rating = memberId ? await new RatingService().findMemberRating(memberId, productId) : null;
    return { ...book.toObject(), myRating: rating?.rating ?? null };
  }

  public async rateBook(memberId: Types.ObjectId, bookId: string, rating: number, orderId: string, orderItemId: string): Promise<Book> {
    const userId = objectId(memberId), productId = objectId(bookId), purchaseId = objectId(orderId), lineId = objectId(orderItemId);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) invalidInput();
    return mongoose.connection.transaction(async session => {
      const order = await orders.findOne({ _id: purchaseId, memberId: userId, orderStatus: { $nin: [OrderStatus.CANCELLED, OrderStatus.RETURNED] } }).session(session).exec();
      const line = order ? await orderItems.findOne({ _id: lineId, orderId: purchaseId, productId }).session(session).exec() : null;
      if (!order || !line) throw new Errors(HttpCode.FORBIDDEN, Message.NO_DATA_FOUND);
      const book = await books.findById(productId).session(session).exec();
      if (!book) throw new Errors(HttpCode.NOT_FOUND, Message.NO_DATA_FOUND);
      await ratings.findOneAndUpdate({ memberId: userId, bookId: productId }, { $set: { rating } }, { session, upsert: true, runValidators: true }).exec();
      const [stats] = await ratings.aggregate([
        { $match: { bookId: productId } },
        { $group: { _id: null, averageRating: { $avg: "$rating" }, ratingsCount: { $sum: 1 } } },
      ]).session(session).exec();
      const result = await books.findByIdAndUpdate(productId, { $set: { averageRating: stats.averageRating, ratingsCount: stats.ratingsCount } }, { session, returnDocument: "after", runValidators: true }).exec();
      line.userRating = rating;
      await line.save({ session });
      return result as unknown as Book;
    });
  }

  public async getProducts(input: BookInquery) {
    const match: Record<string, unknown> = { status: BookStatus.ACTIVE };
    if (input.category && input.category !== BookCategory.ALL) {
      if (!Object.values(BookCategory).includes(input.category)) invalidInput();
      match.category = input.category;
    }
    if (input.language && input.language !== BookLanguage.ALL) {
      if (!Object.values(BookLanguage).includes(input.language as BookLanguage)) invalidInput();
      match.language = input.language;
    }
    if (input.rating !== undefined) {
      if (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 5) invalidInput();
      match.averageRating = { $gte: input.rating };
    }
    if (input.search) {
      const search = text(input.search, 100);
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      match.title = { $regex: escaped, $options: "i" };
    }
    const page = Number(input.page), limit = Number(input.limit);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) invalidInput();
    const sorts: Record<string, Record<string, 1 | -1>> = {
      priceLow: { price: 1, _id: 1 }, priceHigh: { price: -1, _id: -1 }, rating: { averageRating: -1, _id: -1 },
      createdAt: { createdAt: -1, _id: -1 }, views: { views: -1, _id: -1 }, soldCount: { soldCount: -1, _id: -1 },
    };
    const sort = Object.hasOwn(sorts, input.order) ? sorts[input.order] : undefined;
    if (!sort) invalidInput();
    const [result] = await books.aggregate([
      { $match: match },
      { $facet: { items: [{ $sort: sort }, { $skip: (page - 1) * limit }, { $limit: limit }], count: [{ $count: "total" }] } },
    ]).exec();
    return { items: result.items as Book[], total: result.count[0]?.total ?? 0, page, limit };
  }
}
export default ProductService;
