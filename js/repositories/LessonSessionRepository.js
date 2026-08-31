import { db } from '../core/FirebaseAdapter.js';
import { FirebaseAdapter } from '../core/FirebaseAdapter.js';

// Fallback if we need serverTimestamp
const serverTimestamp = () => firebase.firestore.FieldValue.serverTimestamp();

/**
 * Repository for managing Lecture Sessions.
 * Path: courses/{courseId}/lesson_sessions/{sessionId}
 */
export class LessonSessionRepository {
    
    /**
     * Creates a new session for a given lesson.
     * @param {string} courseId 
     * @param {string} lessonId 
     * @param {Object} metadata (title, description, instructorId, etc.)
     * @returns {string} The created sessionId
     */
    static async createSession(courseId, lessonId, metadata) {
        if (!courseId || !lessonId) throw new Error("courseId and lessonId are required");

        const sessionRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(lessonId);
        const sessionId = lessonId;

        const docSnap = await sessionRef.get();
        if (docSnap.exists) {
            return sessionId; // Session already exists, do not overwrite
        }

        const sessionData = {
            metadata: {
                sessionId: sessionId,
                courseId: courseId,
                lessonId: lessonId,
                title: metadata.title || '',
                description: metadata.description || '',
                status: metadata.status || 'pending', // pending, in_progress, processing, completed, archived
                createdAt: serverTimestamp(),
                startedAt: null,
                endedAt: null,
                instructorId: metadata.instructorId || ''
            },
            slides: {
                currentSlide: 1,
                totalSlides: 1,
                snapshot: []
            },
            recordings: {
                audioUrl: '',
                videoUrl: '',
                duration: '',
                processed: false
            },
            analytics: {
                attendanceCount: 0,
                messageCount: 0,
                resourceCount: 0,
                handRaiseCount: 0,
                questionsCount: 0
            }
        };

        await sessionRef.set(sessionData);
        return sessionId;
    }

    /**
     * Gets a specific session by ID.
     * @param {string} courseId 
     * @param {string} sessionId 
     */
    static async getSession(courseId, sessionId) {
        if (!courseId || !sessionId) return null;
        const sessionRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(sessionId);
        const snapshot = await sessionRef.get();
        return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
    }



    /**
     * Ends a session and archives its final state.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {Object} finalData (slides snapshot, analytics, etc)
     */
    static async endSession(courseId, sessionId, finalData = {}) {
        if (!courseId || !sessionId) return;
        const sessionRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(sessionId);
        
        const updates = {
            'metadata.status': 'completed',
            'metadata.endedAt': serverTimestamp(),
            'recordings.processed': false // Usually set to true later by a cloud function or when URL is provided
        };

        if (finalData.slidesSnapshot) {
            updates['slides.currentSlide'] = finalData.slidesSnapshot.currentSlide || 1;
            updates['slides.pdfUrl'] = finalData.slidesSnapshot.pdfUrl || null;
        }
        
        if (finalData.attendance) {
            updates['analytics.attendanceCount'] = Array.isArray(finalData.attendance) ? finalData.attendance.length : 0;
            updates['attendance'] = finalData.attendance; // The array of UIDs who attended
        }

        await sessionRef.update(updates);
    }

    /**
     * Updates an existing session document.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {Object} updates 
     */
    static async updateSession(courseId, sessionId, updates) {
        if (!courseId || !sessionId) return;
        const sessionRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(sessionId);
        
        // Wrap metadata updates if needed (e.g. status -> metadata.status)
        const finalUpdates = {};
        for (const [key, value] of Object.entries(updates)) {
            if (key === 'status' || key === 'startedAt' || key === 'endedAt') {
                finalUpdates[`metadata.${key}`] = value;
            } else {
                finalUpdates[key] = value;
            }
        }

        await sessionRef.update(finalUpdates);
    }

    /**
     * Adds an event to the session's timeline.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {Object} event 
     */
    static async addSessionEvent(courseId, sessionId, event) {
        if (!courseId || !sessionId) return;
        const eventsRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(sessionId).collection('events');
        await eventsRef.add({
            ...event,
            timestamp: serverTimestamp()
        });
    }

    /**
     * Increments a specific analytics counter for the session.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {string} field 
     * @param {number} value 
     */
    static async incrementAnalytics(courseId, sessionId, field, value = 1) {
        if (!courseId || !sessionId) return;
        const sessionRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(sessionId);
        
        const updates = {};
        updates[`analytics.${field}`] = firebase.firestore.FieldValue.increment(value);
        
        await sessionRef.update(updates);
    }
}
