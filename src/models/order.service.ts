import mongoose from "mongoose";
import { createHash, randomUUID } from "crypto";
import { OrderStatus, PaymentStatus } from "../libs/enums/order.enums";
import { BookStatus } from "../libs/enums/product.enum";
import { Member } from "../libs/types/user.type";
import { CreateOrderInput, Order, OrderUpdateInput } from "../libs/types/order";
import Errors, { HttpCode, Message } from "../libs/utils/errors";
import { invalidInput, objectId, record, text } from "../libs/utils/validation";
import orders from "../schema/order.model";
import orderItems from "../schema/order.item.model";
import books from "../schema/product.models";

class OrderService {
  public async createOrder(member: Member, input: CreateOrderInput): Promise<Order> {
    const data = record(input);
    const memberId = objectId(member._id);
    const deliveryAddress = text(data.deliveryAddress, 500, 1);
    const phoneNumber = text(data.phoneNumber, 30, 5);
    const requestId = data.requestId === undefined ? randomUUID() : text(data.requestId, 100, 8);
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 100) invalidInput();
    const quantities = new Map<string, number>();
    for (const raw of data.items) {
      const item = record(raw);
      const id = String(objectId(item.productId));
      const quantity = item.itemQuantity;
      if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 10000) invalidInput();
      const combined = (quantities.get(id) || 0) + quantity;
      if (combined > 10000) invalidInput();
      quantities.set(id, combined);
    }
    const items = [...quantities].sort(([a], [b]) => a.localeCompare(b));
    const requestFingerprint = createHash("sha256").update(JSON.stringify({ items, deliveryAddress, phoneNumber })).digest("hex");
    const existing = async () => {
      const order = await orders.findOne({ memberId, requestId }).select("+requestFingerprint").lean().exec();
      if (order && order.requestFingerprint !== requestFingerprint) invalidInput();
      return order;
    };
    const previous = await existing();
    if (previous) return previous as unknown as Order;
    try {
      return await mongoose.connection.transaction(async session => {
        let cents = 0;
        const lines = [];
        // Deterministic ordering reduces write conflicts between multi-book checkouts.
        for (const [id, quantity] of items) {
          const book = await books.findOneAndUpdate(
            { _id: objectId(id), status: BookStatus.ACTIVE, stock: { $gte: quantity } },
            { $inc: { stock: -quantity, soldCount: quantity } },
            { session, returnDocument: "after", runValidators: true },
          ).exec();
          if (!book) throw new Errors(HttpCode.BAD_REQUEST, Message.INSUFFICIENT_STOCK);
          const unitCents = Math.round(book.price * 100);
          cents += unitCents * quantity;
          if (!Number.isSafeInteger(cents)) invalidInput();
          lines.push({ productId: book._id, itemQuantity: quantity, itemPrice: unitCents / 100 });
          if (book.stock === 0) await books.updateOne({ _id: book._id }, { $set: { status: BookStatus.OUT_OF_STOCK } }, { session });
        }
        const deliveryFee = cents < 10000 ? 5 : 0;
        const [order] = await orders.create([{
          memberId, requestId, requestFingerprint, deliveryAddress, phoneNumber,
          orderTotal: cents / 100 + deliveryFee, deliveryFee,
          paymentStatus: PaymentStatus.PENDING, orderStatus: OrderStatus.PENDING,
        }], { session });
        await orderItems.insertMany(lines.map(line => ({ ...line, orderId: order._id })), { session });
        return order.toObject() as unknown as Order;
      });
    } catch (error) {
      // Two simultaneous retries may race on the unique request key.
      if ((error as { code?: number }).code === 11000) {
        const order = await existing();
        if (order) return order as unknown as Order;
      }
      throw error;
    }
  }

  public async getMyOrders(member: Member): Promise<Order[]> {
    return await orders.aggregate([
      { $match: { memberId: objectId(member._id) } }, { $sort: { createdAt: -1, _id: -1 } },
      { $lookup: { from: "orderItems", localField: "_id", foreignField: "orderId", as: "orderItems" } },
      { $lookup: { from: "books", localField: "orderItems.productId", foreignField: "_id", as: "productData" } },
      { $lookup: { from: "members", localField: "memberId", foreignField: "_id", as: "memberdata" } },
      { $project: { "memberdata.memberPassword": 0, requestFingerprint: 0, requestId: 0 } },
    ]).exec() as Order[];
  }

  public async updateOrder(member: Member, input: OrderUpdateInput): Promise<Order> {
    const data = record(input);
    if (data.orderStatus !== OrderStatus.CANCELLED) invalidInput();
    const memberId = objectId(member._id), orderId = objectId(data.orderId);
    return mongoose.connection.transaction(async session => {
      const order = await orders.findOne({ _id: orderId, memberId }).session(session).exec();
      if (!order) throw new Errors(HttpCode.NOT_FOUND, Message.NO_DATA_FOUND);
      if (order.orderStatus === OrderStatus.CANCELLED) return order.toObject() as unknown as Order;
      if (order.orderStatus !== OrderStatus.PENDING || order.paymentStatus !== PaymentStatus.PENDING) {
        throw new Errors(HttpCode.FORBIDDEN, Message.UPDATE_FAILED);
      }
      order.orderStatus = OrderStatus.CANCELLED;
      await order.save({ session });
      const lines = await orderItems.find({ orderId }).sort({ productId: 1 }).session(session).exec();
      for (const line of lines) {
        const book = await books.findByIdAndUpdate(line.productId,
          { $inc: { stock: line.itemQuantity, soldCount: -line.itemQuantity } }, { session, returnDocument: "after" }).exec();
        if (book && book.stock > 0 && book.status === BookStatus.OUT_OF_STOCK) {
          await books.updateOne({ _id: book._id }, { $set: { status: BookStatus.ACTIVE } }, { session });
        }
      }
      return order.toObject() as unknown as Order;
    });
  }
}
export default OrderService;
