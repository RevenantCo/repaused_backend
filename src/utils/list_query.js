const MAX_LIST_LIMIT = 100;

function parseListQuery(query, { defaultLimit = 12, allowedSorts, defaultSort = 'created_at', extraParams = [] }) {
    const allowedParams = new Set(['filter', 'page', 'limit', 'sort', 'order', ...extraParams]);
    const { filter = '', page = '1', limit = String(defaultLimit), sort = defaultSort, order = 'desc' } = query;
    const pageNumber = typeof page === 'string' && /^\d+$/.test(page) ? Number(page) : NaN;
    const limitNumber = typeof limit === 'string' && /^\d+$/.test(limit) ? Number(limit) : NaN;
    const safeLimit = Math.min(limitNumber, MAX_LIST_LIMIT);
    const skip = (pageNumber - 1) * safeLimit;

    if (
        Object.keys(query).some((key) => !allowedParams.has(key)) ||
        typeof filter !== 'string' ||
        !Number.isSafeInteger(pageNumber) || pageNumber < 1 ||
        !Number.isSafeInteger(limitNumber) || limitNumber < 1 ||
        !Number.isSafeInteger(skip) ||
        typeof sort !== 'string' || !allowedSorts.has(sort) ||
        typeof order !== 'string' || !['asc', 'desc'].includes(order)
    ) {
        return null;
    }

    return {
        filter: filter.trim(),
        page: pageNumber,
        limit: safeLimit,
        skip,
        sort,
        order,
        direction: order === 'asc' ? 1 : -1,
    };
}

function paginationFor({ page, limit, total }) {
    return {
        page,
        limit,
        total,
        hasMore: page * limit < total,
    };
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { MAX_LIST_LIMIT, escapeRegex, paginationFor, parseListQuery };