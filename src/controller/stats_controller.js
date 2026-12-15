const Project = require('../model/project');
const Flower = require('../model/flower');

async function getStats(req, res, next) {
    try {
        const [stats] = await Project.aggregate([
            {
                $lookup: {
                    from: 'graveyards',
                    localField: 'graveyard',
                    foreignField: '_id',
                    as: 'graveyard',
                },
            },
            { $unwind: '$graveyard' },
            {
                $match: {
                    'graveyard.is_public': true,
                    'graveyard.moderation.status': { $nin: ['hidden', 'archived'] },
                    'moderation.status': { $nin: ['hidden', 'archived'] },
                },
            },
            {
                $group: {
                    _id: null,
                    projects: { $sum: 1 },
                    buried: {
                        $sum: { $cond: [{ $eq: ['$resurrected', true] }, 0, 1] },
                    },
                    resurrected: {
                        $sum: { $cond: [{ $eq: ['$resurrected', true] }, 1, 0] },
                    },
                    projectIds: { $push: '$_id' },
                },
            },
            { $project: { _id: 0, projects: 1, buried: 1, resurrected: 1, projectIds: 1 } },
        ]);

        const projectIds = stats?.projectIds || [];
        const [flowerAgg] = projectIds.length
            ? await Flower.aggregate([
                { $match: { project: { $in: projectIds } } },
                { $count: 'flowers' },
            ])
            : [];

        return res.status(200).json({
            data: {
                projects: stats?.projects || 0,
                buried: stats?.buried || 0,
                resurrected: stats?.resurrected || 0,
                flowers: flowerAgg?.flowers || 0,
            },
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { getStats };