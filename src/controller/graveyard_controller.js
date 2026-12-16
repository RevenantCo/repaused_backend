const { default: mongoose } = require('mongoose');
const { createGraveyardValidation, updateGraveyardValidation } = require('../utils/validator');
const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const User = require('../model/user');
const Flower = require('../model/flower');
const { projectView } = require('../utils/project_metadata');
const { escapeRegex, paginationFor, parseListQuery } = require('../utils/list_query');

const PUBLIC_GRAVEYARD_FILTER = {
    is_public: true,
    'moderation.status': { $nin: ['hidden', 'archived'] },
};

// Two-letter avatar text for a graveyard owner, derived from their name.
function initialsFor(name, nickname) {
    const source = (name || nickname || '').trim();
    if (!source) return 'NA';

    const parts = source.split(/\s+/).filter(Boolean);

    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }

    return source.slice(0, 2).toUpperCase();
}


// Sends visitors the list of graveyards that are marked as public.
// Each graveyard includes its owner summary and project count for the cards.
async function getGraveyards(req, res, next) {
    try {
        const options = parseListQuery(req.query, {
            allowedSorts: new Set(['created_at', 'title', 'count']),
        });
        if (!options) {
            return res.status(400).json({
                error: { message: 'Invalid graveyard query parameters', status: 400 },
            });
        }

        const query = { ...PUBLIC_GRAVEYARD_FILTER };
        if (options.filter) {
            query.title = { $regex: escapeRegex(options.filter), $options: 'i' };
        }

        const sort = options.sort === 'count'
            ? { count: options.direction, created_at: -1, _id: -1 }
            : options.sort === 'title'
                ? { title: options.direction, _id: options.direction }
                : { created_at: options.direction, _id: options.direction };

        const [graveyards, total] = await Promise.all([
            Graveyard.aggregate([
                { $match: query },
                {
                    $lookup: {
                        from: Project.collection.name,
                        let: { graveyardId: '$_id' },
                        pipeline: [
                            {
                                $match: {
                                    $expr: { $eq: ['$graveyard', '$$graveyardId'] },
                                    'moderation.status': { $nin: ['hidden', 'archived'] },
                                },
                            },
                            { $count: 'count' },
                        ],
                        as: 'projectCount',
                    },
                },
                {
                    $addFields: {
                        count: { $ifNull: [{ $arrayElemAt: ['$projectCount.count', 0] }, 0] },
                    },
                },
                { $sort: sort },
                { $skip: options.skip },
                { $limit: options.limit },
                {
                    $lookup: {
                        from: User.collection.name,
                        localField: 'owner',
                        foreignField: '_id',
                        pipeline: [{ $project: { name: 1, nickname: 1 } }],
                        as: 'owner',
                    },
                },
                { $addFields: { owner: { $arrayElemAt: ['$owner', 0] } } },
                { $project: { title: 1, description: 1, owner: 1, count: 1, created_at: 1, is_public: 1 } },
            ]),
            Graveyard.countDocuments(query),
        ]);

        return res.status(200).json({
            message: "Graveyards fetched successfully",
            data: graveyards.map(graveyard => {
                const ownerName = graveyard.owner?.name || '';
                const nickname = graveyard.owner?.nickname || '';

                return {
                    ...graveyard,
                    owner: {
                        name: ownerName,
                        nickname,
                        initials: initialsFor(ownerName, nickname),
                        handle: nickname,
                    },
                    count: graveyard.count || 0,
                };
            }),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        next(error);
    }

}

// Shows one public graveyard plus all the projects inside it.
// Returns a not-found message if the graveyard does not exist.
async function getGraveyardById(req, res, next) {
    try {

        const { id } = req.params
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({
                message: "Graveyards not found",
                status: 404
            });
        }

        const graveyard = await Graveyard
            .findOne({ _id: id, ...PUBLIC_GRAVEYARD_FILTER })
            .select('title description owner created_at')
            .populate('owner', 'name nickname')
            .lean();

        if (!graveyard) {
            return res.status(404).json({
                message: "Graveyards not found",
                status: 404
            });
        }



        const projects = await Project
            .find({ graveyard: id, 'moderation.status': { $nin: ['hidden', 'archived'] } })
            .select('_id name epitaph description cause_of_death github author resurrected flowers resurrection_enabled')
            .populate('author', 'name nickname')
            .lean();

        const projectIds = projects.map(p => p._id);
        const counts = projectIds.length
            ? await Flower.aggregate([
                { $match: { project: { $in: projectIds } } },
                { $group: { _id: '$project', count: { $sum: 1 } } },
            ])
            : [];
        const countById = new Map(counts.map(c => [c._id.toString(), c.count]));

        const ownerName = graveyard.owner?.name || '';
        const ownerNickname = graveyard.owner?.nickname || '';

        return res.status(200).json({
            message: "Graveyards details fetched successfully",
            data: {
                id: graveyard._id,
                title: graveyard.title,
                description: graveyard.description,
                created_at: graveyard.created_at,
                owner: graveyard.owner
                    ? {
                        name: ownerName,
                        nickname: ownerNickname,
                        initials: initialsFor(ownerName, ownerNickname),
                        handle: ownerNickname,
                    }
                    : null,
                projects: projects.map(proj => projectView(proj, { flowerCount: countById.get(proj._id.toString()) || 0 })),
            },
        });
    } catch (error) {
        next(error);
    }

}

// Creates a new graveyard and records the logged-in user as its owner.
// Requires a title and a description.
async function createGraveyard(req, res, next) {
    try {
        const result = createGraveyardValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: result.fields, status: 400 },
            });
        }

        const user = await User.findOne({ nickname: req.auth.nickname });
        if (!user || user.deleted_at) {
            return res.status(401).json({
                error: { message: 'Unauthorized', status: 401 },
            });
        }

        const graveyard = await Graveyard.create({
            ...result.data,
            owner: user._id,
        });

        return res.status(201).json({
            message: 'Graveyard created successfully',
            data: graveyard
        });
    } catch (error) {
        return next(error);
    }
}

// Lets the owner change a graveyard's title or description.
// Other logged-in users are not allowed to change it.
async function updateGraveyard(req, res, next) {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({
                error: { message: 'Graveyard not found', status: 404 },
            });
        }

        const result = updateGraveyardValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: result.fields, status: 400 },
            });
        }

        const user = await User.findOne({ nickname: req.auth.nickname });
        if (!user || user.deleted_at) {
            return res.status(401).json({
                error: { message: 'Unauthorized', status: 401 },
            });
        }

        const graveyard = await Graveyard.findById(id);
        if (!graveyard) {
            return res.status(404).json({
                error: { message: 'Graveyard not found', status: 404 },
            });
        }

        if (!graveyard.owner.equals(user._id)) {
            return res.status(403).json({
                error: {
                    message: 'You are not the owner of this graveyard',
                    status: 403,
                },
            });
        }

        Object.assign(graveyard, result.data);
        await graveyard.save();

        return res.status(200).json({ 
            message: 'Graveyard updated successfully',
            data: graveyard });
    } catch (error) {
        return next(error);
    }
}

// Returns just the graveyards owned by the logged-in user.
// Used for the simple "my graveyards" list.
async function getUserGraveyard(req, res, next)
{
    try {
        const user = await User.findOne({ nickname: req.auth.nickname });
        if (!user || user.deleted_at) {
            return res.status(401).json({
                error: { message: 'Unauthorized', status: 401 },
            });
        }

        const graveyards = await Graveyard
            .find({ owner: user._id })
            .select('_id title description is_public')
            .sort({ created_at: -1 })
            .lean();

        return res.status(200).json({ 
            message: 'User graveyards fetched successfully',
            data: graveyards });
    } catch (error) {
        return next(error);
    }
}



module.exports = { getGraveyards, getGraveyardById, createGraveyard, updateGraveyard, getUserGraveyard };