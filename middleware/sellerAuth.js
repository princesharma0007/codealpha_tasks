
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const cookieOptions = () => ({
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/seller'
});

function credentialVersion() {
    const password = process.env.SELLER_PASSWORD_HASH || '';
    return crypto.createHash('sha256').update(password).digest('hex');
}

function configured() {
    const username = process.env.SELLER_USERNAME;
    const password = process.env.SELLER_PASSWORD_HASH || '';
    const secret = process.env.SELLER_JWT_SECRET || '';

    return username === 'seller' && secret.length >= 32 &&
        secret !== process.env.JWT_SECRET &&
        (process.env.NODE_ENV !== 'production' ||
         process.env.SELLER_PASSWORD_CHANGED === 'true');
}

function sellerAuth(req, res, next) {
    if (!configured()) {
        return res.status(503).send('Seller not configured');
    }

    try {
        const token = req.cookies?.sellerSession;

        const seller = jwt.verify(token, process.env.SELLER_JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: 'cartforge-seller',
            audience: 'seller-dashboard'
        });

        if (seller.sub !== process.env.SELLER_USERNAME ||
            seller.version !== credentialVersion()) {
            return res.status(401).send('Seller login required');
        }

        req.seller = seller.sub;
        next();

    } catch (error) {
        if (req.method === 'GET') return res.redirect('/seller/login');
        return res.status(401).send('Seller login required');
    }
}

module.exports = { sellerAuth, cookieOptions, credentialVersion, configured };
