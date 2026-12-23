require('dotenv').config();
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const razorpay = require('razorpay');
const connectDB = require('./config/db');
const Subscription = require('./Models/Subscription');
const Product = require('./Models/Product');
const authRoutes = require('./routes/authroutes');
const productRoutes = require('./routes/productroutes');
const cartRoutes = require('./routes/cartRoutes');
const paymentRoutes = require('./routes/paymentroutes');
const checkoutRoutes = require('./routes/checkoutRoutes');
const sellerRoutes = require('./routes/sellerRoutes');
const subscriptionRoutes = require('./routes/subscriptionRoutes');

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'Public'), {
    setHeaders(res) { res.setHeader('X-Content-Type-Options', 'nosniff'); }
}));
app.set('view engine', 'ejs');
app.locals.premiumOffer = Product.premiumOffer;

// Check badge eligibility when a page is rendered, after its existing authentication has run.
const renderPage = app.render;
app.render = async function(view, options, callback) {
    const user = options.user || options._locals?.user;
    options.hasActiveExpress = false;
    if (user?._id) {
        try {
            options.hasActiveExpress = !!await Subscription.exists({
                user: user._id, expiresAt: { $gt: new Date() }
            });
        } catch (error) {
            console.error('Premium badge lookup failed:', error.message);
        }
    }
    if ((view === 'cart' || view === 'checkout') && Array.isArray(options.items) && options.hasActiveExpress) {
        options.total = options.items.reduce((sum, item) =>
            sum + Product.premiumOffer(item.product, true).priceInPaise * item.quantity, 0) / 100;
    }
    return renderPage.call(this, view, options, callback);
};

app.use('/seller', sellerRoutes);
app.use('/subscription', subscriptionRoutes);
app.use(authRoutes);
app.use(productRoutes);
app.use(cartRoutes);
app.use(checkoutRoutes);
app.use(paymentRoutes);

connectDB().then(() => app.listen(process.env.PORT || 7000, () => console.log('CARTFORGE started')))
  .catch(error => console.error('MongoDB connection failed:', error.message));
