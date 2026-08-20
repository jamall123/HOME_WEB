/**
 * ResourceController.js
 * Bridges UI interactions with ResourceService and UploadQueue.
 */

import { ResourceService } from './ResourceService.js';
import { UploadQueue } from '../room/UploadQueue.js';
import { PreviewEngine } from '../media/PreviewEngine.js';
import { NotificationManager } from '../global/NotificationManager.js';
import { SessionCache } from '../../core/SessionCache.js';
import { SessionManager } from '../../core/SessionManager.js';
import { CurriculumController } from '../curriculum/index.js';
import { SessionLifecycle } from '../session/SessionLifecycle.js';

export class ResourceControllerClass {
    constructor() {
        this.engine = null;
        this.onLessonChange = null;
        this.unsubscribeFn = null;
        this.activeLessonId = null;
        this.activeSessionId = null;
    }

    init(engine) {
        this.engine = engine;
        UploadQueue.init(this.engine.courseId);
        
        import('../../core/EventBus.js').then(({ eventBus, Events }) => {
            eventBus.subscribe(Events.PLAY_LECTURE, (lesson) => {
                this.activeLessonId = lesson?.id || null;
                this.activeSessionId = lesson?.sessionId || null;
                if (this.onLessonChange) this.onLessonChange(lesson?.id, lesson?.sessionId);
            });
        });
    }

    async handleFilesDropped(files, lessonId = null) {
        if (!this.engine.isInstructor) {
            console.error("Only instructors can upload resources.");
            return;
        }

        let currentLessonTitle = '';
        const activeId = this.activeLessonId || lessonId || 'global';
        if (activeId !== 'global') {
            const sections = CurriculumController.getSections() || [];
            for (const section of sections) {
                const lessons = CurriculumController.getLessons(section.id) || [];
                const lesson = lessons.find(l => l.id === activeId);
                if (lesson) {
                    currentLessonTitle = lesson.title;
                    break;
                }
            }
        }

        for (const file of files) {
            try {
                const preview = await PreviewEngine.generatePreview(file);
                
                await ResourceService.uploadFile(
                    this.engine.courseId, 
                    activeId,
                    this.activeSessionId,
                    currentLessonTitle,
                    file, 
                    (id, state, progress) => {
                        if (this.onProgressUpdate) this.onProgressUpdate(id, state, progress, preview);
                        if (progress === 100 && this.engine.sessionId) {
                            SessionLifecycle.incrementAnalytics(this.engine.courseId, this.engine.sessionId, 'resourcesCount').catch(() => {});
                            SessionLifecycle.logEvent(this.engine.courseId, this.engine.sessionId, {
                                type: 'resource_upload',
                                userId: this.engine.currentUser.uid,
                                userName: this.engine.currentUser.displayName || this.engine.currentUser.name || 'المدرب',
                                description: `تم رفع ملف: ${file.name}`
                            }).catch(() => {});
                        }
                    }
                );
            } catch (err) {
                console.error("Failed to queue file", file.name, err);
                NotificationManager.show(`فشل رفع ${file.name}: ${err.message}`, 'error');
            }
        }
    }

    pauseUpload(id) { ResourceService.pauseUpload(id); }
    resumeUpload(id) { ResourceService.resumeUpload(id); }
    cancelUpload(id) { ResourceService.cancelUpload(id); }
    
    async deleteResource(id) {
        if (!this.engine.isInstructor) return;
        await ResourceService.deleteResource(id);
    }

    startSync(onUpdateCallback) {
        if (this.unsubscribeFn) {
            this.unsubscribeFn();
            this.unsubscribeFn = null;
        }
        const targetLesson = this.activeLessonId || 'global';
        const targetSession = this.activeSessionId;
        
        // Check cache first
        const cached = SessionCache.getResources(targetLesson);
        if (cached && cached.length > 0 && onUpdateCallback) {
            onUpdateCallback(cached);
        }
        
        // Subscribe to all course resources, then filter on client to avoid multiple index requirements
        this.unsubscribeFn = ResourceService.subscribeToResources(this.engine.courseId, null, null, (allResources) => {
            const filtered = allResources.filter(res => {
                if (!res.lessonId || res.lessonId === 'global') return true;
                if (targetSession && res.sessionId) {
                    return res.sessionId === targetSession;
                }
                return res.lessonId === targetLesson;
            });
            
            SessionCache.setResources(targetLesson, filtered);
            if (onUpdateCallback) onUpdateCallback(filtered);
        });
    }

    stopSync() {
        if (this.unsubscribeFn) {
            this.unsubscribeFn();
            this.unsubscribeFn = null;
        }
    }

    async getResources() {
        const targetLesson = this.activeLessonId || 'global';
        const targetSession = this.activeSessionId;
        const allResources = await ResourceService.getResources(this.engine.courseId, null, null);
        
        return allResources.filter(res => {
            if (!res.lessonId || res.lessonId === 'global') return true;
            if (targetSession && res.sessionId) {
                return res.sessionId === targetSession;
            }
            return res.lessonId === targetLesson;
        });
    }
}
export const ResourceController = new ResourceControllerClass();
