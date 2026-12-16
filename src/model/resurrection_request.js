const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const ResurrectionRequestSchema = new Schema({
    project: {
        type: Schema.Types.ObjectId,
        ref: 'Project',
        required: true,
    },
    requester: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    owner: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    message: {
        type: String,
        trim: true,
        default: '',
        maxlength: 500,
    },
    status: {
        type: String,
        enum: ['pending', 'accepted', 'rejected', 'declined'],
        default: 'pending',
    },
    decided_at: {
        type: Date,
        default: null,
    },
}, {
    collection: 'resurrection_requests',
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
});

// Blocks a second pending request from the same user for the same project.
ResurrectionRequestSchema.index(
    { project: 1, requester: 1 },
    { unique: true, partialFilterExpression: { status: 'pending' } }
);

ResurrectionRequestSchema.set('toJSON', {
    virtuals: true,
    versionKey: false,
    transform: (document, returnedObject) => {
        delete returnedObject._id;
        delete returnedObject.__v;
        return returnedObject;
    }
});

module.exports = mongoose.model('ResurrectionRequest', ResurrectionRequestSchema);
