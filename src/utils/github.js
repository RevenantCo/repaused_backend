const API = 'https://api.github.com';
const TIMEOUT_MS = 8000;

function headers(accept = 'application/vnd.github+json') {
    const result = {
        'User-Agent': 'repaused-backend',
        Accept: accept,
    };

    if (process.env.GITHUB_TOKEN) {
        result.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    return result;
}

function parseRepositoryUrl(params) {
    const input = typeof params === 'string'
        ? params
        : params?.repo_url ?? params?.repository_url ?? params?.url;

    if (typeof input !== 'string') return null;

    let url;
    try {
        url = new URL(input.trim());
    } catch {
        return null;
    }

    const hostname = url.hostname.toLowerCase();
    if (hostname !== 'github.com' && hostname !== 'www.github.com') return null;

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;

    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');

    if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) {
        return null;
    }

    return {
        owner,
        repo,
        url: `https://github.com/${owner}/${repo}`,
    };
}

async function githubFetch(path, accept, allowMissing = false) {
    let res;

    try {
        res = await fetch(`${API}${path}`, {
            headers: headers(accept),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch {
        const error = new Error('GitHub did not respond');
        error.status = 504;
        throw error;
    }

    if (res.status === 404) {
        if (allowMissing) return null;
        const error = new Error('GitHub repository not found');
        error.status = 404;
        throw error;
    }

    if (res.status === 409 && allowMissing) {
        return null;
    }

    if (res.status === 403 || res.status === 429) {
        const error = new Error('GitHub rate limit reached');
        error.status = 503;
        throw error;
    }

    if (!res.ok) {
        const error = new Error('GitHub request failed');
        error.status = 502;
        throw error;
    }

    return res;
}

async function fetchRepo(owner, repo) {
    const res = await githubFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
    );

    return res.json();
}

async function fetchReadme(owner, repo) {
    const res = await githubFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`,
        'application/vnd.github.raw+json',
        true
    );

    if (!res) return '';

    return res.text();
}

async function fetchLastCommitDate(owner, repo) {
    const res = await githubFetch(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=1`,
        'application/vnd.github+json',
        true
    );

    if (!res) return null;

    const commits = await res.json();

    return commits[0]?.commit?.committer?.date ?? null;
}

module.exports = {
    parseRepositoryUrl,
    fetchRepo,
    fetchReadme,
    fetchLastCommitDate,
};
