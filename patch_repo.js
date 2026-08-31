const fs = require('fs');
const path = 'js/repositories/LessonSessionRepository.js';
let content = fs.readFileSync(path, 'utf8');

const target = `    static async createSession(courseId, lessonId, metadata) {
        if (!courseId || !lessonId) throw new Error("courseId and lessonId are required");

        const sessionRef = db.collection('courses').doc(courseId).collection('lesson_sessions').doc(lessonId);
        const sessionId = lessonId;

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

        await sessionRef.set(sessionData, { merge: true });
        return sessionId;
    }`;

const replacement = `    static async createSession(courseId, lessonId, metadata) {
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
    }`;

if (content.includes(target)) {
    content = content.replace(target, replacement);
    fs.writeFileSync(path, content);
    console.log("Patched successfully");
} else {
    console.log("Target not found!");
}
