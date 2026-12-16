require('dotenv').config();
const express = require('express');
const connectDatabase = require('./config/database');
const createError = require('http-errors');
const cors = require('cors');
const morgan = require('morgan');
const port = process.env.PORT || 3000;
const app = express();

const authRoutes = require('./routes/auth');
const graveyardRoutes = require('./routes/graveyard');
const projectRoutes = require('./routes/project');
const dashboardRoute = require('./routes/dashboard');
const homeRoutes = require('./routes/home');
const statsRoutes = require('./routes/stats');
const adminRoutes = require('./routes/admin');
const prayerRoutes = require('./routes/prayer');
const githubRoutes = require('./routes/github');
const notificationRoutes = require('./routes/notification');


app.use(cors());
app.use(morgan('dev'));

app.use(express.json());



app.get('/', (req, res) => {
    res.send('Hello World');
});
app.use('/api/auth', authRoutes);
app.use('/api/graveyards', graveyardRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/dashboard', dashboardRoute);
app.use('/api/home', homeRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/prayers', prayerRoutes);
app.use('/api/github', githubRoutes);
app.use('/api/notifications', notificationRoutes);


app.use((req, res, next) => {
    next(createError(404, "Route not found"));
});


app.use((err, req, res, next) => {
    // console.error(err.stack);
    if (err.name === 'UnauthorizedError') {
        return res.status(401).json({ error: { message: 'Unauthorized', status: 401 } });
    }
    res.status(err.status || 500);
    res.json({
        error: {
            message: err.message,
            status: err.status || 500
        }
    });
});

connectDatabase();

app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}/ 🚀`);
});