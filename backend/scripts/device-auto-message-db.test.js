'use strict';

// POST /api/devices/auto-message through the real router, real device auth and
// real MongoDB. Refuses to run against any database but suraksha-digi-test.
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
process.env.JWT_SECRET = process.env.JWT_SECRET || 'auto-message-test-secret';
process.env.GEMINI_API_KEY = ''; // no external calls from this test

const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Device = require('../src/models/Device');
const Elder = require('../src/models/Elder');
const MessageAnalysis = require('../src/models/MessageAnalysis');
const deviceRoutes = require('../src/routes/deviceRoutes');
const { hashToken } = require('../src/middleware/deviceAuthMiddleware');

const DAY_MS = 24 * 60 * 60 * 1000;
const MESSAGE = 'Please share your OTP 654321 with support immediately. Call 9876543210.';
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS | ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL | ${name} | ${error.message}`);
  }
};

const run = async () => {
  const uri = new URL(process.env.MONGO_URI || 'missing:');
  if (uri.pathname.replace(/^\/+/, '').split('/')[0] !== 'suraksha-digi-test') {
    throw new Error('Safety check failed: expected suraksha-digi-test. No database changes made.');
  }
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  await MessageAnalysis.init(); // the unique index must exist before the race check

  const elders = [];
  const devices = [];
  const pairedDevice = async () => {
    const elder = await Elder.create({
      name: 'Auto message test', phone: `test-${crypto.randomUUID()}`, age: 70, password: 'unused',
    });
    const device = new Device({ elderId: elder._id, deviceId: crypto.randomUUID(), isActive: true });
    const token = jwt.sign(
      { role: 'device', deviceId: device._id, elderId: elder._id },
      process.env.JWT_SECRET,
      { expiresIn: '5m' }
    );
    device.tokenHash = hashToken(token);
    await device.save();
    elders.push(elder._id);
    devices.push(device._id);
    return { elderId: elder._id, token };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/devices', deviceRoutes);
  const server = app.listen(0);

  const post = async (token, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/devices/auto-message`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json().catch(() => null) };
  };

  try {
    const first = await pairedDevice();
    const second = await pairedDevice();
    const count = (elderId) => MessageAnalysis.countDocuments({ elderId });

    await check('route exists and rejects a missing device token with 401', async () => {
      assert.strictEqual((await post(null, { rawMessage: MESSAGE })).status, 401);
    });

    let original;
    await check('Android payload is stored once as auto_device, redacted, 90-day expiry', async () => {
      original = await post(first.token, { eventId: sha('a'), rawMessage: MESSAGE, sender: '' });
      assert.strictEqual(original.status, 200);
      assert.strictEqual(original.json.analysis.verdict, 'HIGH_RISK');
      const saved = await MessageAnalysis.findOne({ elderId: first.elderId }).lean();
      assert.strictEqual(saved.source, 'auto_device');
      assert.ok(!saved.redactedText.includes('654321'));
      assert.ok(!saved.redactedText.includes('9876543210'));
      const days = (saved.expiresAt - saved.createdAt) / DAY_MS;
      assert.ok(days > 89.9 && days < 90.1, `expiry was ${days} days`);
    });

    await check('retry with the same eventId returns the same record, no duplicate', async () => {
      const retry = await post(first.token, { eventId: sha('a'), rawMessage: MESSAGE, sender: '' });
      assert.strictEqual(retry.status, 200);
      assert.strictEqual(retry.json.analysis.id, original.json.analysis.id);
      assert.deepStrictEqual(retry.json.analysis.reasons, original.json.analysis.reasons);
      assert.strictEqual(retry.json.analysis.advice, original.json.analysis.advice);
      assert.strictEqual(await count(first.elderId), 1);
    });

    await check('10 concurrent copies of one upload create exactly one record', async () => {
      const replies = await Promise.all(Array.from({ length: 10 }, () =>
        post(first.token, { eventId: sha('b'), rawMessage: MESSAGE })));
      assert.deepStrictEqual([...new Set(replies.map(r => r.status))], [200]);
      assert.strictEqual(new Set(replies.map(r => r.json.analysis.id)).size, 1);
      assert.strictEqual(await count(first.elderId), 2);
    });

    await check('the same eventId from another elder is a separate record', async () => {
      const other = await post(second.token, { eventId: sha('a'), rawMessage: MESSAGE });
      assert.strictEqual(other.status, 200);
      assert.notStrictEqual(other.json.analysis.id, original.json.analysis.id);
      assert.strictEqual(await count(second.elderId), 1);
    });

    await check('uploads without eventId (older APK) still work', async () => {
      assert.strictEqual((await post(second.token, { rawMessage: MESSAGE })).status, 200);
      assert.strictEqual((await post(second.token, { rawMessage: MESSAGE })).status, 200);
      assert.strictEqual(await count(second.elderId), 3);
    });

    await check('malformed eventId is rejected with 400 and nothing is stored', async () => {
      assert.strictEqual((await post(second.token, { eventId: { $ne: null }, rawMessage: MESSAGE })).status, 400);
      assert.strictEqual((await post(second.token, { eventId: 'abc', rawMessage: MESSAGE })).status, 400);
      assert.strictEqual(await count(second.elderId), 3);
    });
  } finally {
    server.close();
    await MessageAnalysis.deleteMany({ elderId: { $in: elders } });
    await Device.deleteMany({ _id: { $in: devices } });
    await Elder.deleteMany({ _id: { $in: elders } });
    await mongoose.disconnect();
  }

  console.log(`\n=== AUTO MESSAGE ENDPOINT (REAL MONGODB) SUMMARY ===\nFailed: ${failed}`);
  if (failed) process.exitCode = 1;
};

run().catch((error) => {
  console.error('AUTO MESSAGE TEST FAILED:', error.message);
  process.exit(1);
});
