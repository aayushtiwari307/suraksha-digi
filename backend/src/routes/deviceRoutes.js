const express = require('express');
const router = express.Router();
const { pairDevice, ingestDeviceSms, unpairDevice } = require('../controllers/deviceController');
const { analyzeSharedMessage, analyzeAutomaticallyDetectedMessage } = require('../controllers/deviceMessageAnalysisController');
const { verifyDeviceAuth } = require('../middleware/deviceAuthMiddleware');
const { messageAnalysisLimiter, automaticMessageAnalysisLimiter } = require('../middleware/rateLimiter');
const { devicePairLimiter } = require('../middleware/rateLimiter');

router.post('/pair', devicePairLimiter, pairDevice);
router.post('/sms-event', verifyDeviceAuth, ingestDeviceSms);
router.post('/shared-message', verifyDeviceAuth, messageAnalysisLimiter, analyzeSharedMessage);
router.post('/auto-message', verifyDeviceAuth, automaticMessageAnalysisLimiter, analyzeAutomaticallyDetectedMessage);
router.delete('/me', verifyDeviceAuth, unpairDevice);

module.exports = router;
