/**
 * @file RoomSync.js
 * @purpose Firestore real-time sync for RoomEngine.
 */
import { RoomRepository } from '../../repositories/RoomRepository.js';
import { ChatRepository } from '../../repositories/ChatRepository.js';
import { PresenceRepository } from '../../repositories/PresenceRepository.js';
import { NotificationManager } from '../../features/global/NotificationManager.js';
import { SessionManager } from '../../core/SessionManager.js';
import { eventBus, Events } from '../../core/EventBus.js';

export class RoomSync {
    constructor(roomState) {
        this.roomState = roomState;
        this.isInstructor = false;
        this.courseId = null;
        this.listeners = {};
        this._wasLive = false;
    }

    init(courseId, isInstructor, currentUser) {
        this.courseId = courseId;
        this.isInstructor = isInstructor;
        this.currentUser = currentUser;
        
        this.lessonId = SessionManager.currentLessonId || 'global';
        this.sessionToken = SessionManager.sessionToken;
        
        this.setupFirestoreListeners();
    }

    setupFirestoreListeners() {
        // 1. Room Session Sync (Course-level, persists across lessons)
        this.subscribeToRoomSession();

        // 2. Channel Messages Sync (Now handled dynamically via EventBus)
        this.subscribeToChannelMessages(null); // Subscribe initially to load messages

        if (this.listeners.eventPlayLecture) {
            this.listeners.eventPlayLecture();
        }
        this.listeners.eventPlayLecture = eventBus.subscribe(Events.PLAY_LECTURE, (lesson) => {
            if (lesson && lesson.id) {
                this.lessonId = lesson.id;
                this.sessionId = lesson.sessionId || null;
                this.sessionToken = SessionManager.sessionToken;
                this.subscribeToChannelMessages(this.lessonId, this.sessionId);
                this.subscribeToPresence(this.lessonId);
                this.subscribeToRealtimeSessionLifecycle(this.sessionId);
            }
        });

        // 3. Handle initial load if active lesson already set
        if (this.lessonId !== 'global') {
            this.subscribeToChannelMessages(this.lessonId, this.sessionId);
            this.subscribeToPresence(this.lessonId);
            this.subscribeToRealtimeSessionLifecycle(this.sessionId);
        } else {
            this.subscribeToPresence(this.lessonId);
        }
    }

    subscribeToRealtimeSessionLifecycle(sessionId) {
        if (this.listeners.sessionLifecycle) {
            this.listeners.sessionLifecycle();
            this.listeners.sessionLifecycle = null;
        }

        if (!sessionId) return;

        // Listen directly to the session document for instant ReadOnly toggle for ALL users (including instructors)
        import('../../repositories/LessonSessionRepository.js').then(({ LessonSessionRepository }) => {
            const db = window.FirebaseManager.getFirestore();
            this.listeners.sessionLifecycle = db.collection('courses').doc(this.courseId)
                .collection('lesson_sessions').doc(sessionId)
                .onSnapshot(doc => {
                    if (doc.exists) {
                        const data = doc.data();
                        const status = data.metadata ? data.metadata.status : (data.status || 'pending');
                        const isProcessing = status === 'processing_recording';
                        const isCompleted = status === 'completed' || isProcessing || status === 'archived';
                        
                        this.roomState.updateState({
                            room: { isReadOnly: isCompleted }
                        });
                        
                        // Force chat/resources lock if completed
                        if (isCompleted) {
                            this.roomState.updateState({
                                permissions: { chatLocked: true, resourcesLocked: true }
                            });
                        }

                        if (isProcessing) {
                            this.roomState.updateState({
                                presentation: { mode: 'processing' }
                            });
                        } else if (status === 'completed' && data.recordings && data.recordings.videoUrl) {
                            this.roomState.updateState({
                                presentation: { mode: 'video', videoUrl: data.recordings.videoUrl }
                            });
                        } else if (status === 'completed' && data.videoUrl) { // Fallback
                            this.roomState.updateState({
                                presentation: { mode: 'video', videoUrl: data.videoUrl }
                            });
                        }
                    }
                });
        });
    }

    subscribeToRoomSession() {
        if (this.listeners.room) {
            this.listeners.room();
            this.listeners.room = null;
        }

        this.listeners.room = RoomRepository.onRoomSessionSnapshot(this.courseId, data => {
            if (!SessionManager.isValidSession(this.sessionToken)) return;

            if (data) {
                // Check if current student is kicked
                if (!this.isInstructor && data.kickedUsers && this.currentUser && data.kickedUsers.includes(this.currentUser.uid)) {
                    NotificationManager.show('تم إزالتك من الغرفة بواسطة المدرب.', 'error');
                    setTimeout(() => {
                        window.location.href = '/dashboard/student.html';
                    }, 2000);
                    return;
                }

                const meta = data.metadata || {};
                const pres = this.roomState.state.presentation;

                this.roomState.updateState({
                    room: {
                        mode: data.mode || 'video',
                        isLive: meta.isLive !== undefined ? meta.isLive : (data.isLive || false),
                        lessonId: data.lessonId || null
                    },
                    presentation: {
                        videoUrl: meta.videoUrl !== undefined ? meta.videoUrl : (data.videoUrl !== undefined ? data.videoUrl : pres.videoUrl),
                        status: meta.status !== undefined ? meta.status : pres.status,
                        timestamp: meta.timestamp !== undefined ? meta.timestamp : pres.timestamp,
                        updatedAt: data.updatedAt || null,
                        currentSlideUrl: meta.currentSlideUrl !== undefined ? meta.currentSlideUrl : (data.currentSlideUrl !== undefined ? data.currentSlideUrl : pres.currentSlideUrl),
                        slides: meta.slides !== undefined ? meta.slides : pres.slides,
                        layout: meta.layout !== undefined ? meta.layout : pres.layout,
                        audioStream: meta.audioStream !== undefined ? meta.audioStream : pres.audioStream,
                        lastChannelMessage: meta.lastMessage !== undefined ? meta.lastMessage : pres.lastChannelMessage
                    },
                    permissions: {
                        chatLocked: data.permissions ? data.permissions.chatLocked : false,
                        resourcesLocked: data.permissions ? data.permissions.resourcesLocked : false,
                        micPermissions: data.micPermissions || {}
                    }
                });

                // Trigger notification if live stream just started
                if (this.roomState.state.room.isLive && !this._wasLive && !this.isInstructor) {
                    NotificationManager.showBrowserNotification('بدأ البث المباشر', { body: 'المدرب متصل الآن، انضم للمشاهدة!' });
                }
                this._wasLive = this.roomState.state.room.isLive;
            }
        });
    }

    subscribeToPresence(lessonId) {
        if (this.listeners.presence) {
            this.listeners.presence();
            this.listeners.presence = null;
        }

        this.listeners.presence = PresenceRepository.onPresenceSnapshot(this.courseId, lessonId, users => {
            if (!SessionManager.isValidSession(this.sessionToken)) return;

            // Filter to users with a recent heartbeat (last 90 seconds)
            const now = Date.now();
            let activeCount = 0;
            const uniqueAttendeesSet = new Set(this.roomState.state.room.uniqueAttendees || []);
            
            users.forEach(data => {
                if (data.userId) {
                    uniqueAttendeesSet.add(data.userId);
                }
                
                if (data.lastSeen) {
                    const lastSeenMs = data.lastSeen.toMillis ? data.lastSeen.toMillis() : (typeof data.lastSeen === 'number' ? data.lastSeen : now);
                    if ((now - lastSeenMs) < 90000) activeCount++;
                } else {
                    activeCount++; // count if no timestamp yet
                }
            });

            this.roomState.updateState({
                room: { 
                    onlineCount: activeCount,
                    uniqueAttendees: Array.from(uniqueAttendeesSet)
                }
            });
        });
    }

    subscribeToChannelMessages(lessonId, sessionId = null) {
        if (this.listeners.channel) {
            this.listeners.channel(); // Unsubscribe from previous
        }

        this.roomState.updateState({ chat: { clearMessages: Date.now() } });

        this.listeners.channel = ChatRepository.onCourseChannelMessagesSnapshot(this.courseId, lessonId, sessionId, docChanges => {
            if (!SessionManager.isValidSession(this.sessionToken)) return;

            docChanges.forEach(change => {
                if (change.type === 'added' || change.type === 'modified') {
                    const data = change.doc.data();

                    this.roomState.updateState({
                        chat: {
                            latestMessage: { data, docId: change.doc.id, timestamp: Date.now() }
                        }
                    });
                    
                    // Send notification for new messages if the tab is not in focus
                    if (change.type === 'added' && Date.now() - data.timestamp < 10000 && !document.hasFocus() && !this.isInstructor) {
                        let notifBody = 'مرفق جديد';
                        if (data.type === 'text') notifBody = data.content;
                        NotificationManager.showBrowserNotification('رسالة جديدة في القناة', { body: notifBody });
                    }

                    this.roomState.updateState({
                        presentation: {
                            lastChannelMessage: data
                        }
                    });
                }
            });
        });
    }

    resetForLesson() {
        if (this.listeners.presence) {
            this.listeners.presence();
            this.listeners.presence = null;
        }
        if (this.listeners.channel) {
            this.listeners.channel();
            this.listeners.channel = null;
        }
    }

    destroy() {
        for (const key in this.listeners) {
            if (typeof this.listeners[key] === 'function') {
                this.listeners[key]();
            }
        }
        this.listeners = {};
        this.sessionToken = null;
    }
}
