const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
  name: String,
  description: String,
  price: Number,
  category: String,
  image: String,
  stock: Number,
  premiumDiscount: { type: Boolean, default: false },
  premiumEarlyAccess: { type: Boolean, default: false },
  publicReleaseAt: Date,
  archived: { type: Boolean, default: false }
});

// Always start from the catalog price, never a browser price or an already discounted value.
productSchema.statics.premiumOffer = function(product, active = false, now = new Date()) {
  const originalPaise = Math.round(product.price * 100);
  const discounted = !!active && product.premiumDiscount === true;
  const priceInPaise = discounted ? Math.round(originalPaise * 95 / 100) : originalPaise;
  const release = product.publicReleaseAt && new Date(product.publicReleaseAt);
  const earlyAccess = product.premiumEarlyAccess === true &&
    (!release || !Number.isFinite(release.getTime()) || release > now);
  return {
    price: discounted ? priceInPaise / 100 : product.price,
    priceInPaise,
    discounted,
    savingsPerUnitPaise: discounted ? originalPaise - priceInPaise : 0,
    earlyAccess,
    canPurchase: !earlyAccess || !!active
  };
};

module.exports = mongoose.model('Product', productSchema);
