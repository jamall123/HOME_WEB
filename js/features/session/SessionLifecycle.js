import { LessonSessionRepository } from '../../repositories/LessonSessionRepository.js';

export const SessionStatus = {
    PENDING: "pending",
    IN_PROGRESS: "in_progress",
    PROCESSING_RECORDING: "processing_recording",
    COMPLETED: "completed",
    ARCHIVED: "archived"
};

export class SessionLifecycle {
    
    /**
     * Transitions a session to a new state and logs the event.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {string} newStatus 
     */
    static async transitionState(courseId, sessionId, newStatus) {
        if (!Object.values(SessionStatus).includes(newStatus)) {
            throw new Error(`Invalid session status: ${newStatus}`);
        }
        
        await LessonSessionRepository.updateSession(courseId, sessionId, {
            status: newStatus,
            lastStatusChange: Date.now()
        });
        
        await this.logEvent(courseId, sessionId, 'STATE_CHANGE', `Session transitioned to ${newStatus}`);
    }

    /**
     * Appends an event to the session's timeline.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {string} eventType 
     * @param {string} description 
     */
    static async logEvent(courseId, sessionId, eventType, description) {
        const event = {
            type: eventType,
            description: description,
            timestamp: Date.now()
        };
        await LessonSessionRepository.addSessionEvent(courseId, sessionId, event);
    }

    /**
     * Increments a specific analytics counter for the session.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {string} field - e.g., 'messagesCount', 'resourcesCount', 'attendanceCount'
     * @param {number} value 
     */
    static async incrementAnalytics(courseId, sessionId, field, value = 1) {
        await LessonSessionRepository.incrementAnalytics(courseId, sessionId, field, value);
    }
}
