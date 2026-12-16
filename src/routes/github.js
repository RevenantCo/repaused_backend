const express = require('express');
const router = express.Router();
const controller = require('../controller/github_controller');
const { requireAuth } = require('../middleware/auth');

router.get('/repository', requireAuth, controller.importRepository);

module.exports = router;
