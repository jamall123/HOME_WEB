/**
 * ChatService.js
 * Handles all Firestore operations for multi-channel chat.
 */
import { ChatRepository } from '../../repositories/ChatRepository.js';

class ChatServiceClass {
    constructor() {
        this.unsubscribeFunctions = {};
    }

    /**
     * Subscribe to a specific channel's messages with pagination.
     */
    subscribeToChannel(courseId, lessonId, sessionId, channel, limit, onSnapshotCallback) {
        if (this.unsubscribeFunctions[channel]) {
            this.unsubscribeFunctions[channel]();
        }

        this.unsubscribeFunctions[channel] = ChatRepository.onMessagesSnapshot(courseId, lessonId, sessionId, channel, onSnapshotCallback, limit);
        return this.unsubscribeFunctions[channel];
    }

    unsubscribeAll() {
        Object.values(this.unsubscribeFunctions).forEach(unsub => unsub());
        this.unsubscribeFunctions = {};
    }

    async sendMessage(courseId, lessonId, sessionId, userId, userName, role, text, channel, replyToId = null) {
        try {
            await ChatRepository.sendMessage({
                courseId,
                lessonId,
                sessionId,
                userId,
                userName,
                role,
                text,
                channel: channel || 'general',
                replyToId
            });
        } catch (error) {
            console.error("[ChatService] Failed to send message", error);
            throw new Error('SyncError');
        }
    }

    /**
     * Send typing indicator for a specific channel
     */
    async setTypingStatus(courseId, channel, userId, userName, isTyping) {
        return ChatRepository.setTypingStatus(courseId, channel, userId, userName, isTyping);
    }

    subscribeToTyping(courseId, channel, onSnapshotCallback) {
        return ChatRepository.subscribeToTyping(courseId, channel, onSnapshotCallback);
    }

    async toggleReaction(msgId, reactionType, userId) {
        return ChatRepository.toggleReaction(msgId, reactionType, userId);
    }
}

export const ChatService = new ChatServiceClass();
