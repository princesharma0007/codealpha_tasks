const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

// No .env or real payment/email transport is used. MongoDB is isolated in a temporary directory.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.SELLER_JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.SELLER_USERNAME = 'seller';
process.env.SELLER_PASSWORD_CHANGED = 'true';
process.env.RAZORPAY_KEY_ID = 'rzp_test_premium';
process.env.RAZORPAY_KEY_SECRET = crypto.randomBytes(32).toString('hex');
process.env.EXPRESS_PINCODES = '110001';
const payments = new Map();
const gatewayOrders = new Map();
let counter = 0;
class FakeRazorpay {
    orders = {
        create: async data => {
            const order = { ...data, id: 'order_test' + (++counter) };
            gatewayOrders.set(order.id, order);
            return order;
        },
        fetchPayments: async id => ({ items: [...payments.values()].filter(payment => payment.order_id === id) })
    };
    payments = { fetch: async id => payments.get(id) };
}
require('razorpay');
require.cache[require.resolve('razorpay')].exports = FakeRazorpay;
const Product = require('../Models/Product');
const User = require('../Models/User');
const Order = require('../Models/order');
const Subscription = require('../Models/Subscription');
const seller = require('../controllers/sellerController');
const { mailer } = require('../services/authService');
let emailText = '';
mailer.sendMail = async mail => { emailText = mail.text; };
const DAY = 86400000;
let mongo, bootstrap, server, base, app, member, ordinary, selected, regular, early, sellerPassword;

function cookie(user) {
    return 'token=' + jwt.sign({ id: user.id, version: user.tokenVersion }, process.env.JWT_SECRET);
}
async function request(url, options = {}, user) {
    return fetch(base + url, { ...options, headers: { ...(options.headers || {}), ...(user ? { Cookie: cookie(user) } : {}) }, redirect: 'manual' });
}
async function post(url, body, user) {
    return request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, user);
}
async function setCart(user, items) {
    await User.updateOne({ _id: user.id }, { $set: { cart: items.map(([product, quantity]) => ({ product: product._id, quantity })) } });
}
async function productOrder(user, route = '/checkout/create-order', body = {}) {
    return post(route, { addressId: String(user.addresses[0]._id), ...body }, user);
}
function captured(orderId, amount, overrides = {}) {
    const id = 'pay_test' + (++counter);
    payments.set(id, { id, order_id: orderId, amount, currency: 'INR', status: 'captured', ...overrides });
    return { razorpay_order_id: orderId, razorpay_payment_id: id,
        razorpay_signature: crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(orderId + '|' + id).digest('hex') };
}
async function subscriptionPage(user) {
    const response = await request('/subscription', {}, user);
    assert.equal(response.status, 200);
    const html = await response.text();
    const token = html.match(/id="subscription-csrf" value="([^"]+)"/)[1];
    const csrfCookie = response.headers.getSetCookie().find(value => value.startsWith('subscriptionCsrf=')).split(';')[0];
    return { html, token, cookies: cookie(user) + '; ' + csrfCookie };
}
async function subscriptionPost(url, body, security) {
    return request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: security.cookies,
        'X-CSRF-Token': security.token }, body: JSON.stringify(body) });
}
async function newUser(name) {
    return User.create({ username: name, email: name.toLowerCase() + '@test.invalid', password: await bcrypt.hash('test-customer-password', 4),
        isVerified: true, addresses: [{ fullName: name, phone: '9876543210', addressLine1: 'Test street', city: 'Delhi', state: 'Delhi', pincode: '110001' }] });
}

before(async () => {
    sellerPassword = crypto.randomBytes(12).toString('hex');
    process.env.SELLER_PASSWORD_HASH = await bcrypt.hash(sellerPassword, 4);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cartforge-premium-test-'));
    mongo = spawn('mongod', ['--dbpath', folder, '--port', '27059', '--bind_ip', '127.0.0.1', '--nounixsocket', '--replSet', 'cartforgePremiumTest',
        '--quiet', '--logpath', path.join(folder, 'mongo.log')], { stdio: 'ignore' });
    mongo.on('error', error => console.error('Cannot start test MongoDB:', error.message));
    bootstrap = await mongoose.createConnection('mongodb://127.0.0.1:27059/?directConnection=true', { serverSelectionTimeoutMS: 10000 }).asPromise();
    await bootstrap.db.admin().command({ replSetInitiate: { _id: 'cartforgePremiumTest', members: [{ _id: 0, host: '127.0.0.1:27059' }] } });
    for (let attempt = 0; attempt < 150; attempt++) {
        if ((await bootstrap.db.admin().command({ hello: 1 })).isWritablePrimary) break;
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    await bootstrap.close(); bootstrap = null;
    await mongoose.connect('mongodb://127.0.0.1:27059/?replicaSet=cartforgePremiumTest', { dbName: 'premium_tests_' + process.pid });
    await Promise.all([Product.init(), User.init(), Order.init(), Subscription.init()]);
    member = await newUser('Member'); ordinary = await newUser('Ordinary');
    await Subscription.create({ user: member._id, startedAt: new Date(), expiresAt: new Date(Date.now() + 10 * DAY),
        purchases: [{ razorpayOrderId: 'order_membership', razorpayPaymentId: 'pay_membership', amount: 9900, status: 'paid' }] });
    await Subscription.create({ user: ordinary._id,
        purchases: [{ razorpayOrderId: 'order_pending_membership', amount: 9900, status: 'pending' }] });
    selected = await Product.create({ name: 'Selected product', description: 'Description', category: 'Test', image: '', price: 199.99, stock: 50, premiumDiscount: true });
    regular = await Product.create({ name: 'Regular product', description: 'Description', category: 'Test', image: '', price: 80, stock: 50 });
    early = await Product.create({ name: 'Early product', description: 'Description', category: 'Test', image: '', price: 100, stock: 50,
        premiumEarlyAccess: true, publicReleaseAt: new Date(Date.now() + DAY) });
    app = express(); app.set('views', path.join(__dirname, '../views'));
    const filename = path.join(__dirname, '../server.js');
    const { createRequire } = require('node:module'); const localRequire = createRequire(filename);
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        require(name) {
            if (name === 'dotenv') return { config() {} };
            if (name === 'express') return Object.assign(() => app, express);
            if (name === './config/db') return () => new Promise(() => {});
            return localRequire(name);
        }, __dirname: path.dirname(filename), process, console, Date
    }, { filename });
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (bootstrap) await bootstrap.close();
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    if (mongo && mongo.exitCode === null) { const exited = new Promise(resolve => mongo.once('exit', resolve)); mongo.kill('SIGTERM'); await exited; }
});

test('ordinary/guest pages and original prices are unchanged; active members see original and discounted prices', async () => {
    for (const route of ['/dashboard', '/products', '/products/' + selected.id, '/cart']) {
        for (const user of [undefined, ordinary, member]) {
            const response = await request(route, {}, user);
            assert.equal(response.status, 200, route);
            const html = await response.text();
            if (route !== '/cart') {
                assert.equal(html.includes('Premium 5% off'), user === member);
                if (user === member) assert.ok(html.includes('189.99'));
                else assert.ok(html.includes('199.99'));
            }
        }
    }
    const plain = Product.premiumOffer(regular, true);
    assert.equal(plain.price, 80); assert.equal(plain.savingsPerUnitPaise, 0);
    assert.equal(Product.premiumOffer(selected, false).price, 199.99);
    const response = await request('/products/more?cursor=ffffffffffffffffffffffff', {}, member);
    assert.equal(response.status, 200);
    assert.ok((await response.json()).html.includes('Premium 5% off'));
});

test('both order endpoints calculate one 5% discount in paise, ignore submitted prices, and snapshot purchase prices', async () => {
    await setCart(member, [[selected, 2], [regular, 1]]);
    for (const route of ['/checkout/create-order', '/payment/create-order']) {
        const response = await productOrder(member, route, { price: 1, discount: 99, amount: 1, hasActiveExpress: false });
        assert.equal(response.status, 200);
        const data = await response.json();
        assert.equal(data.amount, 45998);
        assert.equal(gatewayOrders.get(data.orderId).amount, 45998);
        const order = await Order.findOne({ razorpayOrderId: data.orderId });
        assert.equal(order.items[0].price, 189.99);
        assert.equal(order.items[0].originalPrice, 199.99);
        assert.equal(order.items[0].premiumSavingsPerUnitPaise, 1000);
        assert.equal(order.items[1].price, 80);
        assert.equal(order.items[1].premiumSavingsPerUnitPaise, undefined);
        assert.equal((await Product.findById(selected.id)).price, 199.99);
        assert.equal(order.deliveryType, 'express');
    }
    await setCart(ordinary, [[selected, 2], [regular, 1]]);
    const response = await productOrder(ordinary, '/checkout/create-order', { hasActiveExpress: true, premiumDiscount: true, amount: 1 });
    assert.equal((await response.json()).amount, 47998);
});

test('cart and checkout previews match backend totals; actual payment, stock deduction and savings remain idempotent', async () => {
    for (const route of ['/cart', '/checkout']) {
        const response = await request(route, {}, member);
        assert.equal(response.status, 200);
        const html = await response.text();
        assert.ok(html.includes('459.98'));
        assert.ok(html.includes(route === '/cart' ? '189.99' : '379.98'));
    }
    const result = await productOrder(member);
    const data = await result.json();
    const payment = captured(data.orderId, data.amount);
    const stock = (await Product.findById(selected.id)).stock;
    const verified = await Promise.all([post('/checkout/verify-payment', payment, member), post('/payment/verify', payment, member)]);
    verified.forEach(response => assert.equal(response.status, 200));
    assert.equal((await Product.findById(selected.id)).stock, stock - 2);
    assert.equal((await User.findById(member.id)).cart.length, 0);
    const dashboard = await subscriptionPage(member);
    assert.ok(dashboard.html.includes('Total Premium savings: ₹20'));
    assert.ok(dashboard.html.includes('Remaining days: 10'));
    assert.ok(dashboard.html.includes('★ Premium'));
    const repeated = await post('/checkout/verify-payment', payment, member);
    assert.equal(repeated.status, 200);
    const second = await subscriptionPage(member);
    assert.ok(second.html.includes('Total Premium savings: ₹20'));
    const history = await request('/orders', {}, member);
    const html = await history.text();
    assert.ok(html.includes('purchased at ₹189.99'));
    assert.ok(html.includes('original ₹199.99'));
});

test('savings exclude pending/failed/stock-review orders and product price changes do not rewrite past savings', async () => {
    for (const [status, fulfillmentStatus] of [['pending', undefined], ['failed', undefined], ['paid', 'stock_issue'], ['paid', 'review_required']]) {
        await Order.create({ user: member._id, items: [{ product: selected._id, name: selected.name, price: 1, quantity: 1,
            originalPrice: 100, premiumSavingsPerUnitPaise: 9900 }], amount: 100, status, fulfillmentStatus,
            razorpayOrderId: 'order_excluded' + (++counter) });
    }
    await Product.updateOne({ _id: selected.id }, { $set: { price: 250 } });
    const dashboard = await subscriptionPage(member);
    assert.ok(dashboard.html.includes('Total Premium savings: ₹20'));
    await Product.updateOne({ _id: selected.id }, { $set: { price: 199.99 } });
});

test('Early Access is viewable, protected on add-to-cart and both order endpoints, then publicly purchasable after release', async () => {
    let response = await request('/products/' + early.id, {}, ordinary);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('Premium members only until release'));
    response = await post('/cart/add', { productId: early.id }, ordinary);
    assert.equal(response.status, 403);
    response = await post('/cart/add', { productId: early.id }, member);
    assert.equal(response.status, 200);
    for (const route of ['/checkout/create-order', '/payment/create-order']) {
        response = await productOrder(member, route);
        assert.equal(response.status, 200);
    }
    const { deliveryFor } = require('../controllers/subscriptionController');
    assert.equal((await deliveryFor(member._id, { pincode: '110001' })).deliveryType, 'express');
    assert.equal((await deliveryFor(member._id, { pincode: '999999' })).deliveryType, 'standard');
    await setCart(ordinary, [[early, 1]]);
    const before = gatewayOrders.size;
    for (const route of ['/checkout/create-order', '/payment/create-order']) {
        response = await productOrder(ordinary, route, { premium: true });
        assert.equal(response.status, 403);
    }
    assert.equal(gatewayOrders.size, before);
    response = await request('/cart', {}, ordinary);
    assert.ok((await response.text()).includes('Premium Early Access —'));
    await Product.updateOne({ _id: early.id }, { $set: { publicReleaseAt: new Date(Date.now() - 1000) } });
    response = await post('/cart/add', { productId: early.id }, ordinary);
    assert.equal(response.status, 200);
    response = await productOrder(ordinary);
    assert.equal(response.status, 200);
    await Product.updateOne({ _id: early.id }, { $set: { publicReleaseAt: new Date(Date.now() + DAY) } });
});

test('expiry removes discounts, Early Access, badge and express eligibility while historical savings remain', async () => {
    await Subscription.updateOne({ user: member.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await setCart(member, [[selected, 1]]);
    let response = await productOrder(member, '/payment/create-order', { hasActiveExpress: true });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.amount, 19999);
    assert.equal((await Order.findOne({ razorpayOrderId: data.orderId })).deliveryType, 'standard');
    response = await request('/products', {}, member);
    const html = await response.text();
    assert.ok(!html.includes('★ Premium</span>'));
    assert.ok(!html.includes('Premium 5% off'));
    response = await post('/cart/add', { productId: early.id }, member);
    assert.equal(response.status, 403);
    const dashboard = await subscriptionPage(member);
    assert.ok(dashboard.html.includes('Remaining days: 0'));
    assert.ok(dashboard.html.includes('Total Premium savings: ₹20'));
});

test('subscription stays ₹99/30 days, rejects failed/invalid payments, and renewal/recovery activate once', async () => {
    const security = await subscriptionPage(member);
    let response = await subscriptionPost('/subscription/create-order', { amount: 1 }, security);
    assert.equal(response.status, 200);
    const order = await response.json();
    assert.equal(order.amount, 9900);
    response = await subscriptionPost('/subscription/verify-payment', captured(order.orderId, 9900, { status: 'failed' }), security);
    assert.equal(response.status, 400);
    const payment = captured(order.orderId, 9900);
    response = await subscriptionPost('/subscription/verify-payment', { ...payment, razorpay_signature: '0'.repeat(64) }, security);
    assert.equal(response.status, 400);
    response = await subscriptionPost('/subscription/verify-payment', payment, security);
    assert.equal(response.status, 200);
    let sub = await Subscription.findOne({ user: member.id });
    assert.equal(sub.expiresAt - sub.startedAt, 30 * DAY);
    const expiry = sub.expiresAt.getTime();
    response = await subscriptionPost('/subscription/verify-payment', payment, security);
    assert.equal(response.status, 200);
    assert.equal((await Subscription.findOne({ user: member.id })).expiresAt.getTime(), expiry);
    response = await subscriptionPost('/subscription/create-order', {}, security);
    const renewal = await response.json();
    captured(renewal.orderId, 9900);
    response = await subscriptionPost('/subscription/recover/' + renewal.orderId, {}, security);
    assert.equal(response.status, 200);
    sub = await Subscription.findOne({ user: member.id });
    assert.equal(sub.expiresAt.getTime(), expiry + 30 * DAY);
    const { html } = await subscriptionPage(member);
    assert.ok(html.includes('★ Premium'));
    assert.ok(html.includes('Total Premium savings: ₹20'));
});

test('seller form adds validated Premium options and old product submissions preserve those options', async () => {
    async function edit(body) {
        const res = { code: 200, status(code) { this.code = code; return this; }, send(message) { this.message = message; return this; }, redirect() { this.code = 302; } };
        await seller.editProduct({ params: { id: selected.id }, body, file: undefined }, res);
        return res;
    }
    const original = { name: selected.name, description: 'Description', category: 'Test', price: '199.99', stock: '50' };
    let response = await edit({ ...original, premiumOptions: '1', premiumDiscount: 'on', premiumEarlyAccess: 'on', publicReleaseAt: '2030-01-01T10:00' });
    assert.equal(response.code, 302);
    let product = await Product.findById(selected.id);
    assert.equal(product.premiumDiscount, true);
    assert.equal(product.premiumEarlyAccess, true);
    assert.equal(product.publicReleaseAt.toISOString(), '2030-01-01T04:30:00.000Z');
    response = await edit(original);
    assert.equal(response.code, 302);
    assert.equal((await Product.findById(selected.id)).premiumEarlyAccess, true);
    response = await edit({ ...original, premiumOptions: '1', premiumEarlyAccess: 'on' });
    assert.equal(response.code, 400);
    response = await edit({ ...original, premiumOptions: '1', premiumEarlyAccess: 'on', publicReleaseAt: '2030-02-31T10:00' });
    assert.equal(response.code, 400);
    response = await edit({ ...original, premiumOptions: '1', premiumDiscount: { $ne: false } });
    assert.equal(response.code, 400);
    response = await edit({ ...original, premiumOptions: '1' });
    assert.equal(response.code, 302);
    assert.equal((await Product.findById(selected.id)).premiumDiscount, false);
});

test('seller authorization/CSRF, customer signup/login, guest cart sync and stock warnings still work', async () => {
    let response = await request('/seller/products', {}, ordinary);
    assert.equal(response.status, 302);
    response = await request('/seller/products', { method: 'POST' }, ordinary);
    assert.equal(response.status, 401);
    response = await request('/seller/login');
    let html = await response.text();
    const token = html.match(/name="_csrf" value="([^"]+)"/)[1];
    const csrfCookie = response.headers.getSetCookie()[0].split(';')[0];
    response = await request('/seller/login', { method: 'POST', headers: { Cookie: csrfCookie }, body: new URLSearchParams({ username: 'seller', password: sellerPassword }) });
    assert.equal(response.status, 403);
    response = await request('/seller/login', { method: 'POST', headers: { Cookie: csrfCookie }, body: new URLSearchParams({ _csrf: token, username: 'seller', password: sellerPassword }) });
    assert.equal(response.status, 302);
    const sellerCookie = response.headers.getSetCookie().find(value => value.startsWith('sellerSession=')).split(';')[0];
    response = await request('/seller/products/' + regular.id + '/edit', { headers: { Cookie: sellerCookie } });
    assert.equal(response.status, 200);
    html = await response.text(); assert.ok(html.includes('premiumOptions'));
    response = await post('/signup', { username: 'New customer', email: 'new@test.invalid', password: 'test-password-new' });
    assert.equal(response.status, 200);
    response = await request('/verify-email/' + emailText.split('/verify-email/')[1]);
    assert.equal(response.status, 302);
    response = await post('/login', { email: 'new@test.invalid', password: 'test-password-new' });
    assert.equal(response.status, 302);
    await setCart(ordinary, []);
    response = await post('/cart/sync', { items: [{ productId: regular.id, quantity: 2 }] }, ordinary);
    assert.equal(response.status, 200);
    assert.equal((await User.findById(ordinary.id)).cart[0].quantity, 2);
    await Product.updateOne({ _id: regular.id }, { $set: { stock: 0 } });
    response = await request('/cart?items=' + encodeURIComponent(JSON.stringify([{ productId: regular.id, quantity: 1 }])));
    assert.equal(response.status, 200);
    html = await response.text(); assert.ok(html.includes('Out of Stock')); assert.ok(html.includes('id="checkout-button" disabled'));
    await Product.updateOne({ _id: regular.id }, { $set: { stock: 50 } });
});


test('competing captured orders still prevent overselling and record the paid stock exception without false savings', async () => {
    await Product.updateOne({ _id: regular.id }, { $set: { stock: 5 } });
    await setCart(member, [[regular, 3]]);
    await setCart(ordinary, [[regular, 3]]);
    const left = await productOrder(member);
    const right = await productOrder(ordinary, '/payment/create-order');
    assert.equal(left.status, 200); assert.equal(right.status, 200);
    const a = await left.json(); const b = await right.json();
    const outcomes = await Promise.all([
        post('/checkout/verify-payment', captured(a.orderId, a.amount), member),
        post('/payment/verify', captured(b.orderId, b.amount), ordinary)
    ]);
    assert.deepEqual(outcomes.map(response => response.status).sort(), [200, 409]);
    assert.equal((await Product.findById(regular.id)).stock, 2);
    const exception = await outcomes.find(response => response.status === 409).json();
    assert.equal(exception.paymentCaptured, true);
    assert.equal((await Order.findById(exception.orderId)).fulfillmentStatus, 'stock_issue');
    const dashboard = await subscriptionPage(member);
    assert.ok(dashboard.html.includes('Total Premium savings: ₹20'));
});
