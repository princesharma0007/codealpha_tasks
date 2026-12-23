const mongoose = require("mongoose");
const Product = require("./Product");
const User = require("./User");
const orderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    items: [
      {
        product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        name: String,
        price: Number,
        originalPrice: Number,
        premiumSavingsPerUnitPaise: Number,
        quantity: Number,
      },
    ],
    address: {
      fullName: String,
      phone: String,
      addressLine1: String,
      addressLine2: String,
      landmark: String,
      city: String,
      state: String,
      pincode: String,
    },
    deliveryType: { type: String, enum: ["standard", "express"] },
    estimatedDelivery: String,
    amount: { type: Number, required: true }, // paisa
    razorpayOrderId: { type: String, required: true, unique: true },
    razorpayPaymentId: { type: String, default: "" },
    fulfillmentStatus: { type: String, enum: ["fulfilled", "stock_issue", "review_required"] },
    status: {
      type: String,
      enum: ["pending", "paid", "failed"],
      default: "pending",
    },
  },
  { timestamps: true },
);
// Stock, order status and cart cleanup must commit together. MongoDB must support transactions.
orderSchema.statics.completeCapturedPayment = async function(orderId, paymentId) {
  const Order = this;
  let order;
  try {
    await mongoose.connection.transaction(async session => {
      order = await Order.findById(orderId).session(session);
      if (!order) throw new Error("Order not found");
      if (order.status === "paid") {
        if (order.razorpayPaymentId !== paymentId) throw new Error("Order already paid with another payment");
        return;
      }
      if (order.status !== "pending") throw new Error("Order is not pending");

      for (const item of order.items) {
        if (!Number.isInteger(item.quantity) || item.quantity < 1) {
          throw new Error("Invalid purchased quantity");
        }
        const updated = await Product.updateOne(
          { _id: item.product, archived: { $ne: true }, stock: { $gte: item.quantity } },
          { $inc: { stock: -item.quantity } },
          { session }
        );
        if (updated.modifiedCount !== 1) {
          const error = new Error("Insufficient stock after payment capture");
          error.code = "STOCK_SHORTAGE";
          throw error;
        }
      }

      order.status = "paid";
      order.razorpayPaymentId = paymentId;
      order.fulfillmentStatus = "fulfilled";
      await order.save({ session });

      const user = await User.findById(order.user).session(session);
      if (user) {
        for (const bought of order.items) {
          const cartItem = user.cart.find(item => String(item.product) === String(bought.product));
          if (cartItem) {
            cartItem.quantity -= bought.quantity;
            if (cartItem.quantity <= 0) user.cart.pull(cartItem._id);
          }
        }
        await user.save({ session });
      }
    });
  } catch (error) {
    console.error("Captured order fulfillment failed:", error.name, error.message);
    // The transaction rolls back all deductions. Never report a captured, unfulfilled order as completed.
    order = await Order.findOneAndUpdate(
      { _id: orderId, status: "pending" },
      { $set: { status: "paid", razorpayPaymentId: paymentId,
        fulfillmentStatus: error.code === "STOCK_SHORTAGE" ? "stock_issue" : "review_required" } },
      { returnDocument: "after" }
    ) || await Order.findById(orderId);
    if (!order || order.razorpayPaymentId !== paymentId) throw error;
  }
  return order;
};

module.exports = mongoose.model("Order", orderSchema);
