import mongoose from 'mongoose';

export const MESSAGE_MAX_LENGTH = 2000;

const schema = new mongoose.Schema({
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  body: { type: String, required: true, trim: true, minlength: 1, maxlength: MESSAGE_MAX_LENGTH },
}, { timestamps: true });

// L'historique est parcouru par curseur sur _id (croissant avec le temps) dans une conversation.
schema.index({ conversationId: 1, _id: -1 });

export const Message = mongoose.model('Message', schema);
