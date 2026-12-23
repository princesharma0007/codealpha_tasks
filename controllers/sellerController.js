
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Product = require('../Models/Product');
const Order = require('../Models/order');
const { cookieOptions, credentialVersion, configured } = require('../middleware/sellerAuth');
const { saveImage, removeImage } = require('../middleware/sellerUpload');

exports.loginPage = (req, res) => res.render('seller-login', { message: '' });

exports.login = async (req, res) => {
    if (!configured()) return res.status(503).send('Seller not configured');

    const { username, password } = req.body;

    if (typeof username !== 'string' || typeof password !== 'string' ||
        Buffer.byteLength(password) > 72) {
        return res.status(400).send('Invalid credentials');
    }

    const valid = await bcrypt.compare(password, process.env.SELLER_PASSWORD_HASH);

    if (username !== process.env.SELLER_USERNAME || !valid) {
        return res.status(401).render('seller-login', { message: 'Invalid credentials' });
    }

    const token = jwt.sign(
        { version: credentialVersion() },
        process.env.SELLER_JWT_SECRET,
        {
            subject: process.env.SELLER_USERNAME,
            expiresIn: '8h',
            algorithm: 'HS256',
            issuer: 'cartforge-seller',
            audience: 'seller-dashboard'
        }
    );

    res.cookie('sellerSession', token, {
        ...cookieOptions(),
        maxAge: 8 * 60 * 60 * 1000
    });

    res.redirect('/seller/dashboard');
};

exports.logout = (req, res) => {
    res.clearCookie('sellerSession', cookieOptions());
    res.redirect('/seller/login');
};

exports.dashboard = async (req, res) => {
    const active = { archived: { $ne: true } };

    const [totalProducts, totalPaidOrders, revenue, lowStock, outOfStock, recentOrders] = await Promise.all([
        Product.countDocuments(active),
        Order.countDocuments({ status: 'paid' }),
        Order.aggregate([
            { $match: { status: 'paid' } },
            { $group: { _id: null, amount: { $sum: '$amount' } } }
        ]),
        Product.countDocuments({ ...active, stock: { $lt: 5 } }),
        Product.countDocuments({ ...active, stock: { $lte: 0 } }),
        Order.find().select('_id amount status createdAt deliveryType')
            .sort({ createdAt: -1 }).limit(10).lean()
    ]);

    res.render('seller-dashboard', {
        totalProducts,
        totalPaidOrders,
        totalRevenue: (revenue[0]?.amount || 0) / 100,
        lowStock,
        outOfStock,
        recentOrders
    });
};

exports.analyticsPage = (req, res) => res.render('seller-analytics');

exports.analytics = async (req, res) => {
    const revenueByDate = (format, limit) => Order.aggregate([
        { $match: { status: 'paid' } },
        {
            $group: {
                _id: { $dateToString: { format, date: '$createdAt', timezone: 'Asia/Kolkata' } },
                revenue: { $sum: { $divide: ['$amount', 100] } },
                orders: { $sum: 1 }
            }
        },
        { $sort: { _id: -1 } },
        { $limit: limit },
        { $sort: { _id: 1 } }
    ]);

    const [daily, monthly, products, statuses, sales] = await Promise.all([
        revenueByDate('%Y-%m-%d', 90),
        revenueByDate('%Y-%m', 12),

        Order.aggregate([
            { $match: { status: 'paid' } },
            { $unwind: '$items' },
            {
                $group: {
                    _id: '$items.product',
                    name: { $first: '$items.name' },
                    units: { $sum: '$items.quantity' },
                    revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } }
                }
            },
            { $sort: { units: -1 } },
            { $limit: 30 }
        ]),

        Order.aggregate([
            { $group: { _id: '$status', orders: { $sum: 1 } } },
            { $sort: { _id: 1 } }
        ]),

        Order.aggregate([
            { $match: { status: 'paid' } },
            { $sort: { createdAt: -1 } },
            { $limit: 100 },
            { $unwind: '$items' },
            {
                $project: {
                    _id: 0,
                    date: '$createdAt',
                    name: '$items.name',
                    quantity: '$items.quantity',
                    revenue: { $multiply: ['$items.price', '$items.quantity'] }
                }
            }
        ])
    ]);

    res.json({ daily, monthly, products, statuses, sales });
};

async function categories() {
    const list = await Product.distinct('category');
    return list.filter(c => typeof c === 'string' && c.trim()).sort();
}

exports.products = async (req, res) => {
    const products = await Product.find({ archived: { $ne: true } })
        .sort({ _id: -1 }).lean();

    res.render('seller-products', { products });
};

exports.productForm = async (req, res) => {
    let product = null;

    if (req.params.id) {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).send('Invalid ID');

        product = await Product.findOne({
            _id: req.params.id,
            archived: { $ne: true }
        });

        if (!product) return res.status(404).send('Product not found');
    }

    res.render('seller-product-form', {
        product,
        categories: await categories()
    });
};

async function productInput(body) {
    for (const field of ['name', 'description', 'category', 'price', 'stock']) {
        if (typeof body[field] !== 'string') return null;
    }

    const name = body.name.trim();
    const description = body.description.trim();
    const category = body.category.trim();
    const price = Number(body.price);
    const stock = Number(body.stock);

    if (!name || name.length > 150 || !description || description.length > 10000 ||
        !Number.isFinite(price) || price <= 0 || price > 10000000 ||
        !Number.isSafeInteger(stock) || stock > 1000000
       ) return null;

    const premium = {};
    // Older product form clients can continue submitting the original fields only.
    if (body.premiumOptions !== undefined) {
        if (body.premiumOptions !== '1' ||
            ![undefined, 'on'].includes(body.premiumDiscount) ||
            ![undefined, 'on'].includes(body.premiumEarlyAccess)) return null;
        premium.premiumDiscount = body.premiumDiscount === 'on';
        premium.premiumEarlyAccess = body.premiumEarlyAccess === 'on';
        premium.publicReleaseAt = null;
        if (body.publicReleaseAt) {
            if (typeof body.publicReleaseAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.publicReleaseAt)) return null;
            premium.publicReleaseAt = new Date(body.publicReleaseAt + '+05:30');
            if (!Number.isFinite(premium.publicReleaseAt.getTime())) return null;
            const releaseInIndia = premium.publicReleaseAt.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' })
                .replace(' ', 'T').slice(0, 16);
            if (releaseInIndia !== body.publicReleaseAt) return null;
        }
        if (premium.premiumEarlyAccess && !premium.publicReleaseAt) return null;
    }
    return { name, description, category, price, stock, ...premium };
}

exports.addProduct = async (req, res) => {
    const data = await productInput(req.body);

    if (!data || !req.file) {
        return res.status(400).send('Enter valid details and upload an image');
    }

    const image = await saveImage(req.file);

    try {
        await Product.create({ ...data, image });
    } catch (error) {
        await removeImage(image);
        throw error;
    }

    res.redirect('/seller/products');
};

exports.editProduct = async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).send('Invalid ID');
    }

    const data = await productInput(req.body);
    if (!data) return res.status(400).send('Invalid details');

    const image = await saveImage(req.file);
    if (image) data.image = image;

    let product;

    try {
        product = await Product.findOneAndUpdate(
            { _id: req.params.id, archived: { $ne: true } },
            { $set: data }
        );
    } catch (error) {
        await removeImage(image);
        throw error;
    }

    if (!product) {
        await removeImage(image);
        return res.status(404).send('Product not found');
    }

    if (image) await removeImage(product.image);

    res.redirect('/seller/products');
};

exports.deleteProduct = async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(400).send('Invalid ID');
    }

    const product = await Product.findOneAndUpdate(
        { _id: req.params.id, archived: { $ne: true } },
        { $set: { archived: true, stock: 0 } }
    );

    if (!product) return res.status(404).send('Product not found');

    res.redirect('/seller/products');
};

exports.inventory = async (req, res) => {
    const search = typeof req.query.search === 'string'? req.query.search.trim().slice(0, 150) : '';

    const availability = typeof req.query.availability === 'string'? req.query.availability : '';

    const filter = { archived: { $ne: true } };

    if (search) {
        const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.name = { $regex: safeSearch, $options: 'i' };
    }

    if (availability === 'out') filter.stock = { $lte: 0 };
    if (availability === 'low') filter.stock = { $gt: 0, $lt: 5 };
    if (availability === 'available') filter.stock = { $gt: 0 };

    const products = await Product.find(filter).sort({ stock: 1, name: 1 }).lean();

    const result = await Product.aggregate([
        { $match: { archived: { $ne: true } } },
        {
            $group: {
                _id: null,
                products: { $sum: 1 },
                units: { $sum: '$stock' },
                low: { $sum: { $cond: [{ $lt: ['$stock', 5] }, 1, 0] } },
                out: { $sum: { $cond: [{ $lte: ['$stock', 0] }, 1, 0] } }
            }
        }
    ]);

    res.render('seller-inventory', {
        products,
        search,
        availability,
        summary: result[0] || { products: 0, units: 0, low: 0, out: 0 }
    });
};

exports.updateStock = async (req, res) => {
    const stock = Number(req.body.stock);

    if (!mongoose.isValidObjectId(req.params.id) ||
        typeof req.body.stock !== 'string' ||
        !Number.isSafeInteger(stock) || stock > 1000000) {
        return res.status(400).send('Invalid product ID or stock');
    }

    const product = await Product.findOneAndUpdate(
        { _id: req.params.id, archived: { $ne: true } },
        { $set: { stock } }
    );

    if (!product) return res.status(404).send('Product not found');

    res.redirect('/seller/inventory');
};
