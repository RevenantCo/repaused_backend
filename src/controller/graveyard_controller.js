const { default: mongoose } = require('mongoose');
const { createGraveyardValidation, updateGraveyardValidation } = require('../utils/validator');
const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const User = require('../model/user');
const { projectView } = require('../utils/project_metadata');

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
        const graveyards = await Graveyard
            .find({ is_public: true })
            .select('title description owner')
            .populate('owner', 'name nickname')
            .lean();

        const counts = await Project.aggregate([
            { $match: { graveyard: { $in: graveyards.map(g => g._id) } } },
            { $group: { _id: '$graveyard', count: { $sum: 1 } } },
        ]);
        const countsByGraveyard = new Map(
            counts.map(({ _id, count }) => [_id.toString(), count]),
        );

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
                    count: countsByGraveyard.get(graveyard._id.toString()) || 0,
                };
            }),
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
            .findOne({ _id: id, is_public: true })
            .select('title description')
            .lean();

        if (!graveyard) {
            return res.status(404).json({
                message: "Graveyards not found",
                status: 404
            });
        }



        const projects = await Project
            .find({ graveyard: id })
            .select('_id name epitaph description github author resurrected flowers')
            .populate('author', 'name nickname')
            .lean();
        return res.status(200).json({
            message: "Graveyards details fetched successfully",
            data: {
                title: graveyard.title,
                description: graveyard.description,
                projects: projects.map(projectView),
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