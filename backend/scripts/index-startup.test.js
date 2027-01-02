'use strict';

// Starts the real server entry point in production mode, with Mongoose autoIndex
// switched off, and checks that it still builds the de-duplication index.
// Refuses to run against any database but suraksha-digi-test.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const backend = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(backend, '.env') });
const mongoose = require('mongoose');

const INDEX = 'elderId_1_eventId_1';
const preload = path.join(os.tmpdir(), `sd-no-autoindex-${process.pid}.js`);

const startServer = () => new Promise((resolve) => {
  const child = spawn(process.execPath, ['-r', preload, 'src/index.js'], {
    cwd: backend,
    env: { ...process.env, NODE_ENV: 'production', PORT: '0', GEMINI_API_KEY: '' },
  });
  const timer = setTimeout(() => { child.kill(); resolve({ running: false, code: 'timeout' }); }, 30000);
  child.stdout.on('data', (data) => {
    if (String(data).includes('Server running')) {
      clearTimeout(timer);
      resolve({ running: true, child });
    }
  });
  child.stderr.on('data', () => {});
  child.on('exit', (code) => { clearTimeout(timer); resolve({ running: false, code }); });
});

const run = async () => {
  const uri = new URL(process.env.MONGO_URI || 'missing:');
  if (uri.pathname.replace(/^\/+/, '').split('/')[0] !== 'suraksha-digi-test') {
    throw new Error('Safety check failed: expected suraksha-digi-test. No database changes made.');
  }
  fs.writeFileSync(preload,
    `require(${JSON.stringify(require.resolve('mongoose'))}).set('autoIndex', false);\n`);
  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000,
  });
  const collection = mongoose.connection.db.collection('messageanalyses');
  const elderId = new mongoose.Types.ObjectId();
  const record = (extra) => ({
    elderId, createdAt: new Date(), expiresAt: new Date(Date.now() + 60000), ...extra,
  });
  const dropIndex = () => collection.dropIndex(INDEX)
    .catch((error) => { if (![26, 27].includes(error.code)) throw error; }); // nothing to drop

  try {
    await dropIndex();
    await collection.insertMany([record(), record()]); // existing records have no eventId
    const server = await startServer();
    assert.ok(server.running, `server did not start (${server.code})`);
    const found = (await collection.indexes()).find((i) => i.name === INDEX);
    server.child.kill();
    assert.ok(found, 'index missing when the server reported it was running');
    assert.strictEqual(found.unique, true);
    assert.deepStrictEqual(found.partialFilterExpression, { eventId: { $type: 'string' } });
    console.log('PASS | production startup builds the unique index, with older records present');

    await dropIndex();
    await collection.insertMany([record({ eventId: 'dup' }), record({ eventId: 'dup' })]);
    const blocked = await startServer();
    if (blocked.running) blocked.child.kill();
    assert.strictEqual(blocked.running, false, 'server started without the unique index');
    assert.strictEqual(blocked.code, 1);
    console.log('PASS | server refuses to start when the unique index cannot be built');
  } finally {
    await collection.deleteMany({ elderId });
    await collection.createIndex(
      { elderId: 1, eventId: 1 },
      { unique: true, partialFilterExpression: { eventId: { $type: 'string' } } }
    );
    await mongoose.disconnect();
    fs.rmSync(preload, { force: true });
  }
};

run().catch((error) => {
  console.log(`FAIL | ${error.message}`);
  process.exit(1);
});
