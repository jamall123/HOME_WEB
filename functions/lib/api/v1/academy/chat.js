import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { DI } from '../../../shared/di.js';
import { AuthMiddleware } from '../../../shared/middleware/auth.js';
import { SecurityMiddleware } from '../../../shared/middleware/security.js';
export const createCourseChat = functions.https.onCall(async (data, context) => {
    SecurityMiddleware.requireAppCheck(context);
    const authContext = AuthMiddleware.requireAuth(context);
    const payload = data.payload || data;
    const { courseId, lessonId, text, channel, userName, role } = payload;
    if (!lessonId || !text || !courseId) {
        throw new functions.https.HttpsError('invalid-argument', 'Missing required fields: courseId, lessonId, text.');
    }
    try {
        await DI.db.collection('course_chats').add({
            courseId,
            lessonId,
            userId: authContext.auth.uid,
            userName: userName || authContext.auth.token.name || 'مستخدم',
            role: role || authContext.auth.token.role || 'student',
            text,
            channel: channel || 'public',
            timestamp: admin.firestore.FieldValue.serverTimestamp()
        });
        return { success: true };
    }
    catch (error) {
        DI.logger.error('[createCourseChat] Failed to save message', { error });
        throw new functions.https.HttpsError('internal', 'Failed to create chat.');
    }
});
//# sourceMappingURL=chat.js.map