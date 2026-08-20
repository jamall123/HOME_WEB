import { ChatService } from './ChatService.js';
import { NotificationManager } from '../../features/global/NotificationManager.js';
import { ChatUI } from './ChatUI.js';
import { SessionCache } from '../../core/SessionCache.js';
import { SessionLifecycle } from '../session/SessionLifecycle.js';

/**
 * ChatController.js
 * Business logic and state management for Multi-Channel Chat.
 */

class ChatControllerClass {
    constructor() {
        this.engine = null;
        this.cache = {
            activeChannel: 'public',
            messages: {
                public: [],
                questions: [],
                announcements: [],
                system: []
            },
            unreadCounts: {
                public: 0,
                questions: 0,
                announcements: 0,
                system: 0
            },
            typingUsers: [],
            isChatOpen: false
        };
        
        this.typingTimeout = null;
        this.typingUnsubscribe = null;
        this.channelUnsubscribe = null;
        this._playLectureUnsub = null; // EventBus unsubscribe ref
    }

    init(engine) {
        this.engine = engine;
        this.activeLessonId = null;

        // Subscribe immediately using courseId for LIVE mode chat
        // lessonId will override when a specific lesson is selected
        if (engine.courseId) {
            this.switchChannel('public');
        }
        
        import('../../core/EventBus.js').then(({ eventBus, Events }) => {
            // Store reference so we can unsubscribe on destroy
            this._playLectureUnsub = eventBus.subscribe(Events.PLAY_LECTURE, (lesson) => {
                if (lesson && lesson.id) {
                    this.setLessonId(lesson.id, lesson.sessionId);
                }
            });
        });
    }

    setLessonId(lessonId, sessionId = null) {
        if (this.activeLessonId === lessonId && this.activeSessionId === sessionId) return;
        this.activeLessonId = lessonId;
        this.activeSessionId = sessionId;
        
        // Restore messages from Session Cache or initialize empty
        this.cache.messages = SessionCache.getLessonCache(lessonId).chat;
        
        if (this.cache.activeChannel) {
            this.switchChannel(this.cache.activeChannel);
        } else {
            this.switchChannel('public');
        }
    }

    setChatVisibility(isOpen) {
        this.cache.isChatOpen = isOpen;
        if (isOpen) {
            this.cache.unreadCounts[this.cache.activeChannel] = 0;
        }
        this.notifyUI();
    }

    switchChannel(channelName) {
        if (this.channelUnsubscribe) {
            this.channelUnsubscribe();
            this.channelUnsubscribe = null;
        }

        // If switching to a new channel, reset limit to 30.
        if (this.cache.activeChannel !== channelName) {
            this.cache.currentLimit = 30;
        }
        
        this.cache.activeChannel = channelName;
        this.cache.unreadCounts[channelName] = 0;
        
        // Use courseId as fallback for LIVE mode (no specific lesson selected)
        const lessonId = this.activeLessonId || this.engine?.courseId;
        if (!lessonId) return;

        const limit = this.cache.currentLimit || 30;

        this.channelUnsubscribe = ChatService.subscribeToChannel(
            this.engine.courseId,
            lessonId, 
            this.activeSessionId,
            channelName, 
            limit, 
            (messages) => this.handleNewMessages(channelName, messages)
        );

        this.setupTypingSubscription(channelName);
        this.notifyUI();
    }

    loadMoreMessages() {
        if (!this.cache.activeChannel) return;
        // Increase limit by 30
        this.cache.currentLimit = (this.cache.currentLimit || 30) + 30;
        // Re-subscribe with new limit (will replace existing listener and fetch more)
        this.switchChannel(this.cache.activeChannel);
    }

    handleNewMessages(channel, messages) {
        const prevLength = this.cache.messages[channel] ? this.cache.messages[channel].length : 0;
        
        // Preserve optimistic messages that haven't arrived from the server yet
        const currentMessages = this.cache.messages[channel] || [];
        const optimisticMessages = currentMessages.filter(m => m.isOptimistic);
        
        // Simple deduplication based on text and proximity in time
        const serverTexts = new Set(messages.map(m => m.text));
        const remainingOptimistic = optimisticMessages.filter(m => !serverTexts.has(m.text));

        this.cache.messages[channel] = [...messages, ...remainingOptimistic];
        
        if (this.activeLessonId) {
            SessionCache.setChat(this.activeLessonId, this.cache.messages[channel], channel);
        }

        // Increment unread count if channel isn't active or chat is closed
        if ((!this.cache.isChatOpen || this.cache.activeChannel !== channel) && messages.length > prevLength) {
            this.cache.unreadCounts[channel] += (messages.length - prevLength);
        } else if (this.cache.isChatOpen && this.cache.activeChannel === channel) {
            this.cache.unreadCounts[channel] = 0;
        }

        this.notifyUI();
    }

    async sendMessage(text, replyToId = null) {
        if (this.engine?.state?.permissions?.isReadOnly) {
            import('../global/NotificationManager.js').then(({ NotificationManager }) => {
                NotificationManager.show('لا يمكن إرسال رسائل في الدروس المنتهية.', 'warning');
            });
            return;
        }
        if (this.isSending) return;
        this.isSending = true;

        try {
            const channel = this.cache.activeChannel;
            // Instructor only validation for announcements
            if (channel === 'announcements' && !this.engine.isInstructor) {
                return;
            }

            // Room lock validation
            if (this.engine.state && this.engine.state.permissions && this.engine.state.permissions.chatLocked && !this.engine.isInstructor) {
                NotificationManager.show("الدردشة مغلقة حالياً من قبل المدرب", "warning");
                return;
            }

            if (!navigator.onLine) {
                this.queueOfflineMessage(text, channel, replyToId);
                return;
            }

            // Use courseId as fallback for LIVE mode
            const lessonId = this.activeLessonId || this.engine?.courseId;
            if (!lessonId) {
                NotificationManager.show("عذراً، يبدو أنك دخلت الرابط بشكل خاطئ، يرجى العودة للكورس والدخول مجدداً", "error");
                return;
            }

            if (!this.engine.currentUser) {
                NotificationManager.show("الرجاء تسجيل الدخول أولاً للتمكن من المشاركة", "error");
                console.error("ChatController: No current user");
                return;
            }

            // ── Optimistic insert: show message immediately ──
            const tempId = 'opt_' + Date.now();
            const optimisticMsg = {
                id: tempId,
                text,
                channel,
                userId: this.engine.currentUser.uid,
                userName: this.engine.currentUser.displayName || this.engine.currentUser.name || 'مستخدم',
                role: this.engine.currentUser.role || 'student',
                timestamp: new Date(),
                isOptimistic: true
            };
            this.cache.messages[channel] = [...(this.cache.messages[channel] || []), optimisticMsg];
            if (this.activeLessonId) {
                SessionCache.setChat(this.activeLessonId, this.cache.messages[channel], channel);
            }
            this.notifyUI();

            try {
                await ChatService.sendMessage(
                    this.engine.courseId,
                    lessonId,
                    this.activeSessionId,
                    this.engine.currentUser.uid,
                    this.engine.currentUser.displayName || this.engine.currentUser.name || 'مستخدم',
                    this.engine.currentUser.role || 'student',
                    text,
                    channel,
                    replyToId
                );
                
                // Analytics Hook (Phase 3.6)
                if (this.engine.sessionId) {
                    SessionLifecycle.incrementAnalytics(this.engine.courseId, this.engine.sessionId, 'messagesCount').catch(() => {});
                    SessionLifecycle.logEvent(this.engine.courseId, this.engine.sessionId, {
                        type: 'chat_message',
                        userId: this.engine.currentUser.uid,
                        userName: this.engine.currentUser.displayName || this.engine.currentUser.name || 'مستخدم',
                        description: `أرسل رسالة في المحادثة`
                    }).catch(() => {});
                }
            } catch (error) {
                // Revert optimistic message on failure
                this.cache.messages[channel] = this.cache.messages[channel].filter(m => m.id !== tempId);
                this.notifyUI();
                NotificationManager.show("فشل إرسال الرسالة، يرجى التأكد من اتصالك وصلاحيات الدخول", "error");
                console.error("SendMessage failed", error);
            }
        } catch (globalError) {
            console.error("Error in sendMessage logic:", globalError);
            NotificationManager.show("حدث خطأ غير متوقع أثناء الإرسال", "error");
        } finally {
            setTimeout(() => { this.isSending = false; }, 300);
        }
    }

    queueOfflineMessage(text, channel, replyToId) {
        const key = `chat_queue_${this.engine.courseId}`;
        const queue = JSON.parse(localStorage.getItem(key) || '[]');
        queue.push({ text, channel, replyToId, timestamp: Date.now() });
        localStorage.setItem(key, JSON.stringify(queue));
        
        // Optimistically render in UI (optional, but requested for offline support)
        this.cache.messages[channel].push({
            id: 'temp_' + Date.now(),
            text: text,
            channel: channel,
            userId: this.engine.currentUser.uid,
            userName: this.engine.currentUser.displayName,
            role: this.engine.isInstructor ? 'instructor' : 'student',
            isOffline: true
        });

        if (this.activeLessonId) {
            SessionCache.setChat(this.activeLessonId, this.cache.messages[channel], channel);
        }

        this.notifyUI();
    }

    async syncOfflineQueue() {
        const key = `chat_queue_${this.engine.courseId}`;
        const queue = JSON.parse(localStorage.getItem(key) || '[]');
        if (queue.length === 0 || !navigator.onLine) return;

        const failed = [];
        const lessonId = this.activeLessonId || this.engine?.courseId;

        for (const msg of queue) {
            try {
                await ChatService.sendMessage(
                    this.engine.courseId,
                    lessonId,
                    this.engine.currentUser.uid,
                    this.engine.currentUser.displayName,
                    this.engine.isInstructor ? 'instructor' : 'student',
                    msg.text,
                    msg.channel,
                    msg.replyToId
                );
                // Successfully sent — do NOT re-add to failed list
            } catch (err) {
                // Keep failed messages so they can be retried next time
                failed.push(msg);
            }
        }

        // Persist only the messages that failed to send
        if (failed.length > 0) {
            localStorage.setItem(key, JSON.stringify(failed));
        } else {
            localStorage.removeItem(key);
        }
    }

    // Typing Logic
    handleTyping() {
        // Enforce scaling rules
        // Assuming we have totalOnline metric available from PresenceManager
        const totalOnline = document.getElementById('chat-online-count')?.innerText || '0';
        if (parseInt(totalOnline) > 100 && !this.engine.isInstructor) {
            return; // Only instructors broadcast typing in large rooms
        }

        ChatService.setTypingStatus(
            this.engine.courseId, 
            this.cache.activeChannel, 
            this.engine.currentUser.uid, 
            this.engine.currentUser.displayName, 
            true
        );

        clearTimeout(this.typingTimeout);
        this.typingTimeout = setTimeout(() => {
            ChatService.setTypingStatus(
                this.engine.courseId, 
                this.cache.activeChannel, 
                this.engine.currentUser.uid, 
                this.engine.currentUser.displayName, 
                false
            );
        }, 3000);
    }

    setupTypingSubscription(channelName) {
        if (this.typingUnsubscribe) this.typingUnsubscribe();
        
        this.typingUnsubscribe = ChatService.subscribeToTyping(this.engine.courseId, channelName, (typingUsers) => {
            // Remove self from typing list
            this.cache.typingUsers = typingUsers.filter(u => u !== this.engine.currentUser.displayName);
            this.notifyUI();
        });
    }

    notifyUI() {
        ChatUI.render(this.cache);
    }

    resetForLesson() {
        if (this.channelUnsubscribe) {
            this.channelUnsubscribe();
            this.channelUnsubscribe = null;
        }
        if (this.typingUnsubscribe) {
            this.typingUnsubscribe();
            this.typingUnsubscribe = null;
        }

        // Clear ghost typing status in Firestore before resetting
        clearTimeout(this.typingTimeout);
        if (this.engine?.courseId && this.engine?.currentUser?.uid && this.cache?.activeChannel) {
            ChatService.setTypingStatus(
                this.engine.courseId,
                this.cache.activeChannel,
                this.engine.currentUser.uid,
                this.engine.currentUser.displayName,
                false
            ).catch(() => {}); // Fire-and-forget
        }

        this.cache = {
            activeChannel: 'public',
            messages: { public: [], questions: [], announcements: [], system: [] },
            unreadCounts: { public: 0, questions: 0, announcements: 0, system: 0 },
            typingUsers: [],
            isChatOpen: false
        };
        this.activeLessonId = null;
    }

    destroy() {
        // Unsubscribe EventBus listener to prevent memory leak on re-init
        if (this._playLectureUnsub) {
            this._playLectureUnsub();
            this._playLectureUnsub = null;
        }

        this.resetForLesson();
        ChatService.unsubscribeAll();
        this.engine = null;
    }
}

export const ChatController = new ChatControllerClass();

window.ChatAPI = {
    toggleReaction: async (msgId, reactionType) => {
        try {
            
            const userId = ChatController.engine?.currentUser?.uid;
            await ChatService.toggleReaction(msgId, reactionType, userId);
        } catch (error) {
            console.error("Error toggling chat reaction:", error);
        }
    }
};
