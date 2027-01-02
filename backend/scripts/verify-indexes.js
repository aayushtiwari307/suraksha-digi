'use strict';

// Read-only: reports whether the retry de-duplication index exists in the
// database named by MONGO_URI. Imports no models, so it cannot create the index.
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mongoose = require('mongoose');

const run = async () => {
  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000,
  });
  console.log(`Database: ${mongoose.connection.name} on ${mongoose.connection.host}`);
  const indexes = await mongoose.connection.db.collection('messageanalyses').indexes()
    .catch((error) => { if (error.code === 26) return []; throw error; });
  const found = indexes.find((i) => JSON.stringify(i.key) === '{"elderId":1,"eventId":1}');
  const ok = Boolean(found && found.unique && found.partialFilterExpression?.eventId?.$type === 'string');
  console.log(ok
    ? `PASS | unique index ${found.name} exists`
    : 'FAIL | unique { elderId, eventId } index is missing or wrong');
  await mongoose.disconnect();
  process.exitCode = ok ? 0 : 1;
};

run().catch((error) => {
  console.log(`FAIL | could not check indexes (${error.name})`);
  process.exit(1);
});
