const { parseGithubUrl, fetchRepository } = require('../utils/github');

// Imports a public repository's README and metadata from a GitHub URL.
// Only logged-in users can call this, and only github.com URLs are accepted.
async function importRepository(req, res, next) {
    try {
        const parsed = parseGithubUrl(req.query.url);
        if (!parsed) {
            return res.status(400).json({
                error: {
                    message: 'Enter a valid GitHub repository URL, for example https://github.com/owner/repo',
                    status: 400,
                },
            });
        }

        const github = await fetchRepository(parsed.owner, parsed.repo);

        return res.status(200).json({
            message: 'Repository imported successfully',
            data: { github },
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({
                error: { message: error.message, status: error.status },
            });
        }
        return next(error);
    }
}

module.exports = { importRepository };
