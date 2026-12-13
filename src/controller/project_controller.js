const mongoose = require('mongoose');
const Project = require('../model/project');
const Graveyard = require('../model/graveyard');
const { createProjectValidation, updateProjectValidation } = require('../utils/validator');
const { getRequester, getOwnedProject } = require('../utils/project_access');
const { projectView } = require('../utils/project_metadata');
const { escapeRegex, paginationFor, parseListQuery } = require('../utils/list_query');

// Adds a new abandoned project inside one of the logged-in user's graveyards.
// The GitHub details are typed in by the owner; nothing is fetched from GitHub.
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

        if (!result.data.author) {
            result.data.author = user._id;
        }

        const project = await Project.create({ ...result.data, graveyard: id });

        const saved = await Project.findById(project._id)
            .select('name epitaph description github author resurrected flowers')
            .populate('author', 'name nickname')
            .lean();

        return res.status(201).json({
            message: 'Project created successfully',
            data: projectView(saved),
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
            .select('name epitaph description github author resurrected flowers')
            .populate('author', 'name nickname')
            .lean();

        return res.status(200).json({
            message: 'Project updated successfully',
            data: projectView(saved),
        });
    } catch (error) {
        return next(error);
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
            .findOne({ _id: id })
            .select('graveyard name epitaph description github author resurrected flowers')
            .populate('author', 'name nickname')
            .lean();

        if (!project || !await Graveyard.exists({ _id: project.graveyard, is_public: true })) {
            return res.status(404).json({
                error: { message: 'Project not found', status: 404 },
            });
        }

        return res.status(200).json({
            data: projectView(project),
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

        const graveyards = await Graveyard.find({ is_public: true }).select('_id').lean();
        const publicGraveyardIds = graveyards.map((graveyard) => graveyard._id);
        const query = { graveyard: { $in: publicGraveyardIds } };

        if (options.filter) {
            query.name = { $regex: escapeRegex(options.filter), $options: 'i' };
        }
        if (resurrected !== undefined) query.resurrected = resurrected === 'true';

        const sortOrder = options.sort === 'flowers'
            ? { flowers: options.direction, created_at: -1, _id: -1 }
            : options.sort === 'name'
                ? { name: options.direction, _id: options.direction }
                : { created_at: options.direction, _id: options.direction };

        const [projects, total] = await Promise.all([
            Project
                .find(query)
                .select('name epitaph description github author resurrected flowers')
                .populate('author', 'name nickname')
                .sort(sortOrder)
                .skip(options.skip)
                .limit(options.limit)
                .lean(),
            Project.countDocuments(query),
        ]);

        return res.status(200).json({
            data: projects.map(projectView),
            pagination: paginationFor({ page: options.page, limit: options.limit, total }),
        });
    } catch (error) {
        
        return next(error);
    }
}

module.exports = { createProject, updateProject, getProject, getProjects };
