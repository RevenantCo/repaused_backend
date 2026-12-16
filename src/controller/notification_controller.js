const mongoose = require('mongoose');
const Notification = require('../model/notification');
const Project = require('../model/project');
const ResurrectionRequest = require('../model/resurrection_request');
const { getRequester } = require('../utils/project_access');

// Lists the logged-in user's latest notifications with the project and prayer
// details the bell dropdown needs to render and act on them.
async function getNotifications(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const [notifications, unread_count] = await Promise.all([
            Notification.find({ recipient: user._id })
                .select('type project request actor_nickname message read created_at')
                .sort({ created_at: -1 })
                .limit(50)
                .lean(),
            Notification.countDocuments({ recipient: user._id, read: false }),
        ]);

        const projectIds = [...new Set(notifications.map(n => n.project).filter(Boolean).map(id => id.toString()))];
        const requestIds = [...new Set(notifications.map(n => n.request).filter(Boolean).map(id => id.toString()))];

        const [projects, requests] = await Promise.all([
            projectIds.length
                ? Project.find({ _id: { $in: projectIds } }).select('_id name resurrected').lean()
                : [],
            requestIds.length
                ? ResurrectionRequest.find({ _id: { $in: requestIds } }).select('_id status decided_at').lean()
                : [],
        ]);

        const projectById = new Map(projects.map(p => [p._id.toString(), p]));
        const requestById = new Map(requests.map(r => [r._id.toString(), r]));

        return res.status(200).json({
            data: notifications.map(notification => {
                const project = notification.project
                    ? projectById.get(notification.project.toString())
                    : null;
                const request = notification.request
                    ? requestById.get(notification.request.toString())
                    : null;

                return {
                    id: notification._id,
                    type: notification.type,
                    project: notification.project
                        ? {
                            id: notification.project,
                            name: project?.name || null,
                            resurrected: !!project?.resurrected,
                        }
                        : null,
                    request: notification.request
                        ? {
                            id: notification.request,
                            status: request?.status || null,
                            decided_at: request?.decided_at || null,
                        }
                        : null,
                    actor_nickname: notification.actor_nickname,
                    message: notification.message || '',
                    read: !!notification.read,
                    created_at: notification.created_at,
                };
            }),
            unread_count,
        });
    } catch (error) {
        return next(error);
    }
}

// Marks one of the logged-in user's notifications as read or unread.
async function updateNotification(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ error: { message: 'Notification not found', status: 404 } });
        }

        const { read } = req.body || {};
        if (typeof read !== 'boolean') {
            return res.status(400).json({
                error: {
                    message: 'Validation failed',
                    fields: { read: 'Must be true or false' },
                    status: 400,
                },
            });
        }

        const notification = await Notification.findOneAndUpdate(
            { _id: id, recipient: user._id },
            { $set: { read } },
            { new: true },
        ).select('_id read').lean();

        if (!notification) {
            return res.status(404).json({ error: { message: 'Notification not found', status: 404 } });
        }

        return res.status(200).json({
            data: { id: notification._id, read: notification.read },
        });
    } catch (error) {
        return next(error);
    }
}

// Marks every unread notification for the logged-in user as read.
async function markAllNotificationsRead(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const result = await Notification.updateMany(
            { recipient: user._id, read: false },
            { $set: { read: true } },
        );

        return res.status(200).json({
            data: { updated: result.modifiedCount ?? 0 },
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { getNotifications, updateNotification, markAllNotificationsRead };
