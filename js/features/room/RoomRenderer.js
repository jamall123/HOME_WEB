/**
 * @file RoomRenderer.js
 * @purpose Rendering loop and DOM updates for RoomEngine state.
 */
import { TeachingRenderer } from '../../features/room/TeachingRenderer.js';
import { WorkspaceUI } from '../../features/global/WorkspaceUI.js';
import { NotificationManager } from '../../features/global/NotificationManager.js';

export class RoomRenderer {
    constructor(roomState) {
        this.roomState = roomState;
        this.isInstructor = false;
        this.courseId = null;
        
        // Bind to state render schedule
        this.roomState.onRenderScheduled = () => this.scheduleRender();
    }

    init(courseId, isInstructor, currentUser) {
        this.courseId = courseId;
        this.isInstructor = isInstructor;
        this.currentUser = currentUser;
    }

    scheduleRender() {
        if (this.roomState.isRendering) return;
        this.roomState.isRendering = true;
        
        requestAnimationFrame(() => {
            try {
                this.processRenderQueue();
            } catch (error) {
                console.error("[RoomRenderer] Error during render queue processing:", error);
            } finally {
                this.roomState.isRendering = false;
            }
        });
    }

    processRenderQueue() {
        const state = this.roomState.state;
        const prevState = this.roomState.prevState;
        const renderQueue = this.roomState.renderQueue;

        if (renderQueue.has('room') || renderQueue.has('network') || renderQueue.has('presentation')) {
            TeachingRenderer.renderMode(state.room.mode, state.network.lowBandwidth);
            TeachingRenderer.updateLiveBadge(state.room.isLive);

            // Render online counts
            const activeCount = state.room.onlineCount || 0;
            const chatCount  = document.getElementById('chat-online-count');
            const floatCount = document.getElementById('float-online-count');
            const sidebarCount = document.getElementById('online-students-count');
            const headerCount = document.querySelector('.active-students-count');

            if (chatCount) chatCount.innerHTML = `<i class="fas fa-users"></i> ${activeCount}`;
            if (floatCount) floatCount.textContent = activeCount;
            if (sidebarCount) sidebarCount.textContent = activeCount;
            if (headerCount) headerCount.textContent = activeCount;

            if (renderQueue.has('network')) {
                const btnLowBandwidth = document.getElementById('btn-low-bandwidth');
                if (btnLowBandwidth) {
                    if (state.network.lowBandwidth) {
                        btnLowBandwidth.classList.add('active');
                    } else {
                        btnLowBandwidth.classList.remove('active');
                    }
                }
            }

            // Student mic button
            if (!this.isInstructor) {
                const studentMicBtn = document.getElementById('btn-student-mic');
                if (studentMicBtn) {
                    const voiceModes = ['live', 'audio', 'slides'];
                    const hasAudio   = voiceModes.includes(state.room.mode) &&
                        (state.room.mode !== 'slides' || state.presentation.audioStream);
                    studentMicBtn.style.display = hasAudio ? 'inline-flex' : 'none';
                }
            }
            
            if (state.room.mode === 'video' && state.presentation.videoUrl) {
                const playerVideo = document.getElementById('player-video');
                if (playerVideo) {
                    playerVideo.controls = false;
                    
                    if (this.isInstructor) {
                        playerVideo.muted = true; // Prevent double-audio for instructor
                    }

                    if (playerVideo.getAttribute('src') !== state.presentation.videoUrl) {
                        playerVideo.src = state.presentation.videoUrl;
                        playerVideo.setAttribute('src', state.presentation.videoUrl);
                        playerVideo.load();
                    }
                    
                    // BUG FIX #7: If low bandwidth mode is ON, pause the video player
                    // to stop wasting bandwidth (the audio layer is shown instead).
                    if (state.network.lowBandwidth) {
                        if (!playerVideo.paused) playerVideo.pause();
                        return; // Skip sync logic in low bandwidth mode
                    }
                    
                    // BUG FIX #4: Use server-recorded updatedAt (a Firestore Timestamp object)
                    // and compare against the actual stored server time offset to avoid
                    // student local clock drift freezing the video at 0.
                    const timestamp = state.presentation.timestamp || 0;
                    const updatedAtObj = state.presentation.updatedAt;
                    const updatedAt = updatedAtObj && typeof updatedAtObj.toMillis === 'function'
                        ? updatedAtObj.toMillis()
                        : (typeof updatedAtObj === 'number' ? updatedAtObj : Date.now());
                    
                    let effectiveTimestamp = timestamp;
                    if (state.presentation.status === 'playing') {
                        // Use the Firestore server timestamp so student clock drift is irrelevant
                        const elapsed = Math.max(0, (Date.now() - updatedAt) / 1000);
                        effectiveTimestamp = timestamp + elapsed;
                    }
                    
                    const drift = Math.abs(playerVideo.currentTime - effectiveTimestamp);
                    
                    if (drift > 1.5) {
                        playerVideo.currentTime = effectiveTimestamp;
                    }
                    
                    if (state.presentation.status === 'playing' && playerVideo.paused) {
                        // BUG FIX #6: Handle autoplay block for video with a visible overlay
                        playerVideo.play().catch(e => {
                            console.warn('[RoomRenderer] Video autoplay blocked:', e.message);
                            const container = playerVideo.closest('.renderer-layer') || playerVideo.parentElement;
                            if (container && !document.getElementById('video-autoplay-overlay')) {
                                const overlay = document.createElement('div');
                                overlay.id = 'video-autoplay-overlay';
                                overlay.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,0.7);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:50;cursor:pointer;';
                                overlay.innerHTML = '<i class="fas fa-play-circle" style="font-size:4rem;color:#34d399;margin-bottom:1rem;"></i><p style="color:#fff;font-size:1.1rem;">اضغط لتشغيل الفيديو</p>';
                                overlay.onclick = () => { playerVideo.play().catch(()=>{}); overlay.remove(); };
                                container.style.position = 'relative';
                                container.appendChild(overlay);
                            }
                        });
                    } else if (state.presentation.status === 'paused' && !playerVideo.paused) {
                        playerVideo.pause();
                        // Remove autoplay overlay if present
                        const ov = document.getElementById('video-autoplay-overlay');
                        if (ov) ov.remove();
                    }
                }
            }

            // BUG FIX #3: Link mode — load URL into dedicated iframe, not video tag
            if (state.room.mode === 'link' && state.presentation.videoUrl) {
                const playerLink = document.getElementById('player-link');
                const linkUrl = document.getElementById('link-layer-url');
                const linkOpen = document.getElementById('link-layer-open');
                if (playerLink && playerLink.src !== state.presentation.videoUrl) {
                    playerLink.src = state.presentation.videoUrl;
                }
                if (linkUrl) linkUrl.textContent = state.presentation.videoUrl;
                if (linkOpen) linkOpen.href = state.presentation.videoUrl;
            }

            if (state.room.mode === 'slides' && state.presentation.slides) {
                TeachingRenderer.renderSlidesLayout(state.presentation.slides, state.presentation.layout);
            }

            // Agora Student Subscriptions moved to RoomController to respect SRP
        }

        if (renderQueue.has('chat')) {
            if (state.chat.clearMessages > (prevState?.chat?.clearMessages || 0)) {
                TeachingRenderer.clearChannelMessages();
            }
            if (state.chat.latestMessage && (!prevState || state.chat.latestMessage !== prevState.chat.latestMessage)) {
                TeachingRenderer.renderChannelMessage(state.chat.latestMessage.data, state.chat.latestMessage.docId);
            }
        }

        if (renderQueue.has('permissions')) {
            if (!this.isInstructor && this.currentUser) {
                const hasMic = state.permissions.micPermissions && state.permissions.micPermissions[this.currentUser.uid];
                const hadMic = prevState && prevState.permissions.micPermissions && prevState.permissions.micPermissions[this.currentUser.uid];
                
                if (hasMic && !hadMic) {
                    NotificationManager.show('لقد منحك المدرب صلاحية التحدث!', 'success');
                    // MediaEngine call moved to RoomController
                    
                    const btn = document.getElementById('btn-student-mic');
                    if (btn) {
                        btn.style.background = '#10b981'; // green
                        btn.title = 'تتحدث الآن';
                        btn.querySelector('i').className = 'fas fa-microphone';
                    }
                } else if (!hasMic && hadMic) {
                    NotificationManager.show('تم سحب صلاحية التحدث.', 'info');
                    // MediaEngine call moved to RoomController
                    
                    const btn = document.getElementById('btn-student-mic');
                    if (btn) {
                        btn.style.background = '';
                        btn.classList.remove('requesting');
                        btn.title = 'طلب الكلام';
                        btn.querySelector('i').className = 'fas fa-hand-paper';
                    }
                }
            }
        }

        if (renderQueue.has('layout')) {
            WorkspaceUI.updateLayout(state.layout);
        }

        renderQueue.clear();
    }
}
