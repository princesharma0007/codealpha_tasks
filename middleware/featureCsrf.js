const crypto = require('crypto');

function featureCsrf(req, res, next){
    const seller = req.baseUrl === '/seller';
    const name = seller ? 'sellerCsrf' : 'subscriptionCsrf';
    const secret = seller ? process.env.SELLER_JWT_SECRET : process.env.JWT_SECRET;
    const session = seller ? req.cookies?.sellerSession : req.cookies?.token;

    if (!secret) return res.status(503).send('Security configuration missing');

    const sign = value => crypto.createHmac('sha256', secret)
        .update(value + ':' + (session || '')).digest('hex');

    let token = req.cookies?.[name];
    const parts = typeof token === 'string' ? token.split('.') : [];

const valid = parts.length === 2 &&  parts[1] === sign(parts[0]);

    if (req.method === 'GET' || req.method === 'HEAD'){
        if (!valid) {
            const random = crypto.randomBytes(32).toString('hex');
            token = random + '.' + sign(random);

            res.cookie(name, token, {
                httpOnly: true,
                sameSite: 'strict',
                secure: process.env.NODE_ENV === 'production',
                path: seller ? '/seller' : '/subscription',
                maxAge: 8 * 60 * 60 * 1000
            });
        }

        res.locals.csrfToken = token;
        return next();
    }

    const submitted = req.get('X-CSRF-Token') || req.body?._csrf;

    if (!valid || typeof submitted !== 'string' ||
        !/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(submitted) ||
        !crypto.timingSafeEqual(Buffer.from(submitted), Buffer.from(token))) {
        return res.status(403).send('Invalid CSRF token');
    }

    res.locals.csrfToken = token;
    next();
}

module.exports = featureCsrf;