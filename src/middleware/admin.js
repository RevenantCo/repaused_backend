const User = require('../model/user');

// Allows only a logged-in, non-deleted admin account through.
// Must run after requireAuth so req.auth is already set.
async function requireAdmin(req, res, next) {
    try {
        const user = await User.findOne({ nickname: req.auth.nickname });

        if (!user || user.deleted_at || !user.admin) {
            return res.status(403).json({
                error: { message: 'Admin access required', status: 403 },
            });
        }

        req.user = user;
        return next();
    } catch (error) {
        return next(error);
    }
}

module.exports = { requireAdmin };
