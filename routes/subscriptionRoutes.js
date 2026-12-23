const express = require('express');
const isAuthenticated = require('../middleware/isAuthenticated');
const csrf = require('../middleware/featureCsrf');
const subscription = require('../controllers/subscriptionController');
const router = express.Router();
router.use(isAuthenticated);
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(csrf);
router.get('/', subscription.page);
router.post('/create-order', subscription.createOrder);
router.post('/verify-payment', subscription.verifyPayment);
router.post('/recover/:orderId', subscription.recoverPayment);
router.use((error, req, res, next) => {
    console.error('Subscription request failed:', error.message);
    res.status(500).json({ message: 'Could not complete subscription request' });
});
module.exports = router;
