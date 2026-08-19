import * as functions from 'firebase-functions';
import agoraToken from 'agora-token';
const { RtcTokenBuilder, RtcRole } = agoraToken;
import { DI } from '../../../shared/di.js';
import { AuthMiddleware } from '../../../shared/middleware/auth.js';
import { Role } from '../../../shared/permissions/rbac.js';

// The App ID and Certificate from the Agora Console
const APP_ID = 'fb0027bb7df140ed9981a640622f0e74';
const APP_CERTIFICATE = 'a888daacd5494b53b94b0a0cc0e7172d';

export const generateAgoraToken = functions.https.onCall((data, context) => {
    // 1. Ensure the user is authenticated via Custom Claims
    const authContext = AuthMiddleware.requireAuth(context);

    const channelName = data.channelName;
    if (!channelName) {
        throw new functions.https.HttpsError(
            'invalid-argument',
            'channelName is required'
        );
    }

    // 2. Validate Enrollment (channelName == courseId)
    // If the user is a student, their Custom Claims MUST contain the matching courseId.
    // If they are an instructor or admin, they can bypass this specific course check for now,
    // though ideally instructors should also be scoped to their courses.
    if (authContext.role === Role.STUDENT) {
        if (authContext.courseId !== channelName) {
            DI.logger.warn(`User ${authContext.auth.uid} attempted to join channel ${channelName} but is enrolled in ${authContext.courseId}`);
            throw new functions.https.HttpsError(
                'permission-denied',
                'You are not enrolled in this course.'
            );
        }
    }

    // Role defaults to Publisher for the instructor and students participating, 
    // or Subscriber if just watching. For simplicity, we use Publisher.
    const role = RtcRole.PUBLISHER;
    
    // Uid is optional. If passed as 0, Agora generates one for the user.
    const uid = data.uid || 0; 
    
    // Token expiration time reduced to 4 hours for security
    const expirationTimeInSeconds = 3600 * 4; 
    const currentTimestamp = Math.floor(Date.now() / 1000);
    // privilegeExpiredTs parameter is no longer explicitly needed by the modern SDK method we use below, 
    // it uses the expirationTimeInSeconds directly.

    try {
        // Build Token V2
        const token = RtcTokenBuilder.buildTokenWithUid(
            APP_ID,
            APP_CERTIFICATE,
            channelName,
            uid,
            role,
            expirationTimeInSeconds,
            expirationTimeInSeconds
        );
        
        DI.logger.info(`Agora token generated successfully for channel: ${channelName} by user: ${authContext.auth.uid}`);
        
        return {
            token: token,
            appId: APP_ID,
            channel: channelName,
            uid: uid
        };
    } catch (error: any) {
        DI.logger.error(`Failed to generate Agora token: ${error.message}`);
        throw new functions.https.HttpsError(
            'internal',
            'Failed to generate Agora token.'
        );
    }
});
