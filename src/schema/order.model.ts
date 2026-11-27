import mongoose, { Schema } from "mongoose";
import { OrderStatus, PaymentStatus } from "../libs/enums/order.enums";

const orderSchema = new Schema(
  {
    requestId: { type: String },
    requestFingerprint: { type: String, select: false },
    memberId: {
      //ok
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Member",
    },

    orderTotal: {
      //ok
      type: Number,
      required: true,
    },

    deliveryFee: {
      type: Number, //ok
      default: 0,
      required: true,
    },

    paymentStatus: {
      //ok
      type: String,
      enum: Object.values(PaymentStatus),
      default: PaymentStatus.PENDING,
    },

    orderStatus: {
      //ok
      type: String,
      enum: Object.values(OrderStatus),
      default: OrderStatus.PENDING,
    },

    deliveryAddress: {
      type: String,
      required: true,
    },

    phoneNumber: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

orderSchema.index({ memberId: 1, requestId: 1 }, {
  unique: true, partialFilterExpression: { requestId: { $type: "string" } },
});

export default mongoose.model("Order", orderSchema);
