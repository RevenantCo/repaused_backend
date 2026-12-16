require('dotenv').config();

const mongoose = require('mongoose');
const connectDB = require('../src/config/database');
const User = require('../src/model/user');
const Graveyard = require('../src/model/graveyard');
const Project = require('../src/model/project');

// Seeded accounts are identified by this email domain, so --reset can remove
// only the data created by this script.
const SEED_EMAIL_DOMAIN = 'seed.repaused.test';
const DEFAULT_PASSWORD = 'secret123';
const DEFAULT_COUNTS = { users: 50, graveyards: 30, projects: 300 };
const BATCH_SIZE = 25;
const DAY = 24 * 60 * 60 * 1000;
const RUN_TAG = Date.now().toString(36);

const FIRST_NAMES = [
    'Ada', 'Grace', 'Alan', 'Linus', 'Margaret', 'Ken', 'Barbara', 'Dennis',
    'Radia', 'Guido', 'Yukihiro', 'James', 'Anita', 'Tim', 'Vint', 'Katherine',
    'Hedy', 'Bjarne', 'Rasmus', 'Sophie', 'Niels', 'Joan', 'Donald', 'Frances',
    'John', 'Adele', 'Claude', 'Lynn',
];

const LAST_NAMES = [
    'Lovelace', 'Hopper', 'Turing', 'Torvalds', 'Hamilton', 'Thompson', 'Liskov',
    'Ritchie', 'Perlman', 'van Rossum', 'Matsumoto', 'Gosling', 'Borg',
    'Berners-Lee', 'Cerf', 'Johnson', 'Lamarr', 'Stroustrup', 'Lerdorf', 'Wilson',
    'Bohr', 'Clarke', 'Knuth', 'Allen', 'McCarthy', 'Goldberg', 'Shannon', 'Conway',
];

const NICKNAME_WORDS = [
    'ghost', 'wraith', 'specter', 'banshee', 'ghoul', 'phantom', 'revenant',
    'shade', 'spirit', 'poltergeist', 'lich', 'gravekeeper',
];

const GRAVEYARD_ADJECTIVES = [
    'Forgotten', 'Hackathon', 'Midnight', 'Weekend', 'Abandoned', 'Moonlit',
    'Restless', 'Rusty', 'Cursed', 'Sleepy', 'Secret', 'Half-Built',
];

const GRAVEYARD_NOUNS = [
    'Experiments', 'Hauntings', 'Refactors', 'Prototypes', 'Side Quests',
    'Pipelines', 'Scripts', 'Ideas', 'Builds', 'Dreams', 'Repositories', 'Rewrites',
];

const GRAVEYARD_DESCRIPTIONS = [
    'Everything I built in 48 hours and never opened again. Sleep-deprived, over-scoped, beloved.',
    'Tiny ideas, questionable APIs, and one weather app that only worked in my neighbourhood.',
    'A brave attempt to rewrite the whole stack before the deadline. The old version still runs.',
    'Unfinished game worlds, handmade sprites, and one very ambitious inventory system.',
    'Prototypes that solved a problem nobody had, kept here for future archaeologists.',
    'Tools written at 2am, used once, and never documented. May they rest in peace.',
    'The graveyard of side projects started with the best intentions and abandoned on a Tuesday.',
    'Every branch merged too soon and every dependency pinned too late.',
    'Demos that looked great in the README and never survived production.',
    'Ideas that were going to be the next big thing, until the next big thing arrived.',
];

const PROJECT_PREFIXES = [
    'Weather', 'Tamagotchi', 'Midnight', 'Pixel', 'Tiny', 'Cloud', 'Coffee',
    'Haunted', 'Lazy', 'Quantum', 'Retro', 'Lonely', 'Static', 'Neon', 'Rusty',
];

const PROJECT_SUFFIXES = [
    'Oracle', 'Ledger', 'Garden', 'Engine', 'Bot', 'Dashboard', 'Compiler',
    'Tracker', 'Player', 'Notes', 'Search', 'Chat', 'Map', 'Timer', 'CLI',
];

const PROJECT_EPITAPHS = [
    'Accurate for exactly one neighbourhood.',
    'It was going to be the next Notion. For pets.',
    'Killed by a better library.',
    'Worked on my machine, which has since been recycled.',
    'A 500-line solution to a 5-line problem.',
    'Archived before it ever reached version 1.0.',
    'The README was more complete than the software.',
    'Died waiting for review.',
    'Replaced by a spreadsheet.',
    'Last commit message: "fix stuff".',
    'Promised offline support. Delivered one cache bug.',
    'The tests passed until they were deleted.',
    'Shipped with three TODO comments and a dream.',
    'Lost a fight with a timezone.',
    'The demo was a GIF and nothing else.',
];

const PROJECT_DESCRIPTIONS = [
    'A command-line tool from a weekend that got out of hand.',
    'A dashboard nobody asked for, built to avoid a spreadsheet.',
    'An experimental API with excellent error messages and no users.',
    'A browser game that never made it past the tutorial level.',
    'A tiny service that did one thing very slowly.',
    'A rewrite of a rewrite, now three rewrites deep.',
    'A local-first app with a very optimistic sync strategy.',
    'A bot that answered questions nobody had typed yet.',
    'A generator for assets that were easier to make by hand.',
    'A prototype that proved the idea was technically possible and practically pointless.',
    'An internal tool kept alive by muscle memory.',
    'A stack I wanted to learn more than a product I wanted to use.',
];

const LANGUAGES = [
    'JavaScript', 'TypeScript', 'Python', 'Rust', 'Go', 'C++', 'Lua', 'Ruby',
    'Elixir', 'Haskell', 'Java', 'Kotlin',
];

function pick(items) {
    return items[Math.floor(Math.random() * items.length)];
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

function slugify(value) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'project';
}

function daysAgo(days) {
    return new Date(Date.now() - days * DAY);
}

function printHelp() {
    console.log(`
Seed Repaused with demo users, graveyards, and projects.

Usage:
  npm run seed -- [options]

Options:
  --users <n>       Number of users (default ${DEFAULT_COUNTS.users})
  --graveyards <n>  Number of graveyards (default ${DEFAULT_COUNTS.graveyards})
  --projects <n>    Number of projects (default ${DEFAULT_COUNTS.projects})
  --password <pw>   Password for every account (default ${DEFAULT_PASSWORD})
  --admins <n>      Make the first n users admins (default 0)
  --reset           Delete previously seeded data first
  -h, --help        Show this help

Seeded accounts use emails ending in @${SEED_EMAIL_DOMAIN}.
--reset only removes data created by this script, never real accounts.
`.trim());
}

function parseCount(value, flag) {
    const number = Number(value);

    if (value === undefined || !Number.isInteger(number) || number < 0) {
        throw new Error(`${flag} must be a whole number of 0 or more`);
    }

    return number;
}

function validatePassword(password) {
    if (password.length < 8 || password.length > 72) {
        throw new Error('--password must be between 8 and 72 characters');
    }
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        throw new Error('--password must contain a letter and a digit');
    }
}

function parseArgs(argv) {
    const options = {
        ...DEFAULT_COUNTS,
        admins: 0,
        password: process.env.SEED_PASSWORD || DEFAULT_PASSWORD,
        reset: false,
        help: false,
    };

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];

        switch (arg) {
            case '--users':
                options.users = parseCount(argv[index += 1], '--users');
                break;
            case '--graveyards':
                options.graveyards = parseCount(argv[index += 1], '--graveyards');
                break;
            case '--projects':
                options.projects = parseCount(argv[index += 1], '--projects');
                break;
            case '--admins':
                options.admins = parseCount(argv[index += 1], '--admins');
                break;
            case '--password':
                options.password = argv[index += 1];
                break;
            case '--reset':
                options.reset = true;
                break;
            case '-h':
            case '--help':
                options.help = true;
                break;
            default:
                throw new Error(`Unknown option: ${arg}`);
        }
    }

    if (typeof options.password !== 'string') {
        throw new Error('--password requires a value');
    }
    validatePassword(options.password);

    if (options.admins > options.users) {
        throw new Error('--admins cannot be larger than --users');
    }
    if (options.graveyards > 0 && options.users === 0) {
        throw new Error('Graveyards need an owner, so --users must be greater than 0');
    }
    if (options.projects > 0 && options.graveyards === 0) {
        throw new Error('Projects need a graveyard, so --graveyards must be greater than 0');
    }

    return options;
}

function createIdentities(count) {
    return Array.from({ length: count }, (_, index) => {
        const name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
        const word = pick(NICKNAME_WORDS);

        return {
            name,
            nickname: `${word}_${RUN_TAG}_${index}`.slice(0, 30),
            github_username: `${word}-${RUN_TAG}-${index}`.slice(0, 39),
            email: `${word}.${RUN_TAG}.${index}@${SEED_EMAIL_DOMAIN}`,
        };
    });
}

function graveyardTitle(index) {
    const base = `${GRAVEYARD_ADJECTIVES[index % GRAVEYARD_ADJECTIVES.length]} ${GRAVEYARD_NOUNS[Math.floor(index / GRAVEYARD_ADJECTIVES.length) % GRAVEYARD_NOUNS.length]}`;
    const combinations = GRAVEYARD_ADJECTIVES.length * GRAVEYARD_NOUNS.length;

    return index < combinations ? base : `${base} #${index + 1}`;
}

function createProject(graveyardId, author, index) {
    const githubUsername = author.github_username;
    const name = `${pick(PROJECT_PREFIXES)} ${pick(PROJECT_SUFFIXES)}`;
    const description = pick(PROJECT_DESCRIPTIONS);
    const creationDate = daysAgo(randomInt(90, 1500));
    const lastCommitDate = new Date(
        Math.min(
            Date.now(),
            creationDate.getTime() + randomInt(1, 400) * DAY,
        ),
    );
    const repoName = `${slugify(name)}-${index + 1}`;

    return {
        graveyard: graveyardId,
        author: author._id,
        name,
        epitaph: pick(PROJECT_EPITAPHS),
        description,
        resurrected: false,
        resurrection_enabled: true,
        flowers: randomInt(0, 250),
        github: {
            repository_url: `https://github.com/${githubUsername}/${repoName}`,
            repo_name: repoName,
            readme: `# ${name}\n\n${description}`,
            description,
            stars: randomInt(0, 2400),
            commits: randomInt(1, 400),
            main_language: pick(LANGUAGES),
            last_commit_date: lastCommitDate,
            creation_date: creationDate,
        },
    };
}

function distribute(total, buckets) {
    if (buckets === 0) return [];

    const counts = Array.from({ length: buckets }, () => Math.floor(total / buckets));

    for (let index = 0; index < total % buckets; index += 1) {
        counts[randomInt(0, buckets - 1)] += 1;
    }

    return counts;
}

async function createUsers(count, password, adminCount) {
    const identities = createIdentities(count);
    const users = [];

    for (let start = 0; start < identities.length; start += BATCH_SIZE) {
        const batch = identities
            .slice(start, start + BATCH_SIZE)
            .map((identity, offset) => {
                const user = new User({
                    ...identity,
                    admin: start + offset < adminCount,
                });

                user.password = password;
                return user.save();
            });

        users.push(...(await Promise.all(batch)));
        process.stdout.write(`  users: ${users.length}/${count}\r`);
    }

    if (count > 0) process.stdout.write('\n');

    return users;
}

async function createGraveyards(count, users) {
    if (count === 0) return [];
    if (users.length === 0) {
        throw new Error('Cannot create graveyards without users');
    }

    const graveyards = Array.from({ length: count }, (_, index) => ({
        title: graveyardTitle(index),
        description: pick(GRAVEYARD_DESCRIPTIONS),
        owner: pick(users)._id,
        is_public: true,
    }));

    return Graveyard.insertMany(graveyards);
}

async function createProjects(count, graveyards, users) {
    if (count === 0) return [];
    if (graveyards.length === 0) {
        throw new Error('Cannot create projects without graveyards');
    }

    const usersById = new Map(users.map((user) => [user._id.toString(), user]));
    const counts = distribute(count, graveyards.length);
    const projects = [];
    let projectIndex = 0;

    graveyards.forEach((graveyard, graveyardIndex) => {
        const author = usersById.get(graveyard.owner.toString());
        if (!author) {
            throw new Error(`Graveyard ${graveyard._id} has no matching owner user`);
        }

        for (let created = 0; created < counts[graveyardIndex]; created += 1) {
            projects.push(createProject(graveyard._id, author, projectIndex));
            projectIndex += 1;
        }
    });

    return Project.insertMany(projects);
}

function seedEmailPattern() {
    const domain = SEED_EMAIL_DOMAIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    return new RegExp(`@${domain}$`);
}

async function resetSeedData() {
    const seedUsers = await User
        .find({ email: seedEmailPattern() })
        .select('_id')
        .setOptions({ includeDeleted: true });
    const userIds = seedUsers.map((user) => user._id);

    if (userIds.length === 0) {
        console.log('No previously seeded data found.');
        return;
    }

    const graveyards = await Graveyard
        .find({ owner: { $in: userIds } })
        .select('_id');
    const graveyardIds = graveyards.map((graveyard) => graveyard._id);

    const projects = await Project.deleteMany({ graveyard: { $in: graveyardIds } });
    const removedGraveyards = await Graveyard.deleteMany({ _id: { $in: graveyardIds } });
    const removedUsers = await User.deleteMany({ _id: { $in: userIds } });

    console.log(
        `Removed ${removedUsers.deletedCount} seeded users, ` +
        `${removedGraveyards.deletedCount} graveyards, ${projects.deletedCount} projects.`,
    );
}

async function main() {
    let options;

    try {
        options = parseArgs(process.argv.slice(2));
    } catch (error) {
        console.error(`Error: ${error.message}\n`);
        printHelp();
        process.exitCode = 1;
        return;
    }

    if (options.help) {
        printHelp();
        return;
    }

    console.log(
        `Seeding ${options.users} users, ${options.graveyards} graveyards, ` +
        `${options.projects} projects...`,
    );

    await connectDB();

    try {
        if (options.reset) {
            await resetSeedData();
        }

        const users = await createUsers(options.users, options.password, options.admins);
        const graveyards = await createGraveyards(options.graveyards, users);
        const projects = await createProjects(options.projects, graveyards, users);

        console.log(
            `Created ${users.length} users, ${graveyards.length} graveyards, ` +
            `${projects.length} projects.`,
        );

        if (users.length > 0) {
            console.log(`Every account password: ${options.password}`);
            console.log(`Try logging in as "${users[0].nickname}" with that password.`);
        }
        if (options.admins > 0) {
            console.log(
                `Admins: ${users.slice(0, options.admins).map((user) => user.nickname).join(', ')}`,
            );
        }
        if (users.length + graveyards.length + projects.length > 0) {
            console.log('Run `npm run seed -- --reset` to remove seeded data later.');
        }
    } finally {
        await mongoose.disconnect();
    }
}

main().catch(async (error) => {
    console.error('Seed failed:', error);
    await mongoose.disconnect().catch(() => {});
    process.exitCode = 1;
});
