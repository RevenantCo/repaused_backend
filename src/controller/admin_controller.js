const mongoose = require('mongoose');
const User = require('../model/user');
const Graveyard = require('../model/graveyard');
const Project = require('../model/project');

// Lists active (not archived) users for admin discovery.
// Only safe identity fields are returned.
async function listUsers(req, res, next) {
    try {
        const users = await User.find({})
            .select('name nickname github_username')
            .sort({ created_at: -1 })
            .lean();

        return res.status(200).json({ data: users });
    } catch (error) {
        return next(error);
    }
}

// Hides or archives a graveyard or project without deleting it.
// The row stays in the database so the owner can still see it in their dashboard.
async function moderateTarget(req, res, next) {
    try {
        const { target_type, target_id, action } = req.body || {};

        const types = {
            graveyard: Graveyard,
            project: Project,
        };
        const actions = ['hidden', 'archived'];

        if (!types[target_type]) {
            return res.status(400).json({
                error: {
                    message: 'target_type must be graveyard or project',
                    status: 400,
                },
            });
        }

        if (!mongoose.isValidObjectId(target_id)) {
            return res.status(404).json({
                error: { message: 'Target not found', status: 404 },
            });
        }

        if (!actions.includes(action)) {
            return res.status(400).json({
                error: {
                    message: 'action must be hidden or archived',
                    status: 400,
                },
            });
        }

        const target = await types[target_type].findById(target_id);
        if (!target) {
            return res.status(404).json({
                error: { message: 'Target not found', status: 404 },
            });
        }

        target.moderation = {
            status: action,
            moderated_at: new Date(),
        };
        await target.save();

        return res.status(200).json({
            data: {
                target_type,
                target_id: target._id,
                moderation: target.moderation,
            },
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { listUsers, moderateTarget };
