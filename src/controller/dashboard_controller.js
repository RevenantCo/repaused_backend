const { getRequester } = require('../utils/project_access');
const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const { projectView } = require('../utils/project_metadata');
const { escapeRegex, paginationFor, parseListQuery } = require('../utils/list_query');


// Builds the dashboard data: the logged-in user's graveyards with each one's projects.
// It only reads records owned by that user, so nobody else's work is included.
async function getDashboard(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({
                error: { message: 'Unauthorized', status: 401 },
            });
        }

        const graveyards = await Graveyard
            .find({ owner: user._id })
            .select('_id title description is_public')
            .sort({ created_at: -1 })
            .lean();

        const ids = graveyards.map(g => g._id);

        const projects = await Project
            .find({ graveyard: { $in: ids } })
            .select('_id graveyard name epitaph description github author resurrected flowers')
            .populate('author', 'name nickname')
            .lean();

        const byGraveyard = new Map(ids.map(id => [id.toString(), []]));

        for (const project of projects) {
            const key = project.graveyard.toString();
            byGraveyard.get(key)?.push(projectView(project));
        }

        return res.status(200).json({
            data: graveyards.map(g => ({
                id: g._id,
                title: g.title,
                description: g.description,
                is_public: g.is_public,
                projects: byGraveyard.get(g._id.toString()),
            })),
        });
    } catch (error) {
        return next(error);
    }
}

async function getDashboardProjects(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const options = parseListQuery(req.query, {
            defaultLimit: 12,
            allowedSorts: new Set(['created_at', 'flowers', 'name']),
            extraParams: ['resurrected'],
        });
        const resurrected = req.query.resurrected;
        if (!options || (resurrected !== undefined &&
            (typeof resurrected !== 'string' || !['true', 'false'].includes(resurrected)))) {
            return res.status(400).json({
                error: { message: 'Invalid dashboard project query parameters', status: 400 },
            });
        }

        const graveyards = await Graveyard.find({ owner: user._id }).select('_id title').lean();
        const graveyardIds = graveyards.map((graveyard) => graveyard._id);
        const graveyardsById = new Map(
            graveyards.map((graveyard) => [graveyard._id.toString(), graveyard]),
        );
        const query = { graveyard: { $in: graveyardIds } };
        if (options.filter) query.name = { $regex: escapeRegex(options.filter), $options: 'i' };
        if (resurrected !== undefined) query.resurrected = resurrected === 'true';

        const sort = options.sort === 'flowers'
            ? { flowers: options.direction, created_at: -1, _id: -1 }
            : options.sort === 'name'
                ? { name: options.direction, _id: options.direction }
                : { created_at: options.direction, _id: options.direction };

        const [projects, total] = await Promise.all([
            Project.find(query)
                .select('graveyard name epitaph description github author resurrected flowers')
                .populate('author', 'name nickname')
                .sort(sort)
                .skip(options.skip)
                .limit(options.limit)
                .lean(),
            Project.countDocuments(query),
        ]);

        return res.status(200).json({
            data: projects.map((project) => ({
                ...projectView(project),
                graveyard: {
                    id: project.graveyard,
                    title: graveyardsById.get(project.graveyard.toString())?.title,
                },
            })),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        return next(error);
    }
}

async function getDashboardGraveyards(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const options = parseListQuery(req.query, {
            defaultLimit: 12,
            allowedSorts: new Set(['created_at', 'title', 'count']),
        });
        if (!options) {
            return res.status(400).json({
                error: { message: 'Invalid dashboard graveyard query parameters', status: 400 },
            });
        }

        const query = { owner: user._id };
        if (options.filter) query.title = { $regex: escapeRegex(options.filter), $options: 'i' };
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
                            { $match: { $expr: { $eq: ['$graveyard', '$$graveyardId'] } } },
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
                { $project: { title: 1, description: 1, is_public: 1, count: 1 } },
            ]),
            Graveyard.countDocuments(query),
        ]);

        return res.status(200).json({
            data: graveyards.map((graveyard) => ({ ...graveyard, id: graveyard._id })),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { getDashboard, getDashboardProjects, getDashboardGraveyards };