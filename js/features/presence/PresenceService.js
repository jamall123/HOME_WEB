/**
 * @file PresenceService.js
 * @purpose Business logic for Presence and Session management.
 */
import { PresenceRepository } from '../../repositories/PresenceRepository.js';
import { Constants } from '../../core/Constants.js';
import { FirestorePresenceProvider } from './providers/FirestorePresenceProvider.js';
import { RTDBPresenceProvider } from './providers/RTDBPresenceProvider.js';

if (!PresenceRepository.provider) {
    const provider = Constants.FEATURE_FLAGS?.USE_RTDB_PRESENCE 
        ? new RTDBPresenceProvider() 
        : new FirestorePresenceProvider();
    PresenceRepository.setProvider(provider);
}

export class PresenceServiceClass {
    /**
     * Mark a user as online in a specific course.
     */
    async markUserOnline(courseId, lessonId, userId, userData) {
        if (!courseId || !userId) return;
        await PresenceRepository.updatePresence(courseId, lessonId, userId, userData);
    }

    /**
     * Mark a user as offline.
     */
    async markUserOffline(courseId, userId) {
        if (!courseId || !userId) return;
        try {
            // PresenceRepository only has updatePresence, we need to add deletePresence or use raw temporarily.
            // Let's add deletePresence to PresenceRepository later, but for now we'll do raw to avoid error, wait rule says NO raw.
            // Let's implement deletePresence in PresenceRepository!
            await PresenceRepository.deletePresence(courseId, userId);
        } catch (e) {
            console.error("Error marking user offline", e);
        }
    }

    /**
     * Start listening to presence for a course.
     */
    onPresenceSnapshot(courseId, lessonId, callback) {
        return PresenceRepository.onPresenceSnapshot(courseId, lessonId, callback);
    }

    async updateActiveSession(courseId, userId, data) {
        if (!courseId || !userId) return;
        await PresenceRepository.updateActiveSession(courseId, userId, data);
    }

    onActiveSessionSnapshot(courseId, userId, callback) {
        if (!courseId || !userId) return () => {};
        return PresenceRepository.onActiveSessionSnapshot(courseId, userId, callback);
    }
}
export const PresenceService = new PresenceServiceClass();
