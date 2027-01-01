const express = require('express');
const router = express.Router();
const { pairDevice, ingestDeviceSms, unpairDevice } = require('../controllers/deviceController');
const { analyzeSharedMessage } = require('../controllers/deviceMessageAnalysisController');
const { verifyDeviceAuth } = require('../middleware/deviceAuthMiddleware');
const { messageAnalysisLimiter } = require('../middleware/rateLimiter');
const { devicePairLimiter } = require('../middleware/rateLimiter');

router.post('/pair', devicePairLimiter, pairDevice);
router.post('/sms-event', verifyDeviceAuth, ingestDeviceSms);
router.post('/shared-message', verifyDeviceAuth, messageAnalysisLimiter, analyzeSharedMessage);
router.delete('/me', verifyDeviceAuth, unpairDevice);

module.exports = router;
