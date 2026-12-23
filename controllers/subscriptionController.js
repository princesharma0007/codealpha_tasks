
const crypto = require('crypto');
const Razorpay = require('razorpay');
const Subscription = require('../Models/Subscription');
const Order = require('../Models/order');

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
});

const PRICE = 9900;
const DAYS_30 = 30 * 24 * 60 * 60 * 1000;

const pincodes = () => (process.env.EXPRESS_PINCODES || '').split(',').map(p => p.trim()).filter(Boolean);

exports.deliveryFor = async (userId, address) => {
    const active = await Subscription.exists({
        user: userId,
        expiresAt: { $gt: new Date() }
    });

    if (!active || !pincodes().includes(address?.pincode)) {
        return { deliveryType: 'standard' };
    }

    return {
        deliveryType: 'express',
        estimatedDelivery: '2–3 days (estimate, not guaranteed)'
    };
};

exports.page = async (req, res) => {
    const subscription = await Subscription.findOne({ user: req.user._id }).lean();

    const savings = await Order.aggregate([
        { $match: { user: req.user._id, status: 'paid', fulfillmentStatus: { $nin: ['stock_issue', 'review_required'] } } },
        { $unwind: '$items' },
        { $group: { _id: null, paise: { $sum: { $multiply: [
            { $ifNull: ['$items.premiumSavingsPerUnitPaise', 0] }, '$items.quantity'
        ] } } } }
    ]);
    const remainingDays = subscription?.expiresAt > new Date()
        ? Math.ceil((subscription.expiresAt - new Date()) / (24 * 60 * 60 * 1000)) : 0;

    res.render('subscription', {
        user: req.user,
        subscription,
        remainingDays,
        totalSavings: (savings[0]?.paise || 0) / 100,
        active: !!subscription?.expiresAt && subscription.expiresAt > new Date(),
        pincodes: pincodes()
    });
};

exports.createOrder = async (req, res) => {
    try {
        const order = await razorpay.orders.create({
            amount: PRICE,
            currency: 'INR',
            receipt: 'express_' + crypto.randomBytes(9).toString('hex')
        });

        const purchase = {
            razorpayOrderId: order.id,
            amount: PRICE,
            currency: 'INR',
            status: 'pending'
        };

        try {
            await Subscription.updateOne(
                { user: req.user._id },
                {
                    $setOnInsert: { user: req.user._id },
                    $push: { purchases: purchase }
                },
                { upsert: true, runValidators: true }
            );
        } catch (error) {
            if (error.code !== 11000) throw error;

            await Subscription.updateOne(
                { user: req.user._id },
                { $push: { purchases: purchase } },
                { runValidators: true }
            );
        }

        res.json({
            key: process.env.RAZORPAY_KEY_ID,
            orderId: order.id,
            amount: PRICE,
            currency: 'INR'
        });
    } catch (error) {
        res.status(502).json({ message: 'Could not start payment' });
    }
};

async function activatePurchase(userId, orderId, payment) {
    const subscription = await Subscription.findOne({
        user: userId,
        'purchases.razorpayOrderId': orderId
    });

    const purchase = subscription?.purchases.find(
        p => p.razorpayOrderId === orderId
    );

    if (!purchase) return { status: 404, message: 'Purchase not found' };

    if (payment.order_id !== orderId || payment.status !== 'captured' ||
        payment.amount !== PRICE || payment.currency !== 'INR' ||
        purchase.amount !== PRICE || purchase.currency !== 'INR') {
        return { status: 400, message: 'Invalid payment' };
    }

    if (purchase.status === 'paid') {
        if (purchase.razorpayPaymentId !== payment.id) {
            return { status: 409, message: 'Already paid with another payment' };
        }
        return { status: 200, message: 'Already activated' };
    }

    const now = new Date();

    const updated = await Subscription.findOneAndUpdate(
        {
            user: userId,
            purchases: {
                $elemMatch: { razorpayOrderId: orderId, status: 'pending' }
            }
        },
        [{
            $set: {
                startedAt: {
                    $cond: [{ $gt: ['$expiresAt', now] }, '$startedAt', now]
                },
                expiresAt: {
                    $add: [
                        { $cond: [{ $gt: ['$expiresAt', now] }, '$expiresAt', now] },
                        DAYS_30
                    ]
                },
                purchases: {
                    $map: {
                        input: '$purchases',
                        as: 'p',
                        in: {
                            $cond: [
                                { $eq: ['$$p.razorpayOrderId', orderId] },
                                {
                                    $mergeObjects: [
                                        '$$p',
                                        {
                                            status: 'paid',
                                            razorpayPaymentId: payment.id,
                                            paidAt: now
                                        }
                                    ]
                                },
                                '$$p'
                            ]
                        }
                    }
                }
            }
        }],
        { returnDocument: 'after', updatePipeline: true }
    );

    if (!updated) {
        const current = await Subscription.findOne({ user: userId });
        const paid = current?.purchases.find(p => p.razorpayOrderId === orderId);

        if (paid?.status === 'paid' && paid.razorpayPaymentId === payment.id) {
            return { status: 200, message: 'Already activated' };
        }
        return { status: 409, message: 'Purchase status changed' };
    }

    return { status: 200, message: 'Express activated for 30 days' };
}

exports.verifyPayment = async (req, res) => {
    const { razorpay_order_id: orderId, razorpay_payment_id: paymentId,
        razorpay_signature: signature } = req.body;

    if (typeof orderId !== 'string' || typeof paymentId !== 'string' ||  typeof signature !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(signature)) {
        return res.status(400).json({ message: 'Invalid payment details' });
    }

    const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(orderId + '|' + paymentId).digest();

    if (!crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'))) {
        return res.status(400).json({ message: 'Invalid signature' });
    }

    try {
        const payment = await razorpay.payments.fetch(paymentId);
        if (payment.id !== paymentId) {
            return res.status(400).json({ message: 'Payment ID mismatch' });
        }

        const result = await activatePurchase(req.user._id, orderId, payment);
        res.status(result.status).json({
            success: result.status === 200,
            message: result.message
        });
    } catch (error) {
        console.error('Subscription verification failed:', error.name, error.message);
        res.status(502).json({ message: 'Verification interrupted. Use Check payment to recover this purchase without paying again.' });
    }
};

exports.recoverPayment = async (req, res) => {
    const orderId = req.params.orderId;

    if (typeof orderId !== 'string' ) {
        return res.status(400).json({ message: 'Invalid order ID' });
    }

    try {
        const owned = await Subscription.exists({
            user: req.user._id,
            'purchases.razorpayOrderId': orderId
        });

        if (!owned) return res.status(404).json({ message: 'Purchase not found' });

        const payments = await razorpay.orders.fetchPayments(orderId);
        const captured = payments.items.find(p => p.status === 'captured');

        if (!captured) return res.status(409).json({ message: 'No captured payment yet' });

        const result = await activatePurchase(req.user._id, orderId, captured);

        res.status(result.status).json({
            success: result.status === 200,
            message: result.message
        });
    } catch (error) {
        console.error('Subscription recovery failed:', error.name, error.message);
        res.status(502).json({ message: 'Could not check payment. Try Check payment again later; do not pay again.' });
    }
};
