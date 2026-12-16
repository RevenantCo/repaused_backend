const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const Flower = require('../model/flower');
const { projectView } = require('../utils/project_metadata');

async function getHome(req, res, next) {
    try {
        const graveyards = await Graveyard.find({
            is_public: true,
            'moderation.status': { $nin: ['hidden', 'archived'] },
        }).select('_id').lean();
        const publicGraveyardIds = graveyards.map((graveyard) => graveyard._id);

        const featuredProjects = await Project.aggregate([
            {
                $match: {
                    graveyard: { $in: publicGraveyardIds },
                    'moderation.status': { $nin: ['hidden', 'archived'] },
                },
            },
            {
                $lookup: {
                    from: Flower.collection.name,
                    let: { projectId: '$_id' },
                    pipeline: [
                        { $match: { $expr: { $eq: ['$project', '$$projectId'] } } },
                        { $count: 'count' },
                    ],
                    as: 'flowerDocs',
                },
            },
            { $addFields: { flower_count: { $ifNull: [{ $arrayElemAt: ['$flowerDocs.count', 0] }, 0] } } },
            { $sort: { flower_count: -1, created_at: -1, _id: -1 } },
            { $limit: 3 },
            {
                $lookup: {
                    from: require('../model/user').collection.name,
                    localField: 'author',
                    foreignField: '_id',
                    pipeline: [{ $project: { name: 1, nickname: 1 } }],
                    as: 'author',
                },
            },
            { $addFields: { author: { $arrayElemAt: ['$author', 0] } } },
            {
                $project: {
                    name: 1, epitaph: 1, description: 1, cause_of_death: 1, github: 1, author: 1,
                    resurrected: 1, resurrection_enabled: 1, flower_count: 1,
                },
            },
        ]);

        return res.status(200).json({
            data: { featuredProjects: featuredProjects.map(p => projectView(p, { flowerCount: p.flower_count || 0 })) },
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { getHome };