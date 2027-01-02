'use strict';

const path = require('path');
const assert = require('assert');

require('dotenv').config({
  path: path.resolve(__dirname, '../.env'),
});

const mongoose = require('mongoose');
const MessageAnalysis = require('../src/models/MessageAnalysis');
const { analyzeAndStoreMessage } = require('../src/services/messageAnalysisService');

const DAY_MS = 24 * 60 * 60 * 1000;

const run = async () => {
  let connected = false;
  const testElderId = new mongoose.Types.ObjectId();

  try {
    if (!process.env.MONGO_URI) {
      throw new Error('MONGO_URI is not configured.');
    }

    // Refuse to run against any database other than the isolated test DB.
    const parsedUri = new URL(process.env.MONGO_URI);
    const databaseName = decodeURIComponent(
      parsedUri.pathname.replace(/^\/+/, '').split('/')[0]
    );

    if (databaseName !== 'suraksha-digi-test') {
      throw new Error(
        'Safety check failed: expected suraksha-digi-test. No database changes made.'
      );
    }

    console.log(`Connecting to isolated database: ${databaseName}`);

    await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 10000,
    });

    connected = true;
    const startedAt = Date.now();

    // Deterministic HIGH_RISK message: this skips Gemini.
    const result = await analyzeAndStoreMessage({
      elderId: testElderId,
      rawMessage: 'Please share your OTP 654321 with support immediately.',
      sender: '9876543210',
      source: 'device_share',
    });

    // Read the actual saved MongoDB document.
    const saved = await MessageAnalysis.findOne({
      _id: result.id,
      elderId: testElderId,
    }).lean();

    assert.ok(saved, 'Analysis document must exist in MongoDB');
    console.log('PASS | Analysis document saved and read back');

    assert.strictEqual(saved.source, 'device_share');
    console.log('PASS | MongoDB source is device_share');

    assert.ok(!saved.redactedText.includes('654321'));
    assert.ok(!saved.redactedText.includes('9876543210'));
    console.log('PASS | OTP and phone number are absent from stored message');

    assert.ok(!saved.sender.includes('9876543210'));
    console.log('PASS | Sender phone number is redacted before storage');

    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(saved, 'rawMessage'),
      false
    );
    console.log('PASS | Original rawMessage is not stored');

    assert.strictEqual(String(saved.elderId), String(testElderId));
    console.log('PASS | Correct elder reference is stored');

    assert.ok(saved.expiresAt instanceof Date);

    const retentionMs = saved.expiresAt.getTime() - startedAt;

    assert.ok(
      retentionMs > 89 * DAY_MS && retentionMs < 91 * DAY_MS,
      'Stored expiry must be approximately 90 days'
    );

    console.log('PASS | Stored expiry is approximately 90 days');

    assert.strictEqual(result.verdict, 'HIGH_RISK');
    console.log('PASS | Expected HIGH_RISK verdict returned');

    const automaticResult = await analyzeAndStoreMessage({
      elderId: testElderId,
      rawMessage: 'Please share your OTP 135790 with support immediately.',
      source: 'auto_device',
    });
    const automaticSaved = await MessageAnalysis.findOne({
      _id: automaticResult.id,
      elderId: testElderId,
    }).lean();

    assert.ok(automaticSaved);
    assert.strictEqual(automaticSaved.source, 'auto_device');
    console.log('PASS | Automatic analysis source is persisted as auto_device');

    console.log('\n=== REAL MONGODB VERIFICATION SUMMARY ===');
    console.log('All database verification checks passed.');
  } finally {
    if (connected) {
      // Remove every temporary record created for this unique test elder ID.
      const cleanup = await MessageAnalysis.deleteMany({
        elderId: testElderId,
      });

      console.log(
        `Cleanup: deleted ${cleanup.deletedCount} temporary analysis record(s).`
      );

      await mongoose.disconnect();
    }
  }
};

run().catch((error) => {
  console.error('\nMONGODB VERIFICATION FAILED:', error.message);
  process.exitCode = 1;
});