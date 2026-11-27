import { IntegrityCategory, IntegrityEvent, IntegritySeverity } from '../types';

export type IntegrityEventListener = (event: IntegrityEvent) => void;

export interface IntegrityMonitorOptions {
  deduplicationWindowMs?: number;
  minimumEventDurationMs?: number;
}

/**
 * Interface for optional camera/vision-based integrity monitoring.
 * In this MVP, detections are treated strictly as uncertain signals.
 * Does not create biometric identity profiles or penalize for lighting/disabilities.
 */
export interface CameraIntegrityMonitor {
  start(videoElement: HTMLVideoElement, onSignal: IntegrityEventListener): Promise<boolean>;
  stop(): void;
  getStatus(): { isRunning: boolean; hasPermission: boolean; error?: string };
}

/**
 * Service to monitor browser visibility and focus signals.
 *
 * NOTE: This is an academic integrity risk monitoring system, NOT an automated cheating detector.
 * It does NOT collect keystrokes, clipboard data, browsing history, or third-party app data.
 * Browser events (like tab switching) are logged as observational signals, not proof of cheating.
 */
export class IntegrityMonitoringService {
  private sessionId: string | null = null;
  private isMonitoring = false;
  private listeners: Set<IntegrityEventListener> = new Set();
  private focusWarningListeners: Set<(active: boolean, message: string) => void> = new Set();
  private focusWarningActive = false;
  private focusWarningMessage = '';

  private tabHiddenStartTime: number | null = null;
  private windowBlurStartTime: number | null = null;
  private lastTabHiddenEndTime = 0;
  private returnWarningUntil = 0;
  private returnWarningTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLoggedEvents: Map<IntegrityCategory, number> = new Map();

  private deduplicationWindowMs: number;
  private minimumEventDurationMs: number;

  // Bound event handlers for clean removal
  private handleVisibilityChangeBound: (() => void) | null = null;
  private handleWindowBlurBound: (() => void) | null = null;
  private handleWindowFocusBound: (() => void) | null = null;

  constructor(options?: IntegrityMonitorOptions) {
    this.deduplicationWindowMs = options?.deduplicationWindowMs ?? 1500;
    this.minimumEventDurationMs = options?.minimumEventDurationMs ?? 300;
  }

  /**
   * Subscribe to new integrity signals.
   */
  public addListener(listener: IntegrityEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Subscribe to student-facing focus / tab-switch warning changes.
   */
  public onFocusWarningChange(listener: (warningActive: boolean, message: string) => void): () => void {
    this.focusWarningListeners.add(listener);
    return () => {
      this.focusWarningListeners.delete(listener);
    };
  }

  /**
   * Remove a subscriber.
   */
  public removeListener(listener: IntegrityEventListener): void {
    this.listeners.delete(listener);
  }

  /**
   * Start monitoring browser activity for an active viva session.
   */
  public startMonitoring(sessionId: string, initialListener?: IntegrityEventListener): boolean {
    if (typeof window === 'undefined') {
      return false; // Server-side environment
    }

    if (this.isMonitoring) {
      this.stopMonitoring();
    }

    this.sessionId = sessionId;
    this.isMonitoring = true;
    this.tabHiddenStartTime = null;
    this.windowBlurStartTime = null;
    this.lastTabHiddenEndTime = 0;
    this.returnWarningUntil = 0;
    this.clearReturnWarningTimer();
    this.lastLoggedEvents.clear();

    if (initialListener) {
      this.listeners.add(initialListener);
    }

    // Bind event handlers
    this.handleVisibilityChangeBound = this.handleVisibilityChange.bind(this);
    this.handleWindowBlurBound = this.handleWindowBlur.bind(this);
    this.handleWindowFocusBound = this.handleWindowFocus.bind(this);

    // Register browser listeners
    if (typeof document !== 'undefined' && 'visibilityState' in document) {
      document.addEventListener('visibilitychange', this.handleVisibilityChangeBound);
    }

    window.addEventListener('blur', this.handleWindowBlurBound);
    window.addEventListener('focus', this.handleWindowFocusBound);

    return true;
  }

  /**
   * Stop monitoring and cleanly unregister all event listeners.
   */
  public stopMonitoring(): void {
    if (!this.isMonitoring) return;

    // Check if an event was currently ongoing when viva ended
    const now = Date.now();
    if (this.tabHiddenStartTime) {
      const duration = now - this.tabHiddenStartTime;
      this.emitEvent('TAB_HIDDEN', this.tabHiddenStartTime, duration);
      this.tabHiddenStartTime = null;
    } else if (this.windowBlurStartTime) {
      const duration = now - this.windowBlurStartTime;
      this.emitEvent('WINDOW_BLUR', this.windowBlurStartTime, duration);
      this.windowBlurStartTime = null;
    }

    this.returnWarningUntil = 0;
    this.clearReturnWarningTimer();
    this.setFocusWarning(false, '');

    if (typeof document !== 'undefined' && this.handleVisibilityChangeBound) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChangeBound);
    }

    if (typeof window !== 'undefined') {
      if (this.handleWindowBlurBound) {
        window.removeEventListener('blur', this.handleWindowBlurBound);
      }
      if (this.handleWindowFocusBound) {
        window.removeEventListener('focus', this.handleWindowFocusBound);
      }
    }

    this.handleVisibilityChangeBound = null;
    this.handleWindowBlurBound = null;
    this.handleWindowFocusBound = null;
    this.isMonitoring = false;
    this.sessionId = null;
  }

  /**
   * Determine if monitoring is currently active.
   */
  public isActive(): boolean {
    return this.isMonitoring;
  }

  private clearReturnWarningTimer(): void {
    if (this.returnWarningTimer) {
      clearTimeout(this.returnWarningTimer);
      this.returnWarningTimer = null;
    }
  }

  private scheduleFocusWarningClear(delayMs = 6000): void {
    this.clearReturnWarningTimer();
    this.returnWarningUntil = Date.now() + delayMs;
    this.returnWarningTimer = setTimeout(() => {
      this.returnWarningTimer = null;
      this.returnWarningUntil = 0;
      if (this.isMonitoring && !this.tabHiddenStartTime && !this.windowBlurStartTime) {
        this.setFocusWarning(false, '');
      }
    }, delayMs);
  }

  /**
   * Set and broadcast focus warning to subscribers.
   */
  private setFocusWarning(active: boolean, message: string): void {
    if (this.focusWarningActive !== active || this.focusWarningMessage !== message) {
      this.focusWarningActive = active;
      this.focusWarningMessage = message;
      this.focusWarningListeners.forEach(listener => {
        try {
          listener(active, message);
        } catch (err) {
          console.error('[IntegrityService] Error in focus warning listener:', err);
        }
      });
    }
  }

  /**
   * Handle document visibility change (tab hidden vs tab visible).
   */
  private handleVisibilityChange(): void {
    if (!this.isMonitoring || typeof document === 'undefined') return;

    const now = Date.now();
    if (document.hidden) {
      // Tab became hidden (switched to another tab or minimized)
      this.clearReturnWarningTimer();
      this.returnWarningUntil = 0;
      this.tabHiddenStartTime = now;
      // Overlapping blur that fired just prior to tab hiding is superseded by tab hidden
      this.windowBlurStartTime = null;
      this.setFocusWarning(true, 'Viva window is not active. Please return to the viva window.');
    } else {
      // Tab became visible again (student returned to the viva)
      if (this.tabHiddenStartTime) {
        const duration = now - this.tabHiddenStartTime;
        const startTime = this.tabHiddenStartTime;
        this.tabHiddenStartTime = null;
        this.lastTabHiddenEndTime = now;

        if (duration >= this.minimumEventDurationMs) {
          this.emitEvent('TAB_HIDDEN', startTime, duration);
          // Display visible warning when the student returns after switching away; remains visible for 6 seconds
          this.setFocusWarning(
            true,
            `Tab switch detected: You were away from the viva tab for ${(duration / 1000).toFixed(1)}s. Observational signal recorded.`
          );
          this.scheduleFocusWarningClear(6000);
        } else {
          if (Date.now() >= this.returnWarningUntil) {
            this.setFocusWarning(false, '');
          }
        }
      } else {
        if (Date.now() >= this.returnWarningUntil) {
          this.setFocusWarning(false, '');
        }
      }
      // Overlapping listener deduplication: If blur was also recorded during this tab hide, clear it
      this.windowBlurStartTime = null;
    }
  }

  /**
   * Handle window blur (user clicked outside browser window or switched app).
   */
  private handleWindowBlur(): void {
    if (!this.isMonitoring) return;

    // If tab visibility change already captured this, avoid duplicate start
    if (this.tabHiddenStartTime || (typeof document !== 'undefined' && document.hidden)) return;

    // If a tab switch return warning is currently displaying within its 6-second window, preserve it
    if (Date.now() < this.returnWarningUntil) {
      this.windowBlurStartTime = Date.now();
      return;
    }

    this.clearReturnWarningTimer();
    this.windowBlurStartTime = Date.now();
    this.setFocusWarning(true, 'Viva window lost focus. Please keep this window active during your viva.');
  }

  /**
   * Handle window focus (user returned focus to browser window).
   */
  private handleWindowFocus(): void {
    if (!this.isMonitoring) return;

    const now = Date.now();

    // If a return warning is currently within its 6-second locked window, do NOT clear or override it
    if (now < this.returnWarningUntil) {
      this.windowBlurStartTime = null;
      return;
    }

    // If tab visibility change just fired or document is still hidden, suppress duplicate window blur
    if (
      (typeof document !== 'undefined' && document.hidden) ||
      now - this.lastTabHiddenEndTime < this.deduplicationWindowMs
    ) {
      this.windowBlurStartTime = null;
      if (!this.returnWarningTimer && now >= this.returnWarningUntil) {
        this.setFocusWarning(false, '');
      }
      return;
    }

    if (this.windowBlurStartTime) {
      const duration = now - this.windowBlurStartTime;
      const startTime = this.windowBlurStartTime;
      this.windowBlurStartTime = null;

      // If document was also hidden recently, tab visibility takes precedence
      const lastTabHiddenTime = this.lastLoggedEvents.get('TAB_HIDDEN') || 0;
      if (now - lastTabHiddenTime >= this.deduplicationWindowMs) {
        if (duration >= this.minimumEventDurationMs) {
          this.emitEvent('WINDOW_BLUR', startTime, duration);
          // Display visible warning when the student returns after switching away; remains visible for 6 seconds
          this.setFocusWarning(
            true,
            `Window focus lost: You were away from the viva window for ${(duration / 1000).toFixed(1)}s. Observational signal recorded.`
          );
          this.scheduleFocusWarningClear(6000);
          return;
        }
      }
    }

    if (!this.returnWarningTimer && now >= this.returnWarningUntil) {
      this.setFocusWarning(false, '');
    }
  }

  /**
   * Calculate severity based on duration and context without being accusatory.
   */
  private calculateSeverity(category: IntegrityCategory, durationMs: number): IntegritySeverity {
    if (category === 'TAB_HIDDEN') {
      if (durationMs > 25000) return 'HIGH';
      if (durationMs > 8000) return 'MEDIUM';
      return 'LOW';
    }

    if (category === 'WINDOW_BLUR') {
      if (durationMs > 30000) return 'HIGH';
      if (durationMs > 10000) return 'MEDIUM';
      return 'LOW';
    }

    if (category === 'FACE_NOT_DETECTED' || category === 'MULTIPLE_FACES_DETECTED') {
      if (durationMs > 15000) return 'MEDIUM';
      return 'LOW';
    }

    return 'LOW';
  }

  /**
   * Emit an integrity risk event to all subscribers if not duplicate.
   */
  public emitEvent(
    category: IntegrityCategory,
    timestamp: number,
    durationMs?: number,
    customDescription?: string,
    customEvidence?: string
  ): IntegrityEvent | null {
    if (!this.sessionId) return null;

    const now = Date.now();
    const lastTime = this.lastLoggedEvents.get(category);

    // Deduplication check within threshold
    if (lastTime && now - lastTime < this.deduplicationWindowMs) {
      return null;
    }

    this.lastLoggedEvents.set(category, now);

    const duration = durationMs ?? 0;
    const durationSec = (duration / 1000).toFixed(1);
    const severity = this.calculateSeverity(category, duration);

    let description = customDescription;
    let evidence = customEvidence;

    if (!description) {
      switch (category) {
        case 'TAB_HIDDEN':
          description = 'Browser tab was in background / not visible.';
          evidence = `Tab hidden duration: ${durationSec}s. Event triggered upon returning to tab.`;
          break;
        case 'WINDOW_BLUR':
          description = 'Browser window lost focus (potential application switch).';
          evidence = `Window unfocused duration: ${durationSec}s.`;
          break;
        case 'FACE_NOT_DETECTED':
          description = 'No face detected in camera view for 5+ seconds.';
          evidence = `Continuous absence duration: ${durationSec}s. Observational signal recorded for faculty review; non-punitive.`;
          break;
        case 'MULTIPLE_FACES_DETECTED':
          description = 'Multiple faces detected in camera view for 3+ seconds.';
          evidence = `Continuous multiple-face duration: ${durationSec}s. Observational signal recorded for faculty review; non-punitive.`;
          break;
        case 'MULTIPLE_SPEAKERS':
          description = 'Multiple vocal patterns flagged in audio stream.';
          evidence = customEvidence || 'Signal flagged for faculty auditory review.';
          break;
        case 'POSSIBLE_EXTERNAL_ASSISTANCE':
          description = 'Observed telemetry indicates possible external assistance.';
          evidence = customEvidence || 'Flagged for faculty inspection.';
          break;
        case 'MANUAL_FACULTY_FLAG':
          description = 'Manual flag added by faculty reviewer.';
          evidence = customEvidence || 'Faculty notation.';
          break;
      }
    }

    const event: IntegrityEvent = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `event-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      sessionId: this.sessionId,
      timestamp,
      category,
      severity,
      description: description || 'Integrity signal recorded.',
      evidence,
      durationMs: duration > 0 ? duration : undefined,
      reviewed: false,
    };

    // Notify listeners
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('[IntegrityService] Error in listener callback:', err);
      }
    });

    return event;
  }
}

/**
 * Singleton instance of IntegrityMonitoringService.
 */
export const integrityService = new IntegrityMonitoringService();
