const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Project = require('../model/project');
const Graveyard = require('../model/graveyard');
const Flower = require('../model/flower');
const ResurrectionRequest = require('../model/resurrection_request');
const Notification = require('../model/notification');
const User = require('../model/user');
const { createProjectValidation, updateProjectValidation, importProjectValidation } = require('../utils/validator');
const { getRequester, getOwnedProject } = require('../utils/project_access');
const { parseRepositoryUrl, fetchRepo, fetchReadme, fetchLastCommitDate } = require('../utils/github');
const { projectView } = require('../utils/project_metadata');
const { escapeRegex, paginationFor, parseListQuery } = require('../utils/list_query');

const PUBLIC_GRAVEYARD_FILTER = {
    is_public: true,
    'moderation.status': { $nin: ['hidden', 'archived'] },
};

// Adds a new abandoned project inside one of the logged-in user's graveyards.
// GitHub metadata is usually imported by the owner from the repository URL and
// can then be corrected by hand before the project is created.
async function createProject(req, res, next) {
    try {
        const result = createProjectValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: result.fields, status: 400 },
            });
        }

        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({
                error: { message: 'Unauthorized', status: 401 },
            });
        }

        const id = req.params.id || req.body.graveyard || req.body.graveyard_id;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({
                error: { message: 'Graveyard not found', status: 404 },
            });
        }

        const graveyard = await Graveyard.findOne({ _id: id, owner: user._id });
        if (!graveyard) {
            return res.status(404).json({
                error: { message: 'Graveyard not found', status: 404 },
            });
        }

        const project = await Project.create({ ...result.data, graveyard: id, author: user._id });

        const saved = await Project.findById(project._id)
            .select('name epitaph description cause_of_death github author resurrected resurrection_enabled moderation')
            .populate('author', 'name nickname')
            .lean();

        return res.status(201).json({
            message: 'Project created successfully',
            data: projectView(saved, { flowerCount: 0 }),
        });
    } catch (error) {
        return next(error);
    }
}

// Lets the owner change a project's name, epitaph, description, or GitHub details.
// Sending only one GitHub field keeps the other GitHub fields as they were.
async function updateProject(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({
                error: { message: 'Unauthorized', status: 401 },
            });
        }

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({
                error: { message: 'Project not found', status: 404 },
            });
        }

        const project = await getOwnedProject(id, user);
        if (!project) {
            return res.status(404).json({
                error: { message: 'Project not found', status: 404 },
            });
        }

        const result = updateProjectValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: result.fields, status: 400 },
            });
        }

        if (result.data.github) {
            project.github = { ...(project.github || {}), ...result.data.github };
            delete result.data.github;
        }

        Object.assign(project, result.data);
        await project.save();

        const saved = await Project.findById(id)
            .select('name epitaph description cause_of_death github author resurrected resurrection_enabled moderation')
            .populate('author', 'name nickname')
            .lean();

        return res.status(200).json({
            message: 'Project updated successfully',
            data: { ...projectView(saved, { flowerCount: await Flower.countDocuments({ project: id }) }), moderation: saved.moderation || { status: 'active', moderated_at: null } },
        });
    } catch (error) {
        return next(error);
    }
}

async function getOptionalUser(req) {
    const header = req.headers?.authorization || '';
    const [type, token] = header.split(' ');
    if (type !== 'Bearer' || !token) return null;
    try {
        const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS512'] });
        if (!payload?.nickname) return null;
        const user = await User.findOne({ nickname: payload.nickname }).select('_id nickname deleted_at');
        if (!user || user.deleted_at) return null;
        return user;
    } catch {
        return null;
    }
}

// Shows a single project and its GitHub information to any visitor.
// Returns a not-found message when the project id does not exist.
async function getProject(req, res, next) {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({
                error: { message: 'Project not found', status: 404 },
            });
        }

        const project = await Project
            .findById(id)
            .select('name epitaph description cause_of_death github author resurrected flowers moderation graveyard resurrection_enabled')
            .populate('author', 'name nickname')
            .lean();

        if (!project || ['hidden', 'archived'].includes(project.moderation?.status)) {
            return res.status(404).json({
                error: { message: 'Project not found', status: 404 },
            });
        }

        const graveyard = await Graveyard.findById(project.graveyard)
            .select('title is_public moderation')
            .lean();

        if (!graveyard || !graveyard.is_public || ['hidden', 'archived'].includes(graveyard.moderation?.status)) {
            return res.status(404).json({
                error: { message: 'Project not found', status: 404 },
            });
        }

        const viewer = await getOptionalUser(req);

        const [flower_count, projectCount, authorStatsAgg, viewerFlower] = await Promise.all([
            Flower.countDocuments({ project: id }),
            Project.countDocuments({ graveyard: project.graveyard, 'moderation.status': { $nin: ['hidden', 'archived'] } }),
            project.author?._id
                ? Project.aggregate([
                    { $match: { author: project.author._id, 'moderation.status': { $nin: ['hidden', 'archived'] } } },
                    {
                        $group: {
                            _id: '$author',
                            graves_count: { $sum: 1 },
                            resurrected_count: { $sum: { $cond: [{ $eq: ['$resurrected', true] }, 1, 0] } },
                        },
                    },
                ])
                : Promise.resolve([]),
            viewer ? Flower.exists({ project: id, user: viewer._id }) : Promise.resolve(null),
        ]);

        const authorStats = authorStatsAgg[0] || { graves_count: 0, resurrected_count: 0 };

        return res.status(200).json({
            data: {
                ...projectView(project, { flowerCount: flower_count, authorStats }),
                moderation: project.moderation || { status: 'active', moderated_at: null },
                graveyard: {
                    id: graveyard._id,
                    title: graveyard.title,
                    project_count: projectCount,
                },
                viewer_has_flowered: Boolean(viewerFlower),
            },
        });
    } catch (error) {
        return next(error);
    }
}

// Shows every project with their information
// receives a query parameter to filter, pagination and to return less projects
async function getProjects(req, res, next) {
    try {
        const options = parseListQuery(req.query, {
            defaultLimit: 8,
            allowedSorts: new Set(['created_at', 'flowers', 'name']),
            extraParams: ['resurrected'],
        });
        const resurrected = req.query.resurrected;

        if (!options || (resurrected !== undefined &&
            (typeof resurrected !== 'string' || !['true', 'false'].includes(resurrected)))) {
            return res.status(400).json({
                error: { message: 'Invalid project query parameters', status: 400 },
            });
        }

        const graveyards = await Graveyard.find({ ...PUBLIC_GRAVEYARD_FILTER }).select('_id').lean();
        const publicGraveyardIds = graveyards.map((graveyard) => graveyard._id);
        const query = {
            graveyard: { $in: publicGraveyardIds },
            'moderation.status': { $nin: ['hidden', 'archived'] },
        };

        if (options.filter) {
            query.name = { $regex: escapeRegex(options.filter), $options: 'i' };
        }
        if (resurrected !== undefined) query.resurrected = resurrected === 'true';


        const sortOrder = options.sort === 'name'
            ? { name: options.direction, _id: options.direction }
            : { created_at: options.direction, _id: options.direction };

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
                            from: require('../model/user').collection.name,
                            localField: 'author',
                            foreignField: '_id',
                            pipeline: [{ $project: { name: 1, nickname: 1 } }],
                            as: 'author',
                        },
                    },
                    { $addFields: { author: { $arrayElemAt: ['$author', 0] } } },
                    { $project: { name: 1, epitaph: 1, description: 1, cause_of_death: 1, github: 1, author: 1, resurrected: 1, resurrection_enabled: 1, flower_count: 1 } },
                ]),
                Project.countDocuments(query),
            ]);

            return res.status(200).json({
                data: projects.map(p => projectView(p, { flowerCount: p.flower_count || 0 })),
                pagination: paginationFor({ page: options.page, limit: options.limit, total }),
            });
        }

        const [projects, total] = await Promise.all([
            Project
                .find(query)
                .select('name epitaph description cause_of_death github author resurrected resurrection_enabled')
                .populate('author', 'name nickname')
                .sort(sortOrder)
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
            data: projects.map(p => projectView(p, { flowerCount: countById.get(p._id.toString()) || 0 })),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        return next(error);
    }
}

async function importProject(req, res, next) {
    try {
        const result = importProjectValidation(req.body);
        if (!result.ok) return res.status(400).json({
            error: { message: 'Validation failed', fields: result.fields, status: 400 },
        });

        const user = await getRequester(req);
        if (!user) return res.status(401).json({
            error: { message: 'Unauthorized', status: 401 },
        });

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) return res.status(404).json({ 
            error: { message: 'ID not found', status: 404 }, 
        });
        const graveyard = await Graveyard.findOne({ _id: id, owner: user._id });
        if (!graveyard) return res.status(404).json({
            error: { message: 'Graveyard not found', status: 404 },
        });

        const parsed = parseRepositoryUrl(result.data.repo_url);
        if (!parsed) {
            return res.status(400).json({
                error: { message: 'Validation failed', fields: { repo_url: 'Must be a valid public GitHub repository URL' }, status: 400 },
            });
        }

        let repo, readme, lastCommit;

        try {
            repo = await fetchRepo(parsed.owner, parsed.repo);
            readme = await fetchReadme(parsed.owner, parsed.repo);
            lastCommit = await fetchLastCommitDate(parsed.owner, parsed.repo);
        } catch (error) {
            return res.status(error.status || 502).json({
                error: { message: 'Could not import this repository from GitHub', status: error.status || 502 },
            });
        }
        const description =
            result.data.description ||
            repo.description ||
            (readme ? readme.slice(0, 200) : 'Imported from GitHub');

        const lastCommitDate = lastCommit?.date ?? lastCommit ?? null;
        const commitsCount = typeof lastCommit === 'object' && lastCommit !== null ? (lastCommit.commits ?? 0) : 0;

        const project = await Project.create({
            graveyard: id,
            name: repo.name,
            epitaph: result.data.epitaph || repo.description?.slice(0, 120) || 'Imported from GitHub',
            description,
            cause_of_death: result.data.cause_of_death || '',
            resurrection_enabled: result.data.resurrection_enabled ?? false,
            author: user._id,
            github: {
                repository_url: parsed.url,
                repo_name: repo.name,
                readme,
                description: repo.description || '',
                stars: repo.stargazers_count ?? 0,
                commits: commitsCount,
                main_language: repo.language || '',
                last_commit_date: lastCommitDate ? new Date(lastCommitDate) : null,
                creation_date: repo.created_at ? new Date(repo.created_at) : null,
            },
        });

        const saved = await Project.findById(project._id)
            .select('name epitaph description cause_of_death github author resurrected resurrection_enabled moderation')
            .populate('author', 'name nickname')
            .lean();

        return res.status(201).json({
            message: "Project imported successfully",
            data: projectView(saved, { flowerCount: 0 }),
        });

    } catch (error) {
        return next(error);

    }
}

// Records one flower from the logged-in user for a visible project.
// If they already gave one, returns the current state without adding another row.
async function giveFlower(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const project = await Project.findById(id).select('_id graveyard moderation').lean();
        if (!project || ['hidden', 'archived'].includes(project.moderation?.status)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const graveyard = await Graveyard.findById(project.graveyard)
            .select('is_public moderation')
            .lean();
        if (!graveyard || !graveyard.is_public || ['hidden', 'archived'].includes(graveyard.moderation?.status)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        let alreadyGiven = false;
        try {
            await Flower.create({ user: user._id, project: id });
        } catch (error) {
            if (error && error.code === 11000) {
                alreadyGiven = true;
            } else {
                throw error;
            }
        }

        const flower_count = await Flower.countDocuments({ project: id });

        return res.status(alreadyGiven ? 200 : 201).json({
            data: {
                project_id: id,
                flowered: true,
                already_given: alreadyGiven,
                flower_count,
            },
        });
    } catch (error) {
        return next(error);
    }
}

// Returns the projects this logged-in user gave flowers to, for "my interests" cards.
async function getMyFloweredProjects(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const flowers = await Flower.find({ user: user._id })
            .select('project created_at')
            .sort({ created_at: -1 })
            .lean();

        if (flowers.length === 0) {
            return res.status(200).json({ data: [] });
        }

        const projectIds = flowers.map(f => f.project);
        const projects = await Project.find({ _id: { $in: projectIds } })
            .select('_id name epitaph cause_of_death graveyard moderation resurrection_enabled')
            .lean();

        const visible = projects.filter(p => !['hidden', 'archived'].includes(p.moderation?.status));
        const visibleIds = visible.map(p => p._id);

        const counts = visibleIds.length
            ? await Flower.aggregate([
                { $match: { project: { $in: visibleIds } } },
                { $group: { _id: '$project', count: { $sum: 1 } } },
            ])
            : [];
        const countById = new Map(counts.map(c => [c._id.toString(), c.count]));

        const projectById = new Map(visible.map(p => [p._id.toString(), p]));
        const data = flowers
            .map(f => projectById.get(f.project.toString()))
            .filter(Boolean)
            .map(p => ({
                id: p._id,
                name: p.name,
                epitaph: p.epitaph,
                cause_of_death: p.cause_of_death || '',
                graveyard: p.graveyard,
                flower_count: countById.get(p._id.toString()) || 0,
                resurrection_enabled: !!p.resurrection_enabled,
            }));

        return res.status(200).json({ data });
    } catch (error) {
        return next(error);
    }
}

// Deletes a project owned by the logged-in user and cleans up related records.
async function deleteProject(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const project = await getOwnedProject(id, user);
        if (!project) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const requests = await ResurrectionRequest.find({ project: id }).select('_id').lean();
        const requestIds = requests.map(r => r._id);

        await Promise.all([
            Flower.deleteMany({ project: id }),
            ResurrectionRequest.deleteMany({ project: id }),
            Notification.deleteMany({ $or: [{ project: id }, { request: { $in: requestIds } }] }),
            Project.deleteOne({ _id: id }),
        ]);

        return res.status(200).json({ message: 'Project deleted successfully' });
    } catch (error) {
        return next(error);
    }
}

// Lists resurrection prayers for a project the logged-in user owns.
async function getProjectPrayers(req, res, next) {
    try {
        const user = await getRequester(req);
        if (!user) {
            return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
        }

        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const project = await getOwnedProject(id, user);
        if (!project) {
            return res.status(404).json({ error: { message: 'Project not found', status: 404 } });
        }

        const prayers = await ResurrectionRequest.find({ project: id })
            .select('_id requester message status created_at decided_at')
            .sort({ created_at: -1 })
            .lean();

        const requesterIds = [...new Set(prayers.map(p => p.requester.toString()))];
        const requesters = requesterIds.length
            ? await User.find({ _id: { $in: requesterIds } }).select('_id nickname').setOptions({ includeDeleted: true }).lean()
            : [];
        const nicknameById = new Map(requesters.map(u => [u._id.toString(), u.nickname]));

        return res.status(200).json({
            data: prayers.map(p => ({
                id: p._id,
                requester: {
                    _id: p.requester,
                    nickname: nicknameById.get(p.requester.toString()) || null,
                },
                message: p.message || '',
                status: p.status,
                created_at: p.created_at,
                decided_at: p.decided_at || null,
            })),
        });
    } catch (error) {
        return next(error);
    }
}

module.exports = { createProject, updateProject, getProject, importProject, giveFlower, getMyFloweredProjects, getProjects, deleteProject, getProjectPrayers };
