/**
 * MediaEngine.js
 * Centralized handler for all multimedia modes (Live Video, Pre-recorded, Slides, Channel).
 * Enhanced with robust transitions, loading states, and error recovery.
 */

import { eventBus, Events } from '../../core/EventBus.js';
import { stateStore } from '../../core/StateStore.js';
import { MediaRepository } from '../../repositories/MediaRepository.js';
import { NotificationManager } from '../global/NotificationManager.js';
import { CurriculumController } from '../curriculum/index.js';
import { SessionManager } from '../../core/SessionManager.js';

export const MediaEngine = {
    instances: {}, // Stores MediaEngine state per sessionId
    mainContainer: '#teaching-renderer',
    lastNetworkWarningAt: 0,
    
    getInstance(sessionId) {
        if (!sessionId) return null;
        if (!this.instances[sessionId]) {
            this.instances[sessionId] = {
                agoraClient: null,
                localTracks: { video: null, audio: null },
                isPublishing: false,
                joinedChannel: null
            };
        }
        return this.instances[sessionId];
    },

    /**
     * BUG FIX #1: Safe helper to check if this engine is currently publishing.
     * Checks the correct per-instance property instead of a non-existent root property.
     */
    isBroadcasting() {
        const sessionId = SessionManager.getSessionId();
        const instance = sessionId ? this.instances[sessionId] : null;
        return instance ? (instance.isPublishing === true) : false;
    },

    /**
     * Requests mic/camera permission via getUserMedia and returns the raw MediaStream.
     * This is needed for Brave and Firefox which hide devices until permission is granted.
     * We keep the stream ALIVE (do NOT stop tracks) and pass the tracks to Agora
     * via createCustomAudioTrack / createCustomVideoTrack.
     * @param {'audio'|'video'|'both'} type
     * @returns {Promise<MediaStream|null>}
     */
    async _requestMediaPermission(type) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error("NOT_SUPPORTED");
        }
        try {
            const constraints = {
                audio: type === 'audio' || type === 'both',
                video: type === 'video' || type === 'both'
            };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            return stream;
        } catch (err) {
            console.warn('[MediaEngine] getUserMedia failed:', err.name, err.message);
            throw err;
        }
    },

    /**
     * Reacts to Agora's per-second network quality report (1 = excellent, 6 = down).
     * Surfaces a lightweight, throttled notice instead of spamming the user.
     */
    handleNetworkQuality(stats) {
        const quality = stats && stats.downlinkNetworkQuality;
        if (!quality || quality < 5) return;

        const now = Date.now();
        if (now - this.lastNetworkWarningAt < 30000) return; // Throttle to once per 30s
        this.lastNetworkWarningAt = now;

        NotificationManager.show('اتصالك بالإنترنت ضعيف، تم تقليل جودة البث تلقائياً لضمان استمرارية المشاهدة.', 'info');
    },

    init() {
        eventBus.subscribe(Events.MEDIA_MODE_CHANGED, (payload) => {
            this.handleModeChange(payload.mode, payload.data);
        });

        eventBus.subscribe('INTERNAL_START_BROADCAST', async () => {
            await this.startLiveWebRTC();
        });

        eventBus.subscribe(Events.DESTROY_ROOM_SESSION, async (payload) => {
            // BUG FIX #9: pass courseId from payload so stopLiveWebRTC can upload the recording.
            const courseId = payload?.courseId || null;
            const sessionId = SessionManager.getSessionId();
            if (sessionId && this.instances[sessionId]) {
                const instance = this.instances[sessionId];
                if (typeof this.stopLiveWebRTC === 'function') await this.stopLiveWebRTC(courseId);
                if (typeof this.leaveLiveWebRTC === 'function') await this.leaveLiveWebRTC();
                if (instance.agoraClient && typeof instance.agoraClient.removeAllListeners === 'function') {
                    instance.agoraClient.removeAllListeners();
                }
                delete this.instances[sessionId];
            }
        });
    },

    showLoader(message = 'جاري التحميل...') {
        const container = document.querySelector(this.mainContainer);
        if (!container) return;
        
        const loaderId = 'media-loader-overlay';
        let loader = document.getElementById(loaderId);
        
        if (!loader) {
            loader = document.createElement('div');
            loader.id = loaderId;
            loader.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.8); display:flex; flex-direction:column; justify-content:center; align-items:center; z-index:50; color:#fff; transition: opacity 0.3s;';
            container.appendChild(loader);
        }
        
        loader.innerHTML = `<i class="fas fa-circle-notch fa-spin fa-3x" style="color: var(--primary-color); margin-bottom: 1rem;"></i><p>${message}</p>`;
        loader.style.opacity = '1';
    },

    hideLoader() {
        const loader = document.getElementById('media-loader-overlay');
        if (loader) {
            loader.style.opacity = '0';
            setTimeout(() => loader.remove(), 300);
        }
    },

    showError(message) {
        const container = document.querySelector(this.mainContainer);
        if (!container) return;
        this.hideLoader();
        
        const errorHtml = `
            <div style="position:absolute; top:0; left:0; width:100%; height:100%; background:#000; display:flex; flex-direction:column; justify-content:center; align-items:center; z-index:40; color:#EF4444; padding: 2rem; text-align: center;">
                <i class="fas fa-exclamation-triangle fa-3x" style="margin-bottom: 1rem;"></i>
                <h3 style="color: #fff;">حدث خطأ</h3>
                <p style="color: var(--text-muted);">${message}</p>
                <button class="btn btn-primary" style="margin-top: 1rem;" onclick="location.reload()">إعادة تحميل الغرفة</button>
            </div>
        `;
        
        // Hide all inner mode containers
        Array.from(container.children).forEach(el => {
            if (el.tagName === 'DIV' && el.id !== 'media-loader-overlay') el.style.opacity = '0';
        });
        
        container.insertAdjacentHTML('beforeend', errorHtml);
    },

    transitionToContainer(containerId) {
        const parent = document.querySelector(this.mainContainer);
        if (!parent) return null;
        
        let targetContainer = document.getElementById(containerId);
        
        // If it doesn't exist, create it dynamically
        if (!targetContainer) {
            targetContainer = document.createElement('div');
            targetContainer.id = containerId;
            targetContainer.style.cssText = 'position:absolute; top:0; left:0; width:100%; height:100%; opacity:0; transition: opacity 0.5s ease-in-out; background: #000; display:flex; justify-content:center; align-items:center; flex-direction:column;';
            parent.appendChild(targetContainer);
        }

        // Fade out others
        Array.from(parent.children).forEach(el => {
            if (el.tagName === 'DIV' && el.id !== containerId && el.id !== 'media-loader-overlay') {
                el.style.opacity = '0';
                setTimeout(() => { if(el.style.opacity === '0') el.style.display = 'none'; }, 500);
            }
        });

        // Fade in target
        targetContainer.style.display = 'flex';
        // Force reflow
        void targetContainer.offsetWidth;
        targetContainer.style.opacity = '1';

        return targetContainer;
    },

    async handleModeChange(mode, data) {
        // console.log(`[MediaEngine] Mode changed to: ${mode}`, data);
        this.showLoader(`جاري التحويل لوضع ${mode}...`);
        
        try {
            switch(mode) {
                case 'video':
                    if (data.isLive) {
                        await this.prepareLiveStreamUI();
                    } else if (data.videoLink) {
                        await this.playRecordedVideo(data.videoLink);
                    } else {
                        throw new Error("لا يوجد رابط فيديو أو بث مباشر.");
                    }
                    break;
                case 'slides':
                    if (!data.slideUrl) throw new Error("رابط العرض التقديمي مفقود.");
                    await this.renderSlides(data.slideUrl);
                    break;
                case 'channel':
                    await this.showChannelUI();
                    break;
                default:
                    throw new Error("وضع العرض غير مدعوم.");
            }
            this.hideLoader();
        } catch (error) {
            console.error(error);
            this.showError(error.message);
        }
    },

    async prepareLiveStreamUI() {
        const container = this.transitionToContainer('mode-live-stream');
        container.innerHTML = '<div id="live-player" style="width:100%; height:100%;"></div>';
        // In a real implementation, subscriber logic goes here
    },

    async startLiveWebRTC(courseId) {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return;

        if (!window.AgoraRTC) {
            let msg = "مكتبة البث المباشر (Agora) غير محملة. قد يكون هناك مانع إعلانات يمنع تحميلها.";
            this.showError(msg);
            alert(msg);
            return;
        }

        // Guard: prevent double-publishing
        if (instance.isPublishing) {
            console.warn("[MediaEngine] Already broadcasting, ignoring duplicate call.");
            return;
        }
        instance.isPublishing = true;
        
        // Ensure any existing tracks/client are disconnected
        if (instance.localTracks.audio) { instance.localTracks.audio.close(); instance.localTracks.audio = null; }
        if (instance.localTracks.video) { instance.localTracks.video.close(); instance.localTracks.video = null; }
        if (instance.agoraClient) {
            try { await instance.agoraClient.leave(); } catch (e) {}
            instance.agoraClient = null;
            instance.joinedChannel = null;
        }

        this.showLoader('جاري الاتصال بالبث المباشر...');

        // ── Profiling Metrics ──
        const startTotalTime = performance.now();
        let camTime = 0, joinTime = 0, publishTime = 0;

        try {
            // ── STEP 1: Fetch Agora Token ─────────────────────────────────────────
            let tokenData;
            let localUid = Math.floor(Math.random() * 100000) + 1;
            try {
                tokenData = await MediaRepository.generateAgoraToken({ channelName: courseId, role: 'publisher', uid: localUid });
            } catch (tokenErr) {
                throw new Error(`فشل في جلب التوكن [STEP-TOKEN]: ${tokenErr.message}`);
            }
            
            const { token, channel, uid } = tokenData;
            const APP_ID = tokenData.appId;

            // ── STEP 2: Create Agora Client ───────────────────────────────────────
            let client;
            try {
                client = window.AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
                instance.agoraClient = client;
            } catch (clientErr) {
                throw new Error(`فشل في إنشاء عميل Agora [STEP-CLIENT]: ${clientErr.message}`);
            }

            // ── STEP 3: Get mic+camera permission first, then create Agora tracks ──
            // In Brave/Firefox, devices are hidden until permission is granted.
            let rawStream = null;
            try {
                rawStream = await this._requestMediaPermission('both');
            } catch (err) {
                console.warn('[MediaEngine] Failed both, trying audio only:', err);
                try {
                    rawStream = await this._requestMediaPermission('audio');
                } catch (audioErr) {
                    console.error('[MediaEngine] Audio fallback failed too:', audioErr);
                    if (audioErr.message === "NOT_SUPPORTED") {
                         NotificationManager.show("المتصفح لا يدعم الوصول للميكروفون أو الموقع ليس آمناً (HTTPS).", "error");
                    } else if (audioErr.name === 'NotAllowedError') {
                         NotificationManager.show("تم رفض الصلاحية سابقاً. يجب الضغط على أيقونة القفل 🔒 بجانب الرابط وتفعيل الميكروفون يدوياً.", "error");
                    } else if (audioErr.name === 'NotFoundError') {
                         NotificationManager.show("لم يتم العثور على ميكروفون متصل بالجهاز.", "error");
                    } else {
                         NotificationManager.show("خطأ في الصلاحيات: " + (audioErr.message || audioErr.name), "error");
                    }
                }
            }

            // Audio Track
            const rawAudioTrack = rawStream?.getAudioTracks()?.[0] || null;
            if (rawAudioTrack) {
                try {
                    instance.localTracks.audio = window.AgoraRTC.createCustomAudioTrack({
                        mediaStreamTrack: rawAudioTrack,
                        encoderConfig: { bitrate: 128, stereo: false }
                    });
                } catch (micErr) {
                    console.warn('[MediaEngine] Failed to create custom audio track:', micErr);
                    instance.localTracks.audio = null;
                }
            } else {
                console.warn('[MediaEngine] No audio track available from getUserMedia');
                instance.localTracks.audio = null;
                NotificationManager.show('يرجى السماح للموقع باستخدام الميكروفون من إعدادات المتصفح (اضغط أيقونة القفل بجانب شريط العنوان)', 'warning');
            }

            // Video Track
            const rawVideoTrack = rawStream?.getVideoTracks()?.[0] || null;
            if (rawVideoTrack) {
                try {
                    const startCam = performance.now();
                    instance.localTracks.video = window.AgoraRTC.createCustomVideoTrack({
                        mediaStreamTrack: rawVideoTrack,
                        encoderConfig: '480p_1'
                    });
                    camTime = performance.now() - startCam;
                } catch (camErr) {
                    console.warn('[MediaEngine] Failed to create custom video track:', camErr);
                    instance.localTracks.video = null;
                }
            } else {
                console.warn('[MediaEngine] No video track available');
                instance.localTracks.video = null;
            }


            // ── STEP 4: Join Channel ─────────────────────────────────────────────────
            try {
                const startJoin = performance.now();
                await client.join(APP_ID, channel, token, uid);
                joinTime = performance.now() - startJoin;
            } catch (joinErr) {
                throw new Error(`فشل في الانضمام للقناة [STEP-JOIN]: ${joinErr.message || joinErr.code || JSON.stringify(joinErr)}`);
            }


            // ── STEP 5: Enable Dual Stream ───────────────────────────────────────────
            try {
                await client.enableDualStream();
                client.setLowStreamParameter({ width: 160, height: 120, framerate: 10, bitrate: 80 });
            } catch (dualErr) {
                console.warn('[MediaEngine] Dual stream not available:', dualErr);
            }


            // ── STEP 6: Publish Tracks ────────────────────────────────────────────────
            const tracksToPublish = [instance.localTracks.audio, instance.localTracks.video].filter(Boolean);
            if (tracksToPublish.length === 0) {
                console.warn("[MediaEngine] لم يتم العثور على كاميرا أو ميكروفون [STEP-PUBLISH]. المتابعة كبث صامت/للمتابعة فقط.");
                NotificationManager.show("تنبيه: لا يوجد كاميرا أو ميكروفون. البث مستمر كغرفة متابعة فقط.", "warning");
            } else {
                try {
                    const startPublish = performance.now();
                    await client.publish(tracksToPublish);
                    publishTime = performance.now() - startPublish;
                } catch (pubErr) {
                    throw new Error(`فشل في نشر البث [STEP-PUBLISH]: ${pubErr.message || pubErr.code || JSON.stringify(pubErr)}`);
                }
            }

            // Mark channel as joined
            instance.joinedChannel = channel;

            // Show video in the instructor dashboard immediately (InstructorUI handles button toggles)
            const videoContainer = document.getElementById('agora-live-container'); // FIX: Use the agora container
            if (videoContainer) {
                // We need to append the Agora video track to a div, not a <video> element.
                // Let's create an overlay or replace the video element
                let liveDiv = document.getElementById('agora-local-live');
                if (!liveDiv) {
                    liveDiv = document.createElement('div');
                    liveDiv.id = 'agora-local-live';
                    liveDiv.style.width = '100%';
                    liveDiv.style.height = '100%';
                    liveDiv.style.position = 'absolute';
                    liveDiv.style.top = '0';
                    liveDiv.style.left = '0';
                    liveDiv.style.zIndex = '5';
                    videoContainer.appendChild(liveDiv); // FIX: append directly to container
                }
                liveDiv.style.display = 'block';
                instance.localTracks.video.play(liveDiv.id);
            }
            
            // ── Emit BROADCAST_STARTED EVENT ──
            const totalTime = performance.now() - startTotalTime;
            console.log(`[MediaEngine] Profiling: Cam=${camTime.toFixed(0)}ms, Join=${joinTime.toFixed(0)}ms, Publish=${publishTime.toFixed(0)}ms, Total=${totalTime.toFixed(0)}ms`);
            
            eventBus.emit(Events.BROADCAST_STARTED, {
                courseId,
                channel,
                metrics: { camTime, joinTime, publishTime, totalTime }
            });
            
            // Update Firestore so students know it's live
            await MediaRepository.setCourseLiveStatus(courseId, true, channel);
            
            // Toggle UI buttons
            const btnStartAgora = document.getElementById('btn-start-agora');
            if (btnStartAgora) btnStartAgora.style.display = 'none';
            const btnStopAgora = document.getElementById('btn-stop-agora');
            if (btnStopAgora) btnStopAgora.style.display = 'block';
            
            // Setup Local Recording (REMOVED in favor of Cloud Recording)
            console.log("[MediaEngine] Cloud recording will be handled by backend upon session completion.");
            NotificationManager.show('بث المحاضرة بدأ بنجاح (سيتم المعالجة لاحقاً)', 'info');
            
            this.hideLoader();
            alert('تم بدء البث المباشر بنجاح!');
        } catch (error) {
            console.error("[MediaEngine] WebRTC Error:", error);
            let errMsg = "فشل في الاتصال بخادم البث. " + (error.message || "");
            if (error.code === 'PERMISSION_DENIED' || (error.message && error.message.includes('Permission denied'))) {
                errMsg = "يرجى السماح بالوصول إلى الكاميرا والميكروفون من إعدادات المتصفح لبدء البث.";
            }
            this.showError(errMsg);
            alert("حدث خطأ أثناء الاتصال: " + errMsg);
            instance.isPublishing = false; // Reset so user can retry
        }
    },

    async joinLiveWebRTC(channel) {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return;

        if (!window.AgoraRTC) {
            this.showError("مكتبة البث المباشر (Agora) غير محملة.");
            return;
        }

        // Guard: don't join twice if already connected
        if (instance.joinedChannel === channel) {
            console.log("[MediaEngine] Already joined channel:", channel);
            return;
        }
        // If previously connected to a different channel, leave first
        if (instance.agoraClient && instance.joinedChannel) {
            try { await instance.agoraClient.leave(); } catch(e) {}
            instance.agoraClient = null;
            instance.joinedChannel = null;
        }

        try {
            // Fetch dynamic token from Firebase
            let localUid = Math.floor(Math.random() * 100000) + 1;
            const tokenData = await MediaRepository.generateAgoraToken({ channelName: channel, role: 'subscriber', uid: localUid });
            const APP_ID = tokenData.appId;
            const token = tokenData.token;
            const uid = tokenData.uid;

            if (!instance.agoraClient) {
                instance.agoraClient = window.AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
            }

            // Remove any existing listeners first to avoid stacking
            instance.agoraClient.removeAllListeners();

            // Continuously monitor connection quality
            instance.agoraClient.on("network-quality", (stats) => {
                this.handleNetworkQuality(stats);
            });

            instance.agoraClient.on("user-published", async (user, mediaType) => {
                await instance.agoraClient.subscribe(user, mediaType);
                if (mediaType === "video") {
                    // Let Agora automatically fall back to the low stream, then audio-only,
                    // when this viewer's downlink quality degrades (adaptive bitrate).
                    try {
                        await instance.agoraClient.setStreamFallbackOption(user.uid, 2);
                        
                        // Check if Data Saver is currently active
                        const isLowBandwidth = window.stateStore?.state?.room?.network?.lowBandwidth || false;
                        const streamType = isLowBandwidth ? 1 : 0;
                        await instance.agoraClient.setRemoteVideoStreamType(user.uid, streamType);
                    } catch (e) { /* Fallback option not critical if it fails */ }

                    const videoTrack = user.videoTrack;
                    let liveDiv = document.getElementById('agora-student-live');
                    if (!liveDiv) {
                        const container = document.getElementById('agora-live-container');
                        if (container) {
                            liveDiv = document.createElement('div');
                            liveDiv.id = 'agora-student-live';
                            liveDiv.style.width = '100%';
                            liveDiv.style.height = '100%';
                            container.appendChild(liveDiv);
                        }
                    }
                    if (liveDiv) {
                        videoTrack.play(liveDiv.id);
                    }
                }
                if (mediaType === "audio") {
                    // BUG FIX #6: Browsers block autoplay without user gesture.
                    // Try to play; if blocked, inject a visible "tap to hear audio" overlay.
                    const playAudio = () => {
                        if (user.audioTrack) {
                            user.audioTrack.play();
                        }
                        const overlay = document.getElementById('agora-autoplay-overlay');
                        if (overlay) overlay.remove();
                    };
                    try {
                        if (user.audioTrack) {
                            await user.audioTrack.play();
                        }
                    } catch (autoplayErr) {
                        console.warn('[MediaEngine] Audio autoplay blocked, showing tap overlay:', autoplayErr.message);
                        // Show a friendly overlay so the student can tap to start audio
                        const container = document.getElementById('agora-live-container') || document.querySelector('#teaching-renderer');
                        if (container && !document.getElementById('agora-autoplay-overlay')) {
                            const overlay = document.createElement('div');
                            overlay.id = 'agora-autoplay-overlay';
                            overlay.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,0.75);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:100;cursor:pointer;border-radius:inherit;';
                            overlay.innerHTML = '<i class="fas fa-volume-up" style="font-size:3rem;color:#34d399;margin-bottom:1rem;"></i><p style="color:#fff;font-size:1.1rem;font-weight:600;">اضغط هنا لتشغيل الصوت</p>';
                            overlay.onclick = playAudio;
                            container.style.position = 'relative';
                            container.appendChild(overlay);
                        }
                    }
                }
            });

            instance.agoraClient.on("user-unpublished", (user) => {
                // handle unpublish if needed
            });

            await instance.agoraClient.join(APP_ID, channel, token, uid);
            instance.joinedChannel = channel;
            console.log("[MediaEngine] Successfully joined channel:", channel);
        } catch (error) {
            console.error("[MediaEngine] Failed to join live stream:", error);
            if (instance) instance.joinedChannel = null;
        }
    },

    async toggleDataSaver(enabled) {
        const sessionId = window.SessionManager?.getSessionId() || (window.CurriculumController && window.CurriculumController.cache?.currentLessonId);
        const instance = this.getInstance(sessionId);
        if (!instance || !instance.agoraClient) return;

        console.log(`[MediaEngine] Toggling data saver (Low Bandwidth). Enabled: ${enabled}`);
        const streamType = enabled ? 1 : 0;

        // Loop through all subscribed remote users and update their stream type
        if (instance.agoraClient.remoteUsers) {
            for (const user of instance.agoraClient.remoteUsers) {
                if (user.videoTrack) {
                    try {
                        await instance.agoraClient.setRemoteVideoStreamType(user.uid, streamType);
                    } catch (e) {
                        console.warn(`[MediaEngine] Failed to set stream type for user ${user.uid}:`, e);
                    }
                }
            }
        }
    },
    
    async startAudioOnlyWebRTC(courseId) {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return;

        if (!window.AgoraRTC) {
            this.showError("مكتبة البث (Agora) غير متوفرة.");
            return;
        }

        if (instance.isPublishing) {
            console.warn("[MediaEngine] Already publishing, ignoring duplicate call.");
            return;
        }
        
        instance.isPublishing = true;

        // Ensure any existing tracks/client are disconnected
        if (instance.localTracks.audio) { instance.localTracks.audio.close(); instance.localTracks.audio = null; }
        if (instance.localTracks.video) { instance.localTracks.video.close(); instance.localTracks.video = null; }
        if (instance.agoraClient) {
            try { await instance.agoraClient.leave(); } catch (e) {}
            instance.agoraClient = null;
            instance.joinedChannel = null;
        }

        this.showLoader('جاري الاتصال بالبث الصوتي...');

        try {
            // Fetch dynamic token from Firebase
            let localUid = Math.floor(Math.random() * 100000) + 1;
            const tokenData = await MediaRepository.generateAgoraToken({ channelName: courseId, role: 'publisher', uid: localUid });
            
            const APP_ID = tokenData.appId;
            const token = tokenData.token;
            const channel = tokenData.channel;
            const uid = tokenData.uid;
            
            instance.agoraClient = window.AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
            
            // ── Create mic track via getUserMedia first (unlocks device in Brave/Firefox) ──
            let rawStream = null;
            try {
                rawStream = await this._requestMediaPermission('audio');
            } catch (micErr) {
                instance.isPublishing = false;
                this.hideLoader();
                if (micErr.message === "NOT_SUPPORTED") {
                    NotificationManager.show("المتصفح لا يدعم الوصول للميكروفون أو الموقع ليس آمناً (HTTPS).", "error");
                } else if (micErr.name === 'NotAllowedError' || micErr.message?.includes('Permission') || micErr.message?.includes('NotAllowed')) {
                    NotificationManager.show("تم رفض الصلاحية مسبقاً. اضغط على أيقونة القفل 🔒 بجانب شريط العنوان واختر (سماح) للميكروفون.", "error");
                } else if (micErr.name === 'NotFoundError' || micErr.message?.includes('DEVICE_NOT_FOUND')) {
                    NotificationManager.show("لم يتم العثور على ميكروفون متصل بالجهاز.", "warning");
                } else {
                    NotificationManager.show("تعذر فتح الميكروفون: " + (micErr.message || micErr.name), "error");
                }
                return; // Cannot do audio-only mode without a microphone
            }
            
            const rawAudioTrack = rawStream?.getAudioTracks()?.[0] || null;

            if (!rawAudioTrack) {
                instance.isPublishing = false;
                this.hideLoader();
                NotificationManager.show('حدث خطأ غير معروف أثناء قراءة مسار الصوت.', 'error');
                return;
            }

            try {
                instance.localTracks.audio = window.AgoraRTC.createCustomAudioTrack({
                    mediaStreamTrack: rawAudioTrack,
                    encoderConfig: { bitrate: 128, stereo: false }
                });
            } catch (micErr) {
                instance.isPublishing = false;
                this.hideLoader();
                NotificationManager.show('تعذر فتح الميكروفون: ' + (micErr.message || micErr.name), 'error');
                return;
            }

            // ── Join channel after mic is confirmed ready ──
            await instance.agoraClient.join(APP_ID, channel, token, uid);
            instance.joinedChannel = channel;
            
            // ── Publish the audio track ──
            await instance.agoraClient.publish([instance.localTracks.audio]);
            
            this.hideLoader();
            
        } catch (error) {
            console.error("[MediaEngine] Audio WebRTC Error:", error);
            if (instance) instance.isPublishing = false;
            this.hideLoader();
            this.showError("فشل في بدء البث الصوتي. " + (error.message || ""));
        }
    },

    async leaveLiveWebRTC() {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return;

        if (instance.localTracks.audio) { instance.localTracks.audio.close(); instance.localTracks.audio = null; }
        if (instance.localTracks.video) { instance.localTracks.video.close(); instance.localTracks.video = null; }

        if (instance.agoraClient) {
            try {
                instance.agoraClient.removeAllListeners();
                await instance.agoraClient.leave();
            } catch (e) {}
            instance.agoraClient = null;
        }
        instance.joinedChannel = null;
        instance.isPublishing = false;
        // BUG FIX #8: Remove BOTH the student view div AND the instructor preview div
        const liveDiv = document.getElementById('agora-student-live');
        if (liveDiv) liveDiv.remove();
        const localLiveDiv = document.getElementById('agora-local-live');
        if (localLiveDiv) localLiveDiv.remove();
        // Remove autoplay overlay if present
        const autoplayOverlay = document.getElementById('agora-autoplay-overlay');
        if (autoplayOverlay) autoplayOverlay.remove();
    },

    async stopLiveWebRTC(courseId) {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return;

        // ── 1. Trigger Cloud Recording Processing ────────────────────────
        // In production, this would call a Firebase Cloud Function.
        // We mock it here for Phase 4.
        try {
            console.log(`[MediaEngine] Calling backend to process recording for session ${sessionId}...`);
            // Mock delay
            setTimeout(async () => {
                console.log(`[MediaEngine] Backend finished processing recording for session ${sessionId}.`);
                // Simulate updating the session document to "completed" and attaching the video URL
                const { SessionLifecycle, SessionStatus } = await import('../session/SessionLifecycle.js');
                const { LessonSessionRepository } = await import('../../repositories/LessonSessionRepository.js');
                
                await LessonSessionRepository.updateSession(courseId, sessionId, {
                    videoUrl: 'https://example.com/mock-video.mp4',
                    duration: 3600 // mock 1 hour
                });
                await SessionLifecycle.transitionState(courseId, sessionId, SessionStatus.COMPLETED);
                
                NotificationManager.show('✅ تمت معالجة الفيديو بنجاح وأصبح متاحاً للطلاب', 'success');
            }, 5000); // 5 seconds mock processing time
        } catch (err) {
            console.error('[MediaEngine] Error calling recording processor:', err);
        }

        // ── 2. Stop Agora tracks ─────────────────────────────────────────────────
        if (instance.localTracks.audio) {
            instance.localTracks.audio.close();
            instance.localTracks.audio = null;
        }
        if (instance.localTracks.video) {
            instance.localTracks.video.close();
            instance.localTracks.video = null;
        }
        if (instance.agoraClient) {
            try {
                instance.agoraClient.removeAllListeners();
                await instance.agoraClient.leave();
            } catch(e) {}
            instance.agoraClient = null;
        }
        // Reset state flags so instructor can re-broadcast
        instance.isPublishing = false;
        instance.joinedChannel = null;

        const liveDiv = document.getElementById('agora-local-live');
        if (liveDiv) liveDiv.style.display = 'none';

        const btnStartAgora = document.getElementById('btn-start-agora');
        if (btnStartAgora) btnStartAgora.style.display = 'block';
        const btnStopAgora = document.getElementById('btn-stop-agora');
        if (btnStopAgora) btnStopAgora.style.display = 'none';
        // ── 3. (REMOVED) Upload recording - Now handled by Backend ──

        NotificationManager.show('تم إنهاء البث المباشر', 'info');
    },
    
    toggleMic() {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return false;

        if (instance.localTracks.audio) {
            const isMuted = !instance.localTracks.audio.muted;
            instance.localTracks.audio.setMuted(isMuted);
            return isMuted;
        }
        return false;
    },
    
    async switchCamera() {
        const sessionId = SessionManager.getSessionId();
        const instance = this.getInstance(sessionId);
        if (!instance) return;

        if (instance.localTracks.video) {
            const devices = await window.AgoraRTC.getCameras();
            if (devices.length > 1) {
                // Simplified switch, usually we find 'facingMode' but Agora SDK 4.x handles it mostly via setDevice
                const currentId = instance.localTracks.video.getTrackLabel();
                const nextDevice = devices.find(d => d.label !== currentId) || devices[0];
                await instance.localTracks.video.setDevice(nextDevice.deviceId);
            }
        }
    },

    async playRecordedVideo(url) {
        return new Promise((resolve) => {
            const container = this.transitionToContainer('mode-recorded-video');
            container.innerHTML = `
                <video id="recorded-player" controls playsinline preload="metadata" style="width:100%; height:100%; object-fit:contain; background:#000;">
                    <source src="${url}" type="video/mp4">
                    متصفحك لا يدعم تشغيل الفيديو.
                </video>
            `;
            const video = container.querySelector('video');
            
            // Handle loading state via events
            video.addEventListener('canplay', () => resolve());
            video.addEventListener('error', () => {
                this.showError("فشل في تحميل الفيديو المسجل.");
                resolve();
            });
            
            // Timeout fallback
            setTimeout(resolve, 3000); 
        });
    },

    async renderSlides(url) {
        return new Promise((resolve) => {
            const container = this.transitionToContainer('mode-slides');
            const img = new Image();
            img.style.cssText = 'max-width:100%; max-height:100%; object-fit:contain; border-radius: var(--radius-md); box-shadow: 0 10px 25px rgba(0,0,0,0.5);';
            
            img.onload = () => {
                container.innerHTML = '';
                container.appendChild(img);
                resolve();
            };
            
            img.onerror = () => {
                this.showError("فشل في تحميل العرض التقديمي.");
                resolve();
            };
            
            img.src = url;
        });
    },

    async showChannelUI() {
        const container = this.transitionToContainer('mode-channel');
        container.innerHTML = `
            <div style="text-align:center; padding: 2rem;">
                <i class="fas fa-podcast fa-4x" style="color: var(--primary-color); margin-bottom: 1rem;"></i>
                <h3 style="color:#fff; margin-bottom: 0.5rem;">الوضع الصوتي</h3>
                <p style="color:var(--text-muted);">أنت تستمع إلى البث الصوتي فقط.</p>
                <!-- Audio visualizations could go here -->
            </div>
        `;
    }
};

MediaEngine.init();
