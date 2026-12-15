const mongoose = require('mongoose');
const Project = require('../model/project');
const Graveyard = require('../model/graveyard');
const ResurrectionRequest = require('../model/resurrection_request');
const Notification = require('../model/notification');
const { getRequester } = require('../utils/project_access');
const { createPrayerValidation, decidePrayerValidation } = require('../utils/validator');

// Creates a pending prayer for a project that has resurrection enabled.
// The prayer and the owner's notification are saved in the same transaction.
async function createPrayer(req, res, next) {
    const session = await mongoose.startSession();
    try {
        const result = createPrayerValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: result.fields, status: 400 },
            });
        }

        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const project = await Project.findById(id)
            .select('_id name graveyard moderation resurrection_enabled')
            .lean();
        if (!project || ['hidden', 'archived'].includes(project.moderation?.status)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const graveyard = await Graveyard.findById(project.graveyard)
            .select('_id owner is_public moderation')
            .lean();
        if (!graveyard || !graveyard.is_public || ['hidden', 'archived'].includes(graveyard.moderation?.status)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        if (!project.resurrection_enabled) {
            return res.status(400).json({
                error: { message: 'Resurrection is not enabled for this project', status: 400 },
            });
        }

        if (graveyard.owner.toString() === user._id.toString()) {
            return res.status(403).json({
                error: { message: 'You cannot send a prayer for your own project', status: 403 },
            });
        }

        const existing = await ResurrectionRequest.findOne({
            project: id,
            requester: user._id,
            status: 'pending',
        }).lean();
        if (existing) {
            return res.status(409).json({
                error: { message: 'You already have a pending prayer for this project', status: 409 },
            });
        }

        let prayer;
        await session.withTransaction(async () => {
            const [created] = await ResurrectionRequest.create([{
                project: id,
                requester: user._id,
                owner: graveyard.owner,
                message: result.data.message,
                status: 'pending',
            }], { session });

            await Notification.create([{
                recipient: graveyard.owner,
                type: 'prayer_received',
                project: id,
                request: created._id,
                actor_nickname: user.nickname,
                message: result.data.message,
                read: false,
            }], { session });

            prayer = created;
        });

        return res.status(201).json({ data: prayer });
    } catch (error) {
        // Catches the race where two requests pass the check at the same time.
        if (error && error.code === 11000) {
            return res.status(409).json({
                error: { message: 'You already have a pending prayer for this project', status: 409 },
            });
        }
        return next(error);
    } finally {
        session.endSession();
    }
}

// Lets the project owner accept or reject a pending prayer.
// The decision and the requester's notification are saved in the same transaction.
async function decidePrayer(req, res, next) {
    const session = await mongoose.startSession();
    try {
        const result = decidePrayerValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: result.fields, status: 400 },
            });
        }

        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const { id } = req.params; // resurrection request id
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ error: { message: 'Prayer not found', status: 404 } });
        }

        const prayer = await ResurrectionRequest.findById(id);
        if (!prayer) {
            return res.status(404).json({ error: { message: 'Prayer not found', status: 404 } });
        }

        if (prayer.owner.toString() !== user._id.toString()) {
            return res.status(403).json({
                error: { message: 'Only the project owner can decide this prayer', status: 403 },
            });
        }

        if (prayer.status !== 'pending') {
            return res.status(409).json({
                error: { message: 'This prayer already has a decision', status: 409 },
            });
        }

        await session.withTransaction(async () => {
            prayer.status = result.data.action;
            prayer.decided_at = new Date();
            await prayer.save({ session });

            await Notification.create([{
                recipient: prayer.requester,
                type: result.data.action === 'accepted' ? 'prayer_accepted' : 'prayer_rejected',
                project: prayer.project,
                request: prayer._id,
                actor_nickname: user.nickname,
                message: '',
                read: false,
            }], { session });
        });

        return res.status(200).json({ data: prayer });
    } catch (error) {
        return next(error);
    } finally {
        session.endSession();
    }
}

module.exports = { createPrayer, decidePrayer };
