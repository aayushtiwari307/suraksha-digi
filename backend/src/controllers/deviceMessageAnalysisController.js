'use strict';

const { isNonEmptyString } = require('../utils/validators');
const { analyzeAndStoreMessage } = require('../services/messageAnalysisService');

const createDeviceMessageHandler = (source, label) => async (req, res) => {
  try {
    const body = req.body || {};
    const { rawMessage, sender = '' } = body;
    // Optional, so that an older APK keeps working. Only automatic uploads retry.
    const eventId = source === 'auto_device' ? body.eventId : undefined;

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

    if (eventId !== undefined && !(typeof eventId === 'string' && /^[a-f0-9]{64}$/.test(eventId))) {
      return res.status(400).json({
        success: false,
        message: 'eventId must be a 64-character lowercase hex string',
      });
    }

    const analysis = await analyzeAndStoreMessage({
      elderId: req.deviceElderId,
      rawMessage: rawMessage.trim(),
      sender: sender.trim(),
      source,
      ...(eventId ? { eventId } : {}),
    });

    return res.status(200).json({
      success: true,
      analysis,
    });
  } catch (error) {
    // Do not log SMS content or potentially sensitive error details.
    console.error(label + ' failed');

    return res.status(500).json({
      success: false,
      message: 'Message analysis failed. Please try again.',
    });
  }
};

const analyzeSharedMessage = createDeviceMessageHandler(
  'device_share',
  'Shared-message analysis'
);

const analyzeAutomaticallyDetectedMessage = createDeviceMessageHandler(
  'auto_device',
  'Automatic message analysis'
);

module.exports = {
  analyzeSharedMessage,
  analyzeAutomaticallyDetectedMessage,
};