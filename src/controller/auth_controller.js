const User = require('../model/user');
let jwt = require('jsonwebtoken');

const { registerValidation, loginValidation, updateProfileValidation } = require('../utils/validator');

// Shape returned to the owner of an account. toJSON() strips private fields
// (password hash, salt, ...) but also removes `admin`, which the header needs.
function publicUser(user) {
    return { ...user.toJSON(), admin: Boolean(user.admin) };
}

// Creates a new user account after checking the signup details.
// If someone else already has the nickname, email, or GitHub name, tells the caller.
async function register(req, res, next) {
    try {
        const result = registerValidation(req.body);

        if (!result.ok) {
            return res.status(400).json({
                error: {
                    message: 'Validation failed',
                    fields: result.fields,
                    status: 400,
                }
            });
        }
        const { name, nickname, github_username, email, password } = result.data;

        const user = new User({
            name,
            nickname,
            github_username,
            email,
        });

        user.password = password;

        await user.save();

        return res.status(201).json({
            ok: true,
            message: 'User created successfully',
            data: {
                name: user.name,
                nickname: user.nickname,
                github_username: user.github_username,
                email: user.email,
            },
        });
    } catch (error) {
        if (error && error.code === 11000) {
            const key = Object.keys(error.keyPattern || error.keyValue || {})[0];

            if (key === 'nickname') {
                return res.status(409).json({
                    error: {
                        message: 'Nickname already taken',
                        status: 409,
                        code: 'NICKNAME_TAKEN',
                    },
                });
            }
            if (key === 'github_username_lower' || key === 'github_username') {
                return res.status(409).json({
                    error: {
                        message: 'GitHub username already taken',
                        status: 409,
                        code: 'GITHUB_USERNAME_TAKEN',
                    },
                });
            }
            if (key === 'email') {
                return res.status(409).json({
                    error: {
                        message: 'Email already registered',
                        status: 409,
                        code: 'EMAIL_TAKEN',
                    },
                });
            }

            return res.status(409).json({
                error: {
                    message: 'Duplicate value',
                    status: 409,
                    code: 'DUPLICATE_KEY',
                },
            });
        }

        return next(error);
    }

}

// Checks a nickname and password and hands back a login token when they match.
// Uses the same generic error for a wrong name, wrong password, or deleted account.
async function login(req, res, next) {
    try {
        const result = loginValidation(req.body);
        if (!result.ok) {
            return res.status(400).json({
                error: {
                    message: 'Validation failed',
                    fields: result.fields,
                    status: 400,
                }
            });
        }
        const { nickname, password } = result.data;

        const user = await User.findOne({ nickname });

        const unauthorized = () => res.status(401).json({
            error: {
                message: 'Unauthorized',
                status: 401,
                code: 'UNAUTHORIZED',
            },
        });

        if (!user) {
            return unauthorized();
        }
        if (user.deleted_at) {
            return unauthorized();
        }
        if (!user.authenticate(password)) {
            return unauthorized();
        }

        const expiresIn = 86400;
        const payload = {
            id: user._id,
            nickname: user.nickname,
        }
        const token = jwt.sign(payload, process.env.JWT_SECRET, {
            algorithm: 'HS512',
            expiresIn: expiresIn,
        });

        return res.status(200).json({
            ok: true,
            message: 'Login successful',
            data: {
                token: token,
                expiresIn: expiresIn,
                user: publicUser(user),
            },
        });


    } catch (error) {
        console.log(error);
        next(error);
    }
}

// Returns the signed-in account, used to restore the session after a refresh.
async function getMe(req, res, next) {
    try {
        const user = await User.findById(req.auth.id);

        if (!user) {
            return res.status(401).json({
                error: {
                    message: 'Unauthorized',
                    status: 401,
                    code: 'UNAUTHORIZED',
                },
            });
        }

        return res.status(200).json({ data: publicUser(user) });
    } catch (error) {
        return next(error);
    }
}

// Saves changes to the logged-in user's own details, like name or email.
// Only the account in the token can be changed.
async function updateProfile(req, res, next) {
    try {
        const result = updateProfileValidation(req.body);

        if (!result.ok) {
            return res.status(400).json({
                error: {
                    message: 'Validation failed',
                    fields: result.fields,
                    status: 400,
                }
            });
        }

        const user = await User.findOne({
            nickname: req.auth.nickname
        });

        if (!user || user.deleted_at) {
            return res.status(401).json({
                error: {
                    message: 'Unauthorized',
                    status: 401,
                    code: 'UNAUTHORIZED',
                },
            });
        }

        Object.assign(user, result.data);
        await user.save();
        return res.status(200).json({ 
            message: 'Profile updated successfully',
            data: user.toJSON() 
        });

    } catch (error) {
        if (error && error.code === 11000) {
            const key = Object.keys(error.keyPattern || error.keyValue || {})[0];
            const messages = {
                email: 'Email already registered',
                github_username: 'GitHub username already taken',
                github_username_lower: 'GitHub username already taken',
            };
            return res.status(409).json({
                error: { message: messages[key] || 'Duplicate value', status: 409 },
            });
        }
        return next(error);

    }

}

// Marks the logged-in user's account as deleted without removing their data.
// A deleted account can no longer log in.
async function deleteAccount(req, res, next) {
    try {
        const user = await User.findOne({
            nickname: req.auth.nickname
        });

        if (!user) {
            return res.status(401).json({
                error: {
                    message: 'Unauthorized',
                    status: 401,
                    code: 'UNAUTHORIZED',
                },
            });
        }
        if (user.deleted_at) {
            return res.status(204).end();
        }

        user.deleted_at = new Date();
        await user.save();
        return res.status(200).json({ 
            message: 'Account deleted successfully' });
    } catch (error) {
        return next(error);

    }

}


// Tells a signup visitor whether a nickname is free or already taken.
// Only checks the database; it does not change anything.
async function checkNickname(req, res, next) {
    try {
        const nickname = typeof req.query.nickname === 'string' ? req.query.nickname.trim() : '';
        if (!nickname || nickname.length < 3 || nickname.length > 30 || !/^[a-zA-Z0-9_-]+$/.test(nickname)) {
            return res.status(400).json({
                error: {
                    message: 'Invalid nickname',
                    status: 400,
                    code: 'INVALID_NICKNAME',
                }
            });
        }
        const exists = await User.exists({ nickname }).setOptions({ includeDeleted: true });

        return res.status(200).json({ nickname: nickname, available: !exists });
    } catch (error) {
        return next(error);
    }

}

// Tells a signup visitor whether a GitHub username is free or already taken.
// Checks it without worrying about upper-case or lower-case letters.
async function checkGithubUsername(req, res, next) {
    try {
        const username = typeof req.query.github_username === 'string' ? req.query.github_username.trim() : '';
        if (!username || username.length < 3 || username.length > 39 || !/^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/.test(username)) {
            return res.status(400).json({
                error: {
                    message: 'Invalid Github username',
                    status: 400,
                    code: 'INVALID_GITHUB_USERNAME',
                }
            });
        }
        const exists = await User.exists({ github_username_lower: username.toLowerCase() }).setOptions({ includeDeleted: true });

        return res.status(200).json({ github_username: username, available: !exists });
    } catch (error) {
        return next(error);
    }
}


module.exports = { register, login, getMe, updateProfile, deleteAccount, checkNickname, checkGithubUsername };