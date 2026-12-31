'use strict';

const { isValidObjectId, isNonEmptyString } = require('../utils/validators');
const { analyzeAndStoreMessage } = require('../services/messageAnalysisService');

const analyzeMessage = async (req, res) => {
  try {
    const body = req.body || {};
    const { elderId, rawMessage, sender = '' } = body;

    if (!isValidObjectId(elderId)) {
      return res.status(400).json({ success: false, message: 'A valid elderId is required' });
    }
    if (!isNonEmptyString(rawMessage, 2000)) {
      return res.status(400).json({ success: false, message: 'Message is required and must be under 2000 characters' });
    }
    if (typeof sender !== 'string' || sender.length > 120) {
      return res.status(400).json({ success: false, message: 'Sender must be a string under 120 characters' });
    }

    const analysis = await analyzeAndStoreMessage({
      elderId,
      rawMessage: rawMessage.trim(),
      sender: sender.trim(),
    });

    return res.status(200).json({ success: true, analysis });
  } catch (error) {
    // Do not log request bodies or message text; they may contain personal data.
    console.error('Message analysis failed:', error.message);
    return res.status(500).json({ success: false, message: 'Message analysis failed. Please try again.' });
  }
};

module.exports = { analyzeMessage };
