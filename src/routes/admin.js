const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const controller = require('../controller/admin_controller');

router.get('/overview', requireAuth, requireAdmin, controller.getOverview);
router.get('/users', requireAuth, requireAdmin, controller.listUsers);
router.patch('/users/:id/admin', requireAuth, requireAdmin, controller.setUserAdmin);
router.get('/graveyards', requireAuth, requireAdmin, controller.listGraveyards);
router.get('/projects', requireAuth, requireAdmin, controller.listProjects);
router.patch('/moderate', requireAuth, requireAdmin, controller.moderateTarget);

module.exports = router;
