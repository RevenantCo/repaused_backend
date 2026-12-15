const express = require('express');
const router = express.Router();
const controller = require('../controller/dashboard_controller');
const { requireAuth } = require('../middleware/auth')



router.get('/projects', requireAuth, controller.getDashboardProjects);
router.get('/graveyards', requireAuth, controller.getDashboardGraveyards);
router.get('/', requireAuth, controller.getDashboard);


module.exports = router;