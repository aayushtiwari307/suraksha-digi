const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const fs = require('fs');
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  await mongoose.connection.dropDatabase();
  const elder = await mongoose.connection.collection('elders').insertOne({
    name: 'Load Elder', phone: '9000000001', age: 70, language: 'english',
    password: 'x', safetyScore: 100, isActive: true, familyMembers: [], createdAt: new Date(),
  });
  const family = await mongoose.connection.collection('families').insertOne({
    name: 'Load Family', phone: '9000000002', password: 'x', email: 'load@example.com',
    elders: [{ elderId: elder.insertedId }], isActive: true, createdAt: new Date(),
  });
  await mongoose.connection.collection('elders').updateOne({ _id: elder.insertedId }, { $set: { familyMembers: [{ familyId: family.insertedId }] } });
  const token = jwt.sign({ id: family.insertedId.toString(), role: 'family' }, process.env.JWT_SECRET, { expiresIn: '4h' });
  fs.writeFileSync(__dirname + '/load-seed.json', JSON.stringify({ token, elderId: elder.insertedId.toString() }));
  console.log('seeded', elder.insertedId.toString());
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
