const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const FlowerSchema = new Schema({
    user: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    project: {
        type: Schema.Types.ObjectId,
        ref: 'Project',
        required: true,
    },
}, {
    collection: 'flowers',
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
});

// Enforces "one flower per user per project" at the database level.
FlowerSchema.index({ user: 1, project: 1 }, { unique: true });

module.exports = mongoose.model('Flower', FlowerSchema);
