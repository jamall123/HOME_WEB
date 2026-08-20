/**
 * WorkspaceUI.js
 * Manages the layout states, tabs, and mobile panels.
 * On mobile: panels slide in/out directly via DOM classes (no state-machine round-trip).
 * On desktop: panels are always visible via CSS grid.
 */

export const WorkspaceUI = {
    elements: {},
    engine: null,

    // Track mobile panel state independently for instant response
    _mobileSidebarOpen: false,
    _mobileChatOpen: false,

    init(engine) {
        this.engine = engine;
        this.elements = {
            workspace:            document.getElementById('workspace'),
            panelCurriculum:      document.getElementById('panel-curriculum'),
            panelChat:            document.getElementById('panel-chat'),
            navToggleCurriculum:  document.getElementById('nav-toggle-curriculum'),
            navToggleChat:        document.getElementById('nav-toggle-chat'),
        };

        this._ensureOverlay();
        this._attachListeners();

        // Sync initial state from engine
        if (this.engine && this.engine.state && this.engine.state.layout) {
            this.updateLayout(this.engine.state.layout);
        }
    },

    /* ── Backdrop overlay (closes panels on outside tap) ─────────────── */
    _ensureOverlay() {
        let overlay = document.getElementById('workspace-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'workspace-overlay';
            overlay.style.cssText = [
                'position:fixed', 'inset:0', 'z-index:9998',
                'background:rgba(0,0,0,0.55)', 'opacity:0',
                'pointer-events:none',
                'transition:opacity 0.25s ease',
            ].join(';');
            document.body.appendChild(overlay);
        }
        overlay.addEventListener('click', () => this._closeAllMobilePanels());
        this._overlay = overlay;
    },

    _showOverlay() {
        if (!this._overlay) return;
        this._overlay.style.pointerEvents = 'auto';
        this._overlay.style.opacity = '1';
    },

    _hideOverlay() {
        if (!this._overlay) return;
        this._overlay.style.pointerEvents = 'none';
        this._overlay.style.opacity = '0';
    },

    /* ── Direct DOM toggle helpers (mobile only) ──────────────────────── */
    _openCurriculumPanel() {
        this._mobileSidebarOpen = true;
        this._mobileChatOpen    = false;

        if (this.elements.panelCurriculum) {
            this.elements.panelCurriculum.classList.add('active-mobile');
        }
        if (this.elements.panelChat) {
            this.elements.panelChat.classList.remove('active-mobile');
        }
        if (this.elements.navToggleCurriculum) {
            this.elements.navToggleCurriculum.classList.add('active');
        }
        if (this.elements.navToggleChat) {
            this.elements.navToggleChat.classList.remove('active');
        }
        this._showOverlay();
    },

    _openChatPanel() {
        this._mobileSidebarOpen = false;
        this._mobileChatOpen    = true;

        if (this.elements.panelChat) {
            this.elements.panelChat.classList.add('active-mobile');
        }
        if (this.elements.panelCurriculum) {
            this.elements.panelCurriculum.classList.remove('active-mobile');
        }
        if (this.elements.navToggleChat) {
            this.elements.navToggleChat.classList.add('active');
        }
        if (this.elements.navToggleCurriculum) {
            this.elements.navToggleCurriculum.classList.remove('active');
        }
        this._showOverlay();
    },

    _closeAllMobilePanels() {
        this._mobileSidebarOpen = false;
        this._mobileChatOpen    = false;

        if (this.elements.panelCurriculum) {
            this.elements.panelCurriculum.classList.remove('active-mobile');
        }
        if (this.elements.panelChat) {
            this.elements.panelChat.classList.remove('active-mobile');
        }
        if (this.elements.navToggleCurriculum) {
            this.elements.navToggleCurriculum.classList.remove('active');
        }
        if (this.elements.navToggleChat) {
            this.elements.navToggleChat.classList.remove('active');
        }
        this._hideOverlay();

        // Keep engine state in sync so desktop transitions also work
        if (this.engine) {
            this.engine.updateState({ layout: { sidebarOpen: false, chatOpen: false } });
        }
    },

    /* ── Event listeners ──────────────────────────────────────────────── */
    _attachListeners() {
        const isMobile = () => window.innerWidth <= 1024;

        // Curriculum toggle button
        if (this.elements.navToggleCurriculum) {
            this.elements.navToggleCurriculum.addEventListener('click', (e) => {
                e.stopPropagation();
                if (isMobile()) {
                    if (this._mobileSidebarOpen) {
                        this._closeAllMobilePanels();
                    } else {
                        this._openCurriculumPanel();
                    }
                } else {
                    // Desktop: go through state machine
                    const current = this.engine.state.layout.sidebarOpen;
                    this.engine.updateState({ layout: { sidebarOpen: !current, chatOpen: this.engine.state.layout.chatOpen } });
                }
            });
        }

        // Chat toggle button
        if (this.elements.navToggleChat) {
            this.elements.navToggleChat.addEventListener('click', (e) => {
                e.stopPropagation();
                if (isMobile()) {
                    if (this._mobileChatOpen) {
                        this._closeAllMobilePanels();
                    } else {
                        this._openChatPanel();
                    }
                } else {
                    // Desktop: go through state machine
                    const current = this.engine.state.layout.chatOpen;
                    this.engine.updateState({ layout: { chatOpen: !current, sidebarOpen: this.engine.state.layout.sidebarOpen } });
                }
            });
        }

        // Close on Escape key
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && isMobile()) {
                this._closeAllMobilePanels();
            }
        });

        // Prevent clicks inside panels from closing overlay (handled by overlay itself)
        [this.elements.panelCurriculum, this.elements.panelChat].forEach(panel => {
            if (panel) panel.addEventListener('click', e => e.stopPropagation());
        });

        // Hide mobile overlay when resizing to desktop, and sync layout state
        window.addEventListener('resize', () => {
            const currentlyMobile = isMobile();
            if (!currentlyMobile && (this._mobileSidebarOpen || this._mobileChatOpen)) {
                this._closeAllMobilePanels();
            }
            // Auto-open sidebars on desktop if they were closed by mobile state
            if (!currentlyMobile && this.engine) {
                const layout = this.engine.state.layout;
                if (!layout.sidebarOpen || !layout.chatOpen) {
                    this.engine.updateState({ layout: { sidebarOpen: true, chatOpen: true } });
                }
            }
        });
    },

    /**
     * Called by RoomRenderer when state.layout changes.
     * On mobile this is a no-op (panels are managed directly above).
     * On desktop it toggles the grid columns.
     * @param {Object} layoutState
     */
    updateLayout(layoutState) {
        const isMobile = window.innerWidth <= 1024;

        if (isMobile) {
            // On mobile let the direct DOM methods handle everything
            return;
        }

        // Desktop grid column toggling: Desktop should ALWAYS have both sidebars open 
        // since toggle buttons are hidden on large screens.
        if (this.elements.panelCurriculum) {
            this.elements.panelCurriculum.classList.remove('d-desktop-none');
            if (this.elements.workspace) this.elements.workspace.classList.remove('hide-curriculum');
        }

        if (this.elements.panelChat) {
            this.elements.panelChat.classList.remove('d-desktop-none');
            if (this.elements.workspace) this.elements.workspace.classList.remove('hide-chat');
        }
        
        if (this.elements.workspace) {
            this.elements.workspace.classList.remove('hide-all');
        }
    }
};
