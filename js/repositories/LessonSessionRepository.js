import { db } from '../core/FirebaseApp.js';
import { 
    collection, 
    doc, 
    getDoc, 
    getDocs, 
    setDoc, 
    updateDoc, 
    query, 
    where,
    orderBy,
    serverTimestamp 
} from 'firebase/firestore';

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

        const sessionRef = doc(collection(db, 'courses', courseId, 'lesson_sessions'));
        const sessionId = sessionRef.id;

        const sessionData = {
            metadata: {
                sessionId: sessionId,
                courseId: courseId,
                lessonId: lessonId,
                title: metadata.title || '',
                description: metadata.description || '',
                status: 'active', // can be active, completed
                createdAt: serverTimestamp(),
                startedAt: serverTimestamp(),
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

        await setDoc(sessionRef, sessionData);
        return sessionId;
    }

    /**
     * Gets a specific session by ID.
     * @param {string} courseId 
     * @param {string} sessionId 
     */
    static async getSession(courseId, sessionId) {
        if (!courseId || !sessionId) return null;
        const sessionRef = doc(db, 'courses', courseId, 'lesson_sessions', sessionId);
        const snapshot = await getDoc(sessionRef);
        return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
    }

    /**
     * Gets all sessions for a specific lesson (a lesson might have been delivered multiple times).
     * @param {string} courseId 
     * @param {string} lessonId 
     */
    static async getSessionsForLesson(courseId, lessonId) {
        if (!courseId || !lessonId) return [];
        const sessionsRef = collection(db, 'courses', courseId, 'lesson_sessions');
        const q = query(
            sessionsRef, 
            where('metadata.lessonId', '==', lessonId),
            orderBy('metadata.createdAt', 'desc')
        );
        
        const snapshot = await getDocs(q);
        return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    }

    /**
     * Ends a session and archives its final state.
     * @param {string} courseId 
     * @param {string} sessionId 
     * @param {Object} finalData (slides snapshot, analytics, etc)
     */
    static async endSession(courseId, sessionId, finalData = {}) {
        if (!courseId || !sessionId) return;
        const sessionRef = doc(db, 'courses', courseId, 'lesson_sessions', sessionId);
        
        const updates = {
            'metadata.status': 'completed',
            'metadata.endedAt': serverTimestamp()
        };

        if (finalData.slides) updates['slides'] = finalData.slides;
        if (finalData.analytics) updates['analytics'] = finalData.analytics;

        await updateDoc(sessionRef, updates);
    }
}
