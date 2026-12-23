const express = require('express');
const seller = require('../controllers/sellerController');
const { sellerAuth } = require('../middleware/sellerAuth');
const csrf = require('../middleware/featureCsrf');
const { upload } = require('../middleware/sellerUpload');
const router = express.Router();

router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
});
router.get('/login', csrf, seller.loginPage);
router.post('/login', csrf, seller.login);
router.use(sellerAuth);
router.get('/dashboard', csrf, seller.dashboard);
router.get('/products', csrf, seller.products);
router.get('/products/new', csrf, seller.productForm);
router.get('/products/:id/edit', csrf, seller.productForm);
router.post('/products', upload.single('image'), csrf, seller.addProduct);
router.post('/products/:id/edit', upload.single('image'), csrf, seller.editProduct);
router.post('/products/:id/delete', csrf, seller.deleteProduct);
router.get('/inventory', csrf, seller.inventory);
router.post('/inventory/:id', csrf, seller.updateStock);
router.get('/analytics', csrf, seller.analyticsPage);
router.get('/analytics/data', seller.analytics);
router.post('/logout', csrf, seller.logout);
router.use((error, req, res, next) => {
    if (error.code?.startsWith('LIMIT_')) return res.status(400).send('Upload too large or too many fields. Images must be at most 3 MB.');
    console.error('Seller request failed:', error.message);
    res.status(error.status === 400 ? 400 : 500).send(error.status === 400 ? error.message : 'Could not complete seller request');
});

module.exports = router;
