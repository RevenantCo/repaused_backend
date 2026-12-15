const express = require('express');
const router = express.Router();
const controller = require('../controller/stats_controller');

router.get('/', controller.getStats);

module.exports = router;