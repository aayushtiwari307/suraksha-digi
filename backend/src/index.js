const dotenv = require('dotenv');
dotenv.config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { authLimiter } = require('./middleware/rateLimiter');
const connectDB = require('./config/db');
const elderRoutes = require('./routes/elderRoutes');
const familyRoutes = require('./routes/familyRoutes');
const alertRoutes = require('./routes/alertRoutes');
const aiRoutes = require('./routes/aiRoutes');
const medicationRoutes = require('./routes/medicationRoutes');
const transactionRoutes = require('./routes/transactionRoutes');
const messageAnalysisRoutes = require('./routes/messageAnalysisRoutes');
const { startMissedMedicationJob } = require('./jobs/missedMedicationJob');
const deviceRoutes = require('./routes/deviceRoutes');
const MessageAnalysis = require('./models/MessageAnalysis');
const authRoutes = require('./routes/authRoutes');

const app = express();

// Render sits in front of this app as a single reverse-proxy hop, so
// req.ip would otherwise resolve to Render's internal proxy address
// rather than the real client IP. Trusting exactly one hop (not `true`,
// which would trust the whole chain) is the correct minimal setting —
// required for express-rate-limit below to identify clients correctly.
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:5174', 'https://suraksha-digi-dashboard.vercel.app'],
  credentials: true
}));
app.use(express.json());

// Rate limiting on authentication-sensitive routes only — not applied
// globally. Configuration lives in ./middleware/rateLimiter.js.
app.use('/api/family/login', authLimiter);
app.use('/api/family/register', authLimiter);
app.use('/api/elders/login', authLimiter);
app.use('/api/elders/register', authLimiter);

app.use('/api/elders', elderRoutes);
app.use('/api/family', familyRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/medications', medicationRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/messages', messageAnalysisRoutes);
app.use('/api/devices', deviceRoutes);

app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'SurakshaDigi Backend is Running!',
    version: '1.0.0'
  });
});

// Sequenced deliberately: DB connection must succeed before the
// scheduler starts (it queries the DB every 5 min) or the server starts
// accepting requests. connectDB() already process.exit(1)s internally
// on failure, so awaiting it here means neither of the next two lines
// ever run against a database that hasn't connected.
const startServer = async () => {
  await connectDB();
  // Retry de-duplication depends on the unique { elderId, eventId } index. Build it
  // before accepting requests, whatever autoIndex is set to, and fail loudly if we cannot.
  try {
    await MessageAnalysis.createIndexes();
  } catch (error) {
    console.error('Index creation failed (code ' + error.code + '). Not starting.');
    process.exit(1);
  }
  startMissedMedicationJob();

  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log('SurakshaDigi Server running on port ' + PORT);
  });
};

startServer();
