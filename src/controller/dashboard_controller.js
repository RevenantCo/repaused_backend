const { getRequester } = require('../utils/project_access');
const Graveyard = require('../model/graveyard');
const Project = require('../model/project');
const Flower = require('../model/flower');
const ResurrectionRequest = require('../model/resurrection_request');
const User = require('../model/user');const { projectView } = require('../utils/project_metadata');
const { escapeRegex, paginationFor, parseListQuery } = require('../utils/list_query');


// Builds the dashboard data in three separate sections:
// the user's own graveyards/projects, incoming prayers for their projects,
// and projects they gave flowers to.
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
            .select('_id title description is_public moderation')
            .sort({ created_at: -1 })
            .lean();

        const graveyardIds = graveyards.map(g => g._id);

        const projects = await Project
            .find({ graveyard: { $in: graveyardIds } })
            .select('_id graveyard name epitaph description github moderation resurrection_enabled')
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

        const byGraveyard = new Map(graveyardIds.map(id => [id.toString(), []]));

        for (const project of projects) {
            const key = project.graveyard.toString();
            byGraveyard.get(key)?.push({
                ...projectView(project, { flowerCount: countById.get(project._id.toString()) || 0 }),
                moderation: project.moderation || { status: 'active', moderated_at: null },
            });
        }

        const graveyardItems = graveyards.map(g => ({
            id: g._id,
            title: g.title,
            description: g.description,
            is_public: g.is_public,
            moderation: g.moderation || { status: 'active', moderated_at: null },
            projects: byGraveyard.get(g._id.toString()),
        }));

        const prayers = await ResurrectionRequest.find({ owner: user._id })
            .select('_id project requester message status created_at')
            .sort({ created_at: -1 })
            .lean();

        const prayerProjectIds = [...new Set(prayers.map(p => p.project.toString()))];
        const requesterIds = [...new Set(prayers.map(p => p.requester.toString()))];

        const [prayerProjects, requesters] = await Promise.all([
            prayerProjectIds.length
                ? Project.find({ _id: { $in: prayerProjectIds } }).select('_id name').lean()
                : [],
            requesterIds.length
                ? User.find({ _id: { $in: requesterIds } }).select('_id nickname').setOptions({ includeDeleted: true }).lean()
                : [],
        ]);

        const projectNameById = new Map(prayerProjects.map(p => [p._id.toString(), p.name]));
        const nicknameById = new Map(requesters.map(u => [u._id.toString(), u.nickname]));

        const prayerItems = prayers.map(p => ({
            id: p._id,
            project: {
                id: p.project,
                name: projectNameById.get(p.project.toString()) || null,
            },
            requester: {
                nickname: nicknameById.get(p.requester.toString()) || null,
            },
            message: p.message || '',
            status: p.status,
            created_at: p.created_at,
        }));

        const flowers = await Flower.find({ user: user._id })
            .select('project created_at')
            .sort({ created_at: -1 })
            .lean();

        let floweredItems = [];
        if (flowers.length > 0) {
            const floweredProjectIds = flowers.map(f => f.project);
            const floweredProjects = await Project.find({ _id: { $in: floweredProjectIds } })
                .select('_id name epitaph graveyard moderation resurrection_enabled')
                .lean();

            const visible = floweredProjects.filter(p => !['hidden', 'archived'].includes(p.moderation?.status));
            const visibleIds = visible.map(p => p._id);

            const flowerCounts = visibleIds.length
                ? await Flower.aggregate([
                    { $match: { project: { $in: visibleIds } } },
                    { $group: { _id: '$project', count: { $sum: 1 } } },
                ])
                : [];
            const flowerCountById = new Map(flowerCounts.map(c => [c._id.toString(), c.count]));
            const projectById = new Map(visible.map(p => [p._id.toString(), p]));

            floweredItems = flowers
                .map(f => projectById.get(f.project.toString()))
                .filter(Boolean)
                .map(p => ({
                    id: p._id,
                    name: p.name,
                    epitaph: p.epitaph,
                    graveyard: p.graveyard,
                    flower_count: flowerCountById.get(p._id.toString()) || 0,
                    resurrection_enabled: !!p.resurrection_enabled,
                }));
        }

        return res.status(200).json({
            data: {
                graveyards: {
                    count: graveyardItems.length,
                    items: graveyardItems,
                },
                incoming_prayers: {
                    count: prayerItems.length,
                    items: prayerItems,
                },
                flowered_projects: {
                    count: floweredItems.length,
                    items: floweredItems,
                },
            },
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

        if (options.sort === 'flowers') {
            const [projects, total] = await Promise.all([
                Project.aggregate([
                    { $match: query },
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
                    { $sort: { flower_count: options.direction, created_at: -1, _id: -1 } },
                    { $skip: options.skip },
                    { $limit: options.limit },
                    {
                        $lookup: {
                            from: User.collection.name,
                            localField: 'author',
                            foreignField: '_id',
                            pipeline: [{ $project: { name: 1, nickname: 1 } }],
                            as: 'author',
                        },
                    },
                    { $addFields: { author: { $arrayElemAt: ['$author', 0] } } },
                    { $project: { graveyard: 1, name: 1, epitaph: 1, description: 1, cause_of_death: 1, github: 1, author: 1, resurrected: 1, resurrection_enabled: 1, moderation: 1, flower_count: 1 } },
                ]),
                Project.countDocuments(query),
            ]);

            return res.status(200).json({
                data: projects.map((project) => ({
                    ...projectView(project, { flowerCount: project.flower_count || 0 }),
                    moderation: project.moderation || { status: 'active', moderated_at: null },
                    graveyard: {
                        id: project.graveyard,
                        title: graveyardsById.get(project.graveyard.toString())?.title,
                    },
                })),
                pagination: paginationFor({ page: options.page, limit: options.limit, total }),
            });
        }

        const sort = options.sort === 'name'
            ? { name: options.direction, _id: options.direction }
            : { created_at: options.direction, _id: options.direction };

        const [projects, total] = await Promise.all([
            Project.find(query)
                .select('graveyard name epitaph description cause_of_death github author resurrected moderation resurrection_enabled')
                .populate('author', 'name nickname')
                .sort(sort)
                .skip(options.skip)
                .limit(options.limit)
                .lean(),
            Project.countDocuments(query),
        ]);

        const ids = projects.map(p => p._id);
        const counts = ids.length
            ? await Flower.aggregate([
                { $match: { project: { $in: ids } } },
                { $group: { _id: '$project', count: { $sum: 1 } } },
            ])
            : [];
        const countById = new Map(counts.map(c => [c._id.toString(), c.count]));

        return res.status(200).json({
            data: projects.map((project) => ({
                ...projectView(project, { flowerCount: countById.get(project._id.toString()) || 0 }),
                moderation: project.moderation || { status: 'active', moderated_at: null },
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