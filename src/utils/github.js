const API = 'https://api.github.com';
const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const repoCache = new Map();

function headers(accept = 'application/vnd.github+json') {
    const result = {
        'User-Agent': 'repaused-backend',
        Accept: accept,
    };

    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (token) {
        result.Authorization = `Bearer ${token}`;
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
        const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
        const error = new Error(
            token
                ? 'GitHub rate limit reached'
                : 'GitHub rate limit reached. Add a GITHUB_TOKEN on the server to raise the limit.'
        );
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
    const date = commits[0]?.commit?.committer?.date ?? null;

    // GitHub returns total pages in Link header when per_page=1
    let commitsCount = Array.isArray(commits) ? commits.length : 0;
    const link = res.headers.get('link');
    if (link) {
        const match = link.match(/[?&]page=(\d+)>; rel="last"/);
        if (match) commitsCount = Number(match[1]);
    }

    return { date, commits: commitsCount };
}

async function fetchRepository(owner, repo) {
    const key = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
    const cached = repoCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
    }

    const [repoData, readme, lastCommit] = await Promise.all([
        fetchRepo(owner, repo),
        fetchReadme(owner, repo),
        fetchLastCommitDate(owner, repo),
    ]);

    const lastCommitDate = lastCommit?.date ?? lastCommit ?? null;
    const commits = typeof lastCommit === 'object' && lastCommit !== null ? (lastCommit.commits ?? 0) : 0;

    const value = {
        repository_url: `https://github.com/${owner}/${repo}`,
        repo_name: repoData.name || repo,
        readme: readme || '',
        description: repoData.description || '',
        stars: repoData.stargazers_count ?? 0,
        commits,
        main_language: repoData.language || '',
        last_commit_date: lastCommitDate ? new Date(lastCommitDate) : null,
        creation_date: repoData.created_at ? new Date(repoData.created_at) : null,
    };

    repoCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
}

module.exports = {
    parseRepositoryUrl,
    parseGithubUrl: parseRepositoryUrl,
    fetchRepo,
    fetchReadme,
    fetchLastCommitDate,
    fetchRepository,
};
