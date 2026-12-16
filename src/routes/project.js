const express = require('express');
const router = express.Router();
const controller = require('../controller/project_controller');
const prayerController = require('../controller/prayer_controller');
const { requireAuth } = require('../middleware/auth');

router.post('/', requireAuth, controller.createProject);
router.get('/', controller.getProjects);
router.get('/me/flowers', requireAuth, controller.getMyFloweredProjects);
router.get('/:id/prayers', requireAuth, controller.getProjectPrayers);
router.get('/:id', controller.getProject);
router.patch('/:id', requireAuth, controller.updateProject);
router.delete('/:id', requireAuth, controller.deleteProject);
router.post('/:id/flowers', requireAuth, controller.giveFlower);
router.post('/:id/prayers', requireAuth, prayerController.createPrayer);

module.exports = router;
