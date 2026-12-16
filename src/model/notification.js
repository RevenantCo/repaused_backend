const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const NotificationSchema = new Schema({
    recipient: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    },
    type: {
        type: String,
        enum: ['prayer_received', 'prayer_accepted', 'prayer_rejected', 'resurrection_declined'],
        required: true,
    },
    project: {
        type: Schema.Types.ObjectId,
        ref: 'Project',
        required: true,
    },
    request: {
        type: Schema.Types.ObjectId,
        ref: 'ResurrectionRequest',
        required: true,
    },
    actor_nickname: {
        type: String,
        required: true,
        trim: true,
    },
    message: {
        type: String,
        trim: true,
        default: '',
    },
    read: {
        type: Boolean,
        default: false,
    },
}, {
    collection: 'notifications',
    timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
});

module.exports = mongoose.model('Notification', NotificationSchema);
