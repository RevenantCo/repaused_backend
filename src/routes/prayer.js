const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const controller = require('../controller/prayer_controller');

router.patch('/:id/respond', requireAuth, controller.respondToAcceptedPrayer);
router.patch('/:id', requireAuth, controller.decidePrayer);

module.exports = router;
