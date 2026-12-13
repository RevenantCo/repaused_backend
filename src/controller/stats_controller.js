const Project = require('../model/project');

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
            { $match: { 'graveyard.is_public': true } },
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
                    flowers: { $sum: { $ifNull: ['$flowers', 0] } },
                },
            },
            { $project: { _id: 0, projects: 1, buried: 1, resurrected: 1, flowers: 1 } },
        ]);

        return res.status(200).json({
            data: stats || { projects: 0, buried: 0, resurrected: 0, flowers: 0 },
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { getStats };