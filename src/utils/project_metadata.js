// Helpers that turn a Project document (with its author populated) into the
// tombstone/project view that the API responses use. The view includes the
// metadata the tombstone cards render: period (derived from the GitHub
// creation/last-commit dates), resurrected, author (derived from the author
// user), flowers, and the GitHub details.

// Returns the year of a date-ish value, or null when it is missing/invalid.
function yearOf(value) {
    if (value === null || value === undefined || value === '') return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.getUTCFullYear();
}

// Builds the period label from the GitHub creation and last-commit dates,
// e.g. "2021 — 2023". Falls back to the creation year when the last commit
// date is missing.
function periodForGithub(github) {
    if (!github) return '';
    const createdYear = yearOf(github.creation_date);
    if (createdYear === null) return '';
    const lastCommitYear = yearOf(github.last_commit_date);
    return `${createdYear} — ${lastCommitYear ?? createdYear}`;
}

// Two-letter initials for a user's name, mirroring the owner initials logic.
function initialsFor(name) {
    const source = (name || '').trim();
    if (!source) return 'NA';

    const parts = source.split(/\s+/).filter(Boolean);

    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }

    return source.slice(0, 2).toUpperCase();
}

// Builds the author summary { initials, handle } from a populated User.
function authorFor(user) {
    if (!user) return undefined;
    return {
        initials: initialsFor(user.name),
        handle: user.nickname,
    };
}

// Maps a Project document (author populated) to the API project view.
// The returned object has: id, name, epitaph, description, period,
// resurrected, author, flowers, flower_count, resurrection_enabled, github.
function projectView(project, { flowerCount } = {}) {
    if (!project) return null;

    const flowers = flowerCount ?? project.flowers ?? 0;
    return {
        id: project._id,
        name: project.name,
        epitaph: project.epitaph,
        description: project.description,
        period: periodForGithub(project.github),
        resurrected: Boolean(project.resurrected),
        author: authorFor(project.author),
        flowers,
        flower_count: flowers,
        resurrection_enabled: !!project.resurrection_enabled,
        github: project.github || {},
    };
}

module.exports = { periodForGithub, initialsFor, authorFor, projectView };
