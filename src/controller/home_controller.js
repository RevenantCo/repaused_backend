const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const { projectView } = require('../utils/project_metadata');

async function getHome(req, res, next) {
    try {
        const graveyards = await Graveyard.find({ is_public: true }).select('_id').lean();
        const publicGraveyardIds = graveyards.map((graveyard) => graveyard._id);
        const featuredProjects = await Project
            .find({ graveyard: { $in: publicGraveyardIds } })
            .select('name epitaph description github author resurrected flowers')
            .populate('author', 'name nickname')
            .sort({ flowers: -1, created_at: -1, _id: -1 })
            .limit(3)
            .lean();

        return res.status(200).json({
            data: { featuredProjects: featuredProjects.map(projectView) },
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { getHome };