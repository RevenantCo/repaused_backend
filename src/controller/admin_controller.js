const mongoose = require('mongoose');
const User = require('../model/user');
const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const Flower = require('../model/flower');
const { escapeRegex, paginationFor, parseListQuery } = require('../utils/list_query');

const MODERATION_STATUSES = ['all', 'active', 'hidden', 'archived'];
const MODERATION_ACTIONS = ['active', 'hidden', 'archived'];

function moderationFilter(status) {
    if (status === 'all') return {};
    if (status === 'active') {
        return { 'moderation.status': { $nin: ['hidden', 'archived'] } };
    }
    return { 'moderation.status': status };
}

function moderationOrDefault(moderation) {
    return moderation || { status: 'active', moderated_at: null };
}

// Small summary used by the admin overview tiles.
async function getOverview(req, res, next) {
    try {
        const [
            users,
            graveyardTotal,
            graveyardHidden,
            graveyardArchived,
            projectTotal,
            projectHidden,
            projectArchived,
        ] = await Promise.all([
            User.countDocuments({}),
            Graveyard.countDocuments({}),
            Graveyard.countDocuments({ 'moderation.status': 'hidden' }),
            Graveyard.countDocuments({ 'moderation.status': 'archived' }),
            Project.countDocuments({}),
            Project.countDocuments({ 'moderation.status': 'hidden' }),
            Project.countDocuments({ 'moderation.status': 'archived' }),
        ]);

        return res.status(200).json({
            data: {
                users,
                graveyards: {
                    total: graveyardTotal,
                    active: graveyardTotal - graveyardHidden - graveyardArchived,
                    hidden: graveyardHidden,
                    archived: graveyardArchived,
                },
                projects: {
                    total: projectTotal,
                    active: projectTotal - projectHidden - projectArchived,
                    hidden: projectHidden,
                    archived: projectArchived,
                },
            },
        });
    } catch (error) {
        return next(error);
    }
}

// Lists active (not archived) users for admin discovery.
// Only safe identity fields are returned.
async function listUsers(req, res, next) {
    try {
        const options = parseListQuery(req.query, {
            defaultLimit: 20,
            allowedSorts: new Set(['created_at', 'nickname', 'name']),
        });
        if (!options) {
            return res.status(400).json({
                error: { message: 'Invalid admin user query parameters', status: 400 },
            });
        }

        const query = {};
        if (options.filter) {
            const regex = new RegExp(escapeRegex(options.filter), 'i');
            query.$or = [
                { name: regex },
                { nickname: regex },
                { github_username: regex },
            ];
        }

        const sort = { [options.sort]: options.direction, _id: options.direction };
        const [users, total] = await Promise.all([
            User.find(query)
                .select('name nickname github_username admin created_at')
                .sort(sort)
                .skip(options.skip)
                .limit(options.limit)
                .lean(),
            User.countDocuments(query),
        ]);

        return res.status(200).json({
            data: users.map((user) => ({
                id: user._id,
                name: user.name,
                nickname: user.nickname,
                github_username: user.github_username,
                admin: Boolean(user.admin),
                created_at: user.created_at,
            })),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        return next(error);
    }
}

// Lists every graveyard, including hidden and archived ones, so an admin can
// moderate content that is no longer visible in public listings.
async function listGraveyards(req, res, next) {
    try {
        const options = parseListQuery(req.query, {
            defaultLimit: 12,
            allowedSorts: new Set(['created_at', 'title']),
            extraParams: ['status'],
        });
        const status = req.query.status ?? 'all';
        if (!options || !MODERATION_STATUSES.includes(status)) {
            return res.status(400).json({
                error: { message: 'Invalid admin graveyard query parameters', status: 400 },
            });
        }

        const query = { ...moderationFilter(status) };
        if (options.filter) {
            const regex = new RegExp(escapeRegex(options.filter), 'i');
            query.$or = [{ title: regex }, { description: regex }];
        }

        const sort = options.sort === 'title'
            ? { title: options.direction, _id: options.direction }
            : { created_at: options.direction, _id: options.direction };

        const [graveyards, total] = await Promise.all([
            Graveyard.find(query)
                .select('title description owner is_public moderation created_at')
                .populate('owner', 'name nickname')
                .sort(sort)
                .skip(options.skip)
                .limit(options.limit)
                .lean(),
            Graveyard.countDocuments(query),
        ]);

        const graveyardIds = graveyards.map((graveyard) => graveyard._id);
        const counts = graveyardIds.length
            ? await Project.aggregate([
                { $match: { graveyard: { $in: graveyardIds } } },
                { $group: { _id: '$graveyard', count: { $sum: 1 } } },
            ])
            : [];
        const countById = new Map(counts.map((count) => [count._id.toString(), count.count]));

        return res.status(200).json({
            data: graveyards.map((graveyard) => ({
                id: graveyard._id,
                title: graveyard.title,
                description: graveyard.description,
                is_public: graveyard.is_public !== false,
                owner: graveyard.owner
                    ? {
                        id: graveyard.owner._id,
                        name: graveyard.owner.name || '',
                        nickname: graveyard.owner.nickname || '',
                    }
                    : null,
                moderation: moderationOrDefault(graveyard.moderation),
                project_count: countById.get(graveyard._id.toString()) || 0,
                created_at: graveyard.created_at,
            })),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        return next(error);
    }
}

// Lists every project, including hidden and archived ones, with the author and
// graveyard context an admin needs before moderating it.
async function listProjects(req, res, next) {
    try {
        const options = parseListQuery(req.query, {
            defaultLimit: 12,
            allowedSorts: new Set(['created_at', 'name']),
            extraParams: ['status'],
        });
        const status = req.query.status ?? 'all';
        if (!options || !MODERATION_STATUSES.includes(status)) {
            return res.status(400).json({
                error: { message: 'Invalid admin project query parameters', status: 400 },
            });
        }

        const query = { ...moderationFilter(status) };
        if (options.filter) {
            const regex = new RegExp(escapeRegex(options.filter), 'i');
            query.$or = [{ name: regex }, { epitaph: regex }];
        }

        const sort = options.sort === 'name'
            ? { name: options.direction, _id: options.direction }
            : { created_at: options.direction, _id: options.direction };

        const [projects, total] = await Promise.all([
            Project.find(query)
                .select('graveyard name epitaph description author resurrected resurrection_enabled moderation created_at')
                .populate('author', 'name nickname')
                .populate('graveyard', 'title is_public moderation')
                .sort(sort)
                .skip(options.skip)
                .limit(options.limit)
                .lean(),
            Project.countDocuments(query),
        ]);

        const projectIds = projects.map((project) => project._id);
        const counts = projectIds.length
            ? await Flower.aggregate([
                { $match: { project: { $in: projectIds } } },
                { $group: { _id: '$project', count: { $sum: 1 } } },
            ])
            : [];
        const countById = new Map(counts.map((count) => [count._id.toString(), count.count]));

        return res.status(200).json({
            data: projects.map((project) => ({
                id: project._id,
                name: project.name,
                epitaph: project.epitaph,
                description: project.description,
                author: project.author
                    ? {
                        id: project.author._id,
                        name: project.author.name || '',
                        nickname: project.author.nickname || '',
                    }
                    : null,
                graveyard: project.graveyard
                    ? {
                        id: project.graveyard._id,
                        title: project.graveyard.title || '',
                        is_public: project.graveyard.is_public !== false,
                        moderation: moderationOrDefault(project.graveyard.moderation),
                    }
                    : null,
                resurrected: Boolean(project.resurrected),
                resurrection_enabled: Boolean(project.resurrection_enabled),
                flower_count: countById.get(project._id.toString()) || 0,
                moderation: moderationOrDefault(project.moderation),
                created_at: project.created_at,
            })),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        return next(error);
    }
}

// Grants or removes admin access for another account. Admins cannot remove
// their own access so there is always at least one admin left in the archive.
async function setUserAdmin(req, res, next) {
    try {
        const { id } = req.params;
        const { admin } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({
                error: { message: 'User not found', status: 404 },
            });
        }

        if (typeof admin !== 'boolean') {
            return res.status(400).json({
                error: {
                    message: 'Validation failed',
                    fields: { admin: 'Must be true or false' },
                    status: 400,
                },
            });
        }

        if (req.user._id.toString() === id && !admin) {
            return res.status(400).json({
                error: {
                    message: 'You cannot remove your own admin access',
                    status: 400,
                },
            });
        }

        const user = await User.findById(id);
        if (!user) {
            return res.status(404).json({
                error: { message: 'User not found', status: 404 },
            });
        }

        user.admin = admin;
        await user.save();

        return res.status(200).json({
            data: {
                id: user._id,
                nickname: user.nickname,
                admin: Boolean(user.admin),
            },
        });
    } catch (error) {
        return next(error);
    }
}

// Hides, archives, or restores a graveyard or project without deleting it.
// The row stays in the database so the owner can still see it in their dashboard.
async function moderateTarget(req, res, next) {
    try {
        const { target_type, target_id, action } = req.body || {};

        const types = {
            graveyard: Graveyard,
            project: Project,
        };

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

        if (!MODERATION_ACTIONS.includes(action)) {
            return res.status(400).json({
                error: {
                    message: 'action must be active, hidden or archived',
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
            moderated_at: action === 'active' ? null : new Date(),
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

module.exports = {
    getOverview,
    listUsers,
    listGraveyards,
    listProjects,
    setUserAdmin,
    moderateTarget,
};
