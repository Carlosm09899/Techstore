const mongoose = require('mongoose');

const couponSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  amount: { type: Number, required: true, min: 0.01 },
  description: { type: String, required: true, trim: true, maxlength: 300 },
  status: { type: String, enum: ['available', 'reserved', 'redeemed'], default: 'available', index: true },
  reservationId: { type: String, default: null },
  reservedUntil: { type: Date, default: null },
  redeemedAt: { type: Date, default: null },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

couponSchema.index({ userId: 1, status: 1 });

module.exports = mongoose.model('Coupon', couponSchema);
