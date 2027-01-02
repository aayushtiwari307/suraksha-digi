'use strict';

const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const Module = require('module');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'phase4-test-secret';

const analysisCalls = [];

let elderRecord = {
  _id: 'elder-42',
  isActive: true,
};

let deviceRecord = {
  _id: 'device-123',
  elderId: 'elder-42',
  tokenHash: '',
  isActive: true,
};

const fakeDeviceModel = {
  async findOne(query) {
    if (
      String(query._id) !== String(deviceRecord._id) ||
      String(query.elderId) !== String(deviceRecord.elderId) ||
      query.tokenHash !== deviceRecord.tokenHash ||
      query.isActive !== true ||
      deviceRecord.isActive !== true
    ) {
      return null;
    }

    return deviceRecord;
  },

  updateOne() {
    return Promise.resolve({ modifiedCount: 1 });
  },
};

const fakeElderModel = {
  findById(id) {
    return {
      select: async () =>
        String(id) === String(elderRecord._id) ? elderRecord : null,
    };
  },
};

const fakeAnalysisService = {
  async analyzeAndStoreMessage(input) {
    analysisCalls.push({ ...input });

    return {
      id: 'test-analysis-1',
      category: 'scam',
      verdict: 'HIGH_RISK',
      confidence: 0.97,
      reasons: ['The message requests a confidential OTP.'],
      advice: 'Do not share your OTP.',
      aiEnhanced: false,
      redactedText: 'Share the [REDACTED] now.',
    };
  },
};

const fakeDeviceController = {
  pairDevice: (_req, res) => res.status(501).json({ success: false }),
  ingestDeviceSms: (_req, res) => res.status(501).json({ success: false }),
  unpairDevice: (_req, res) => res.status(501).json({ success: false }),
};

const originalLoad = Module._load;

Module._load = function (request, parent, isMain) {
  const parentPath = parent?.filename
    ? parent.filename.replace(/\\/g, '/')
    : '';

  if (
    request === '../controllers/deviceController' &&
    parentPath.endsWith('/routes/deviceRoutes.js')
  ) {
    return fakeDeviceController;
  }

  if (
    request === '../models/Device' &&
    parentPath.endsWith('/middleware/deviceAuthMiddleware.js')
  ) {
    return fakeDeviceModel;
  }

  if (
    request === '../models/Elder' &&
    parentPath.endsWith('/middleware/deviceAuthMiddleware.js')
  ) {
    return fakeElderModel;
  }

  if (
    request === '../services/messageAnalysisService' &&
    parentPath.endsWith('/controllers/deviceMessageAnalysisController.js')
  ) {
    return fakeAnalysisService;
  }

  return originalLoad.call(this, request, parent, isMain);
};

let deviceRoutes;

try {
  // Load the actual Express device router with the real authentication
  // middleware and controller, replacing only database/service dependencies.
  deviceRoutes = require('../src/routes/deviceRoutes');
} finally {
  Module._load = originalLoad;
}

const app = express();
app.use(express.json());
app.use('/api/devices', deviceRoutes);

const results = [];

const check = (name, condition, detail = '') => {
  results.push({ name, passed: !!condition });
  console.log(
    `${condition ? 'PASS' : 'FAIL'} | ${name}${detail ? ` | ${detail}` : ''}`
  );
};

const sendRequest = (port, body, token, route = '/shared-message') => {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);

    const headers = {
      Accept: 'application/json',
    };

    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const request = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api/devices' + route,
        method: 'POST',
        headers,
      },
      (response) => {
        let responseText = '';

        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          responseText += chunk;
        });

        response.on('end', () => {
          let responseBody = {};

          try {
            responseBody = responseText ? JSON.parse(responseText) : {};
          } catch {
            responseBody = {};
          }

          resolve({
            statusCode: response.statusCode,
            body: responseBody,
          });
        });
      }
    );

    request.on('error', reject);
    request.end(payload);
  });
};

const run = async () => {
  const server = http.createServer(app);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  try {
    const port = server.address().port;

    const token = jwt.sign(
      {
        role: 'device',
        deviceId: deviceRecord._id,
        elderId: deviceRecord.elderId,
      },
      process.env.JWT_SECRET,
      { expiresIn: '5m' }
    );

    deviceRecord.tokenHash = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    // 1. Authentication checks.
    const noToken = await sendRequest(
      port,
      { rawMessage: 'Authentication test' },
      null
    );

    check(
      'Request without a device token is rejected',
      noToken.statusCode === 401,
      `HTTP ${noToken.statusCode}`
    );

    const invalidToken = await sendRequest(
      port,
      { rawMessage: 'Authentication test' },
      'invalid.token.value'
    );

    check(
      'Invalid device token is rejected',
      invalidToken.statusCode === 401,
      `HTTP ${invalidToken.statusCode}`
    );

    // 2. Revoked device check.
    deviceRecord.isActive = false;

    const revoked = await sendRequest(
      port,
      { rawMessage: 'Revoked device test' },
      token
    );

    check(
      'Revoked device cannot submit a message',
      revoked.statusCode === 401,
      `HTTP ${revoked.statusCode}`
    );

    deviceRecord.isActive = true;

    // 3. Inactive elder check.
    elderRecord.isActive = false;

    const inactiveElder = await sendRequest(
      port,
      { rawMessage: 'Inactive elder test' },
      token
    );

    check(
      'Inactive elder account is rejected',
      inactiveElder.statusCode === 403,
      `HTTP ${inactiveElder.statusCode}`
    );

    elderRecord.isActive = true;

    // 4. Valid authenticated request.
    const valid = await sendRequest(
      port,
      {
        rawMessage: '  Please share your OTP now.  ',
        sender: '  VM-TEST  ',
        elderId: 'attacker-elder',
        source: 'manual',
      },
      token
    );

    check(
      'Valid paired device receives HTTP 200',
      valid.statusCode === 200,
      `HTTP ${valid.statusCode}`
    );

    check(
      'Successful response contains an analysis',
      valid.body.success === true &&
        valid.body.analysis?.verdict === 'HIGH_RISK'
    );

    const recorded = analysisCalls[0];

    check(
      'Authenticated device elder ID is used instead of body elderId',
      recorded?.elderId === 'elder-42'
    );

    check(
      'Message and sender are trimmed before analysis',
      recorded?.rawMessage === 'Please share your OTP now.' &&
        recorded?.sender === 'VM-TEST'
    );

    check(
      'Device-shared messages use source=device_share',
      recorded?.source === 'device_share'
    );

    // 5. Automatic analysis has a separate route and persistence source.
    const auto = await sendRequest(
      port,
      { rawMessage: 'Please share your OTP now.' },
      token,
      '/auto-message'
    );

    check(
      'Automatic candidate endpoint accepts an authenticated device',
      auto.statusCode === 200,
      `HTTP ${auto.statusCode}`
    );
    check(
      'Automatic endpoint persists the auto_device source',
      analysisCalls[1]?.source === 'auto_device'
    );

    // 6. Input validation checks.
    const callsBeforeValidation = analysisCalls.length;

    const missingMessage = await sendRequest(
      port,
      {},
      token
    );

    check(
      'Missing message is rejected',
      missingMessage.statusCode === 400,
      `HTTP ${missingMessage.statusCode}`
    );

    const oversizedMessage = await sendRequest(
      port,
      { rawMessage: 'A'.repeat(2001) },
      token
    );

    check(
      'Message exceeding 2000 characters is rejected',
      oversizedMessage.statusCode === 400,
      `HTTP ${oversizedMessage.statusCode}`
    );

    const invalidSender = await sendRequest(
      port,
      { rawMessage: 'Test message', sender: 123 },
      token
    );

    check(
      'Non-string sender is rejected',
      invalidSender.statusCode === 400,
      `HTTP ${invalidSender.statusCode}`
    );

    const oversizedSender = await sendRequest(
      port,
      { rawMessage: 'Test message', sender: 'A'.repeat(121) },
      token
    );

    check(
      'Sender exceeding 120 characters is rejected',
      oversizedSender.statusCode === 400,
      `HTTP ${oversizedSender.statusCode}`
    );

    check(
      'Invalid requests never reach the analysis service',
      analysisCalls.length === callsBeforeValidation
    );

    const passed = results.filter((result) => result.passed).length;
    const failed = results.length - passed;

    console.log('\n=== SHARED MESSAGE ENDPOINT SUMMARY ===');
    console.log(`Cases: ${results.length}`);
    console.log(`Passed: ${passed}/${results.length}`);
    console.log(`Failed: ${failed}/${results.length}`);

    assert.strictEqual(
      failed,
      0,
      'Shared-message endpoint tests have failures.'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});