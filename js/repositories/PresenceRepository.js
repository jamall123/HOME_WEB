/**
 * @file PresenceRepository.js
 * @purpose Enterprise Data Layer for User Presence and Sessions.
 */

import { Constants } from '../core/Constants.js';
export class PresenceRepositoryClass {
    constructor() {
        this.provider = null;
    }

    setProvider(provider) {
        this.provider = provider;
    }

    async updatePresence(courseId, lessonId, userId, data) {
        return this.provider.updatePresence(courseId, lessonId, userId, data);
    }

    async deletePresence(courseId, userId) {
        return this.provider.deletePresence(courseId, userId);
    }

    async updateActiveSession(courseId, userId, data) {
        return this.provider.updateActiveSession(courseId, userId, data);
    }

    onActiveSessionSnapshot(courseId, userId, callback) {
        return this.provider.onActiveSessionSnapshot(courseId, userId, callback);
    }

    async getActiveSessions(courseId) {
        return this.provider.getActiveSessions(courseId);
    }

    async getConnectedUsers(courseId) {
        return this.provider.getConnectedUsers(courseId);
    }

    onPresenceSnapshot(courseId, lessonId, callback) {
        return this.provider.onPresenceSnapshot(courseId, lessonId, callback);
    }
}

export const PresenceRepository = new PresenceRepositoryClass();
