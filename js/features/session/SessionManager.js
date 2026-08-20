import { SessionLifecycle, SessionStatus } from './SessionLifecycle.js';
import { LessonSessionRepository } from '../../repositories/LessonSessionRepository.js';
import { RoomRepository } from '../../repositories/RoomRepository.js';
import { eventBus, Events } from '../../core/EventBus.js';

/**
 * @file SessionManager.js
 * @purpose Orchestrator for Lecture Sessions, abstracting persistence, lifecycle, and capabilities.
 */
export class SessionManager {
    static engine = null;
    
    static init(engine) {
        this.engine = engine;
    }

    /**
     * Creates a new session.
     */
    static async createSession(courseId, lessonId, metadata) {
        const sessionId = await LessonSessionRepository.createSession(courseId, lessonId, metadata);
        await SessionLifecycle.logEvent(courseId, sessionId, 'CREATED', 'Session created by instructor');
        return sessionId;
    }

    /**
     * Starts the session (called after createSession).
     */
    static async startSession(courseId, sessionId) {
        await SessionLifecycle.transitionState(courseId, sessionId, SessionStatus.IN_PROGRESS);
        await LessonSessionRepository.updateSession(courseId, sessionId, { startedAt: Date.now() });
        await SessionLifecycle.logEvent(courseId, sessionId, 'STARTED', 'Session started');
    }

    /**
     * Ends the session.
     */
    static async endSession(courseId, sessionId, finalData = {}, requiresProcessing = false) {
        const targetStatus = requiresProcessing ? SessionStatus.PROCESSING_RECORDING : SessionStatus.COMPLETED;
        await SessionLifecycle.transitionState(courseId, sessionId, targetStatus);
        await LessonSessionRepository.endSession(courseId, sessionId, finalData);
        await SessionLifecycle.logEvent(courseId, sessionId, 'ENDED', `Session ended (status: ${targetStatus})`);
        
        // Disable live states from active_sessions immediately (Transient Data reset)
        await RoomRepository.setSessionState(courseId, { 
            lessonId: null,
            instructorStatus: 'offline'
        });
    }

    /**
     * Archives the session explicitly.
     */
    static async archiveSession(courseId, sessionId) {
        await SessionLifecycle.transitionState(courseId, sessionId, SessionStatus.ARCHIVED);
        await SessionLifecycle.logEvent(courseId, sessionId, 'ARCHIVED', 'Session archived');
    }

    /**
     * Loads a specific session from Firestore and updates the RoomState.
     */
    static async loadSession(courseId, sessionId) {
        const sessionData = await LessonSessionRepository.getSession(courseId, sessionId);
        if (!sessionData) throw new Error("Session not found");
        
        // Push to engine state via PLAY_LECTURE so the UI can react
        eventBus.emit(Events.PLAY_LECTURE, {
            id: sessionData.metadata.lessonId, // Legacy mapping for RoomEvents
            sessionId: sessionId,
            title: sessionData.metadata.title,
            description: sessionData.metadata.description,
            status: sessionData.metadata.status
        });
        
        return sessionData;
    }

    /**
     * Finds and loads the most relevant session for a given lessonId.
     * If requestedSessionId is provided, it explicitly loads that session.
     * If no session exists, it triggers a UI state for instructors to start a new one,
     * or a "Not started" message for students.
     */
    static async switchLessonSession(courseId, lesson) {
        // Find session using lesson.id (since sessionId === lessonId)
        const sessionData = await LessonSessionRepository.getSession(courseId, lesson.id);
        
        if (sessionData) {
            await this.loadSession(courseId, lesson.id);
        } else {
            // No session exists yet.
            // Emit PLAY_LECTURE with PENDING status so UI can show "Start Lesson" or "Not Started"
            eventBus.emit(Events.PLAY_LECTURE, {
                id: lesson.id,
                sessionId: lesson.id,
                title: lesson.title,
                description: lesson.description || '',
                status: SessionStatus.PENDING
            });
        }
    }

    // --- Capabilities Flags ---

    static canWrite(status) {
        return status === SessionStatus.IN_PROGRESS;
    }

    static canBroadcast(status) {
        return status === SessionStatus.IN_PROGRESS;
    }

    static canUpload(status) {
        return status === SessionStatus.IN_PROGRESS;
    }

    static hasRecording(status) {
        return status === SessionStatus.COMPLETED || status === SessionStatus.ARCHIVED || status === SessionStatus.PROCESSING_RECORDING;
    }

    static hasResources(status) {
        return status !== SessionStatus.PENDING;
    }

    static hasChat(status) {
        return status !== SessionStatus.PENDING;
    }
}
