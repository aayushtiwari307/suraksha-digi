'use strict';

const { isNonEmptyString } = require('../utils/validators');
const { analyzeAndStoreMessage } = require('../services/messageAnalysisService');

const analyzeSharedMessage = async (req, res) => {
  try {
    const body = req.body || {};
    const { rawMessage, sender = '' } = body;

    if (!req.deviceElderId) {
      return res.status(401).json({
        success: false,
        message: 'Valid paired-device authorization is required',
      });
    }

    if (!isNonEmptyString(rawMessage, 2000)) {
      return res.status(400).json({
        success: false,
        message: 'Message is required and must be under 2000 characters',
      });
    }

    if (typeof sender !== 'string' || sender.length > 120) {
      return res.status(400).json({
        success: false,
        message: 'Sender must be a string under 120 characters',
      });
    }

    const analysis = await analyzeAndStoreMessage({
      elderId: req.deviceElderId,
      rawMessage: rawMessage.trim(),
      sender: sender.trim(),
      source: 'device_share',
    });

    return res.status(200).json({
      success: true,
      analysis,
    });
  } catch (error) {
    // Do not log SMS content or potentially sensitive error details.
    console.error('Shared-message analysis failed');

    return res.status(500).json({
      success: false,
      message: 'Message analysis failed. Please try again.',
    });
  }
};

module.exports = { analyzeSharedMessage };