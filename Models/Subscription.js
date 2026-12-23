const mongoose = require('mongoose');

const purchaseSchema = new mongoose.Schema({
    razorpayOrderId: { type: String, required: true },
    razorpayPaymentId: { type: String, default: '' },
    amount: { type: Number, required: true, default: 9900 }, // paise
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ['pending', 'paid'], default: 'pending' },
    createdAt: { type: Date, default: Date.now },
    paidAt: Date
}, { _id: false });

const subscriptionSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    startedAt: Date,
    expiresAt: Date,
    purchases: { type: [purchaseSchema], default: [] }
}, { timestamps: true });
subscriptionSchema.index({ 'purchases.razorpayOrderId': 1 }, { unique: true});

module.exports = mongoose.model('Subscription', subscriptionSchema);
