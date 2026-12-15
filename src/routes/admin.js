const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const controller = require('../controller/admin_controller');

router.get('/users', requireAuth, requireAdmin, controller.listUsers);
router.patch('/moderate', requireAuth, requireAdmin, controller.moderateTarget);

module.exports = router;
