'use strict';

const mongoose = require('mongoose');

const messageAnalysisSchema = new mongoose.Schema({
  elderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Elder',
    required: true,
    index: true,
  },
  // Only redacted values are persisted. The original message is never stored.
  sender: {
    type: String,
    trim: true,
    maxlength: 120,
    default: '',
  },
  redactedText: {
    type: String,
    required: true,
    maxlength: 2000,
  },
  category: {
    type: String,
    enum: ['transaction', 'scam', 'otp', 'promo', 'notification'],
    required: true,
  },
  verdict: {
    type: String,
    enum: ['HIGH_RISK', 'SUSPICIOUS', 'NO_WARNING_SIGNS', 'UNKNOWN'],
    required: true,
    index: true,
  },
  confidence: {
    type: Number,
    min: 0,
    max: 1,
    required: true,
  },
  reasonCodes: {
    type: [String],
    default: [],
  },
  aiEnhanced: {
    type: Boolean,
    default: false,
  },
  source: {
    type: String,
    enum: ['manual', 'device_share', 'auto_device'],
    default: 'manual',
  },
  // Set only by automatic device uploads, so that a retry returns the first
  // record. No default: documents without it must stay out of the unique index.
  eventId: {
    type: String,
  },
  // Automatic expiry limits retention of even redacted message content.
  expiresAt: {
    type: Date,
    required: true,
  },
}, { timestamps: true });

messageAnalysisSchema.index({ elderId: 1, createdAt: -1 });
messageAnalysisSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
messageAnalysisSchema.index(
  { elderId: 1, eventId: 1 },
  { unique: true, partialFilterExpression: { eventId: { $type: 'string' } } }
);

module.exports = mongoose.model('MessageAnalysis', messageAnalysisSchema);
