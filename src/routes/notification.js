const express = require('express');
const router = express.Router();
const controller = require('../controller/notification_controller');
const { requireAuth } = require('../middleware/auth');

router.get('/', requireAuth, controller.getNotifications);
router.post('/read-all', requireAuth, controller.markAllNotificationsRead);
router.patch('/:id', requireAuth, controller.updateNotification);

module.exports = router;
