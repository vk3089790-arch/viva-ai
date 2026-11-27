/**
 * Face Detection & Visibility Monitoring Service
 *
 * Uses MediaPipe Tasks Vision FaceDetector as the primary model.
 * Falls back to native W3C Shape Detection API, then explicit UNSUPPORTED.
 *
 * Asset locations (locally served from /public/mediapipe/):
 *  - wasm:  /mediapipe/vision_wasm_internal.js  (+ .wasm sidecar)
 *  - model: /mediapipe/blaze_face_short_range.tflite
 *
 * Academic Integrity Guidelines:
 *   - Never automatically reduces academic scores.
 *   - Distinguishes 0, 1, and >1 faces with grace-period debounce.
 *   - If no validated model is available, explicitly marks as UNSUPPORTED.
 *   - No skin-tone, pixel-luminance, or color heuristics.
 */

export interface RawFaceCandidate {
  id?: string;
  score: number;
  confidence?: number;
  status?: 'VALID' | 'REJECTED';
  filterStatus?: 'VALID' | 'REJECTED';
  rejectionReason?: 'LOW_CONFIDENCE' | 'BELOW_MIN_DIMENSION' | 'BELOW_MIN_AREA' | 'DUPLICATE_NMS' | null;
  source?: 'FULL_FRAME' | 'ROI_FALLBACK';
  box?: { originX: number; originY: number; width: number; height: number };
}

export interface FaceDetectionDiagnostics {
  frameWidth: number;
  frameHeight: number;
  rawDetectionCount: number;
  passedConfidenceCount?: number;
  passedSizeCount?: number;
  filteredCandidateCount: number;
  finalDistinctFaceCount: number;
  confidences: number[];
  rejectionReasons?: Record<string, number>;
  candidates?: RawFaceCandidate[];
  detectorError?: string | null;
  method: 'MEDIAPIPE' | 'SHAPE_DETECTION_API' | 'CUSTOM_MODEL' | 'UNSUPPORTED';
  modelAsset?: string;
  timestamp: number;
}

export interface FaceDetectionResult {
  detected: boolean;
  faceCount: number;
  confidence?: number;
  method: 'MEDIAPIPE' | 'SHAPE_DETECTION_API' | 'CUSTOM_MODEL' | 'UNSUPPORTED';
  timestamp: number;
  rawDetectionsCount?: number;
  diagnostics?: FaceDetectionDiagnostics;
}

export type FaceVisibilityWarningListener = (warningActive: boolean, message: string) => void;
export type FaceAbsenceEventListener = (durationMs: number) => void;
export type MultipleFacesEventListener = (durationMs: number, count: number) => void;

export interface ParsedFaceDetection {
  score: number;
  box?: { originX: number; originY: number; width: number; height: number };
}

/**
 * Robust Non-Maximum Suppression (NMS) comparison between two bounding boxes.
 * Returns true if boxA and boxB represent the SAME physical face (duplicate detection).
 * Returns false if boxA and boxB represent two distinct individuals (e.g. background face behind student).
 */
export function isDuplicateFaceDetection(
  boxA: { originX: number; originY: number; width: number; height: number },
  boxB: { originX: number; originY: number; width: number; height: number }
): boolean {
  const x1 = Math.max(boxA.originX, boxB.originX);
  const y1 = Math.max(boxA.originY, boxB.originY);
  const x2 = Math.min(boxA.originX + boxA.width, boxB.originX + boxB.width);
  const y2 = Math.min(boxA.originY + boxA.height, boxB.originY + boxB.height);

  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const intersection = interW * interH;
  const areaA = boxA.width * boxA.height;
  const areaB = boxB.width * boxB.height;
  const union = areaA + areaB - intersection;
  const iou = union > 0 ? intersection / union : 0;

  // High overlap indicates duplicate detection anchors for the same face
  const maxArea = Math.max(areaA, areaB);
  const minArea = Math.min(areaA, areaB);
  const areaRatio = minArea > 0 ? maxArea / minArea : 1;

  // High overlap only indicates duplicate detection if the scales are similar (same physical face)
  if (iou >= 0.45 && areaRatio < 2.5) {
    return true;
  }

  // Check for nested sub-box of the same face (e.g. anchor sub-box inside face box)
  const containmentRatio = minArea > 0 ? intersection / minArea : 0;

  if (containmentRatio >= 0.85 && areaRatio < 2.5) {
    const cAX = boxA.originX + boxA.width / 2;
    const cAY = boxA.originY + boxA.height / 2;
    const cBX = boxB.originX + boxB.width / 2;
    const cBY = boxB.originY + boxB.height / 2;
    const centerDist = Math.hypot(cAX - cBX, cAY - cBY);
    const minDim = Math.min(boxA.width, boxA.height, boxB.width, boxB.height);

    // If the centers are close (within 35% of the smaller box size), it's a nested sub-box
    if (centerDist <= 0.35 * minDim) {
      return true;
    }
  }

  return false;
}

/**
 * Cluster raw face detections into distinct individuals with duplicate diagnostic tracking.
 * Separates distinct faces from suppressed duplicate anchor boxes.
 */
export function clusterFaceDetectionsWithDiagnostics<T extends ParsedFaceDetection>(candidates: T[]): {
  distinct: T[];
  duplicates: T[];
} {
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const distinct: T[] = [];
  const duplicates: T[] = [];

  for (const candidate of sorted) {
    if (!candidate.box) {
      distinct.push(candidate);
      continue;
    }

    const isDuplicate = distinct.some(existing => {
      if (!existing.box) return false;
      return isDuplicateFaceDetection(candidate.box!, existing.box);
    });

    if (isDuplicate) {
      duplicates.push(candidate);
    } else {
      distinct.push(candidate);
    }
  }

  return { distinct, duplicates };
}

/**
 * Cluster raw face detections into distinct individuals.
 * Keeps the highest confidence candidate and filters out duplicate anchor boxes.
 */
export function clusterFaceDetections<T extends ParsedFaceDetection>(candidates: T[]): T[] {
  return clusterFaceDetectionsWithDiagnostics(candidates).distinct;
}

export interface FilterAndClusterResult<T extends ParsedFaceDetection> {
  rawCandidates: RawFaceCandidate[];
  passedCandidates: RawFaceCandidate[];
  distinctFaces: T[];
  duplicates: T[];
  rejections: {
    LOW_CONFIDENCE: number;
    BELOW_MIN_DIMENSION: number;
    BELOW_MIN_AREA: number;
    DUPLICATE_NMS: number;
  };
}

/**
 * Executes the complete detection filtering pipeline:
 * Stage 1: Confidence filtering (minConfidence)
 * Stage 2: Dimension & Area filtering (minDimension 10px, minArea 0.025% frame)
 * Stage 3: Duplicate NMS clustering
 */
export function filterAndClusterDetections<T extends ParsedFaceDetection>(
  candidates: T[],
  frameWidth = 1280,
  frameHeight = 720,
  minConfidence = 0.40
): FilterAndClusterResult<T> {
  const frameArea = frameWidth * frameHeight;
  const minArea = Math.min(150, frameArea * 0.0004);

  const rejections = {
    LOW_CONFIDENCE: 0,
    BELOW_MIN_DIMENSION: 0,
    BELOW_MIN_AREA: 0,
    DUPLICATE_NMS: 0,
  };

  const rawCandidates: RawFaceCandidate[] = candidates.map((c, i) => ({
    id: `cand-${i}`,
    score: c.score,
    confidence: c.score,
    box: c.box,
    status: 'VALID' as const,
    filterStatus: 'VALID' as const,
    rejectionReason: null,
    source: 'FULL_FRAME' as const,
  }));

  const validParsed: T[] = [];
  const passedCandidates: RawFaceCandidate[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const rawMeta = rawCandidates[i];

    if (candidate.score < minConfidence) {
      rawMeta.status = 'REJECTED';
      rawMeta.filterStatus = 'REJECTED';
      rawMeta.rejectionReason = 'LOW_CONFIDENCE';
      rejections.LOW_CONFIDENCE++;
      continue;
    }

    if (candidate.box) {
      if (candidate.box.width < 14 || candidate.box.height < 14) {
        rawMeta.status = 'REJECTED';
        rawMeta.filterStatus = 'REJECTED';
        rawMeta.rejectionReason = 'BELOW_MIN_DIMENSION';
        rejections.BELOW_MIN_DIMENSION++;
        continue;
      }
      const area = candidate.box.width * candidate.box.height;
      if (area < minArea) {
        rawMeta.status = 'REJECTED';
        rawMeta.filterStatus = 'REJECTED';
        rawMeta.rejectionReason = 'BELOW_MIN_AREA';
        rejections.BELOW_MIN_AREA++;
        continue;
      }
    }

    rawMeta.status = 'VALID';
    rawMeta.filterStatus = 'VALID';
    passedCandidates.push(rawMeta);
    validParsed.push(candidate);
  }

  const { distinct: distinctFaces, duplicates } = clusterFaceDetectionsWithDiagnostics(validParsed);

  for (const dup of duplicates) {
    const matched = rawCandidates.find(r => r.score === dup.score && r.box?.originX === dup.box?.originX);
    if (matched) {
      matched.status = 'REJECTED';
      matched.filterStatus = 'REJECTED';
      matched.rejectionReason = 'DUPLICATE_NMS';
    }
    rejections.DUPLICATE_NMS++;
  }

  return {
    rawCandidates,
    passedCandidates,
    distinctFaces,
    duplicates,
    rejections,
  };
}

/** Minimal interface the service requires from a MediaPipe FaceDetector instance */
interface MediaPipeFaceDetector {
  detectForVideo(video: HTMLVideoElement, timestamp: number, options?: { regionOfInterest?: { left: number; top: number; right: number; bottom: number } }): {
    detections: Array<{
      categories?: Array<{ score?: number; categoryName?: string }>;
      boundingBox?: { originX: number; originY: number; width: number; height: number };
    }>;
  };
  close(): void;
}

type ModelLoadState = 'IDLE' | 'LOADING' | 'READY' | 'FAILED';

export class FaceDetectionService {
  private videoElement: HTMLVideoElement | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private nativeDetector: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private customDetector: any = null;
  private mediaPipeDetector: MediaPipeFaceDetector | null = null;
  private modelLoadState: ModelLoadState = 'IDLE';
  private modelLoadError: string | null = null;
  private activeModelName: string = '';

  private isRunning = false;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;

  // Face absence tracking (0 faces)
  private absenceStartTime: number | null = null;
  private continuousAbsenceThresholdMs = 5000;
  private absenceEventEmitted = false;

  // Multiple faces tracking (> 1 faces)
  private multipleStartTime: number | null = null;
  private lastMultipleDetectedAt: number | null = null;
  private continuousMultipleThresholdMs = 3000;
  private multipleEventEmitted = false;
  private lastVideoTimestamp = 0;
  private lastPauseStartTime: number | null = null;

  private warningActive = false;
  private currentWarningMessage = '';

  private lastDetectionResult: FaceDetectionResult | null = null;
  private resultListeners: Set<(result: FaceDetectionResult) => void> = new Set();
  private warningListeners: Set<FaceVisibilityWarningListener> = new Set();
  private absenceEventListeners: Set<FaceAbsenceEventListener> = new Set();
  private multipleFaceEventListeners: Set<MultipleFacesEventListener> = new Set();

  constructor() {
    this.initNativeDetector();
  }

  private initNativeDetector(): void {
    if (typeof window !== 'undefined' && 'FaceDetector' in window) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        this.nativeDetector = new (window as any).FaceDetector({ fastMode: true, maxDetectedFaces: 5 });
      } catch (err) {
        console.warn('[FaceDetectionService] Shape Detection API initialization error:', err);
        this.nativeDetector = null;
      }
    }
  }

  /**
   * Public helper to cluster detections for unit and regression testing.
   */
  public clusterDetections<T extends ParsedFaceDetection>(candidates: T[]): T[] {
    return clusterFaceDetections(candidates);
  }

  public static readonly TARGET_MODEL_NAME = 'blaze_face_full_range.tflite';
  public static readonly FALLBACK_MODEL_NAME = 'blaze_face_short_range.tflite';

  /**
   * Returns the name of the currently active MediaPipe model.
   * Defaults to TARGET_MODEL_NAME prior to model load.
   */
  public getActiveModelName(): string {
    return this.activeModelName || FaceDetectionService.TARGET_MODEL_NAME;
  }

  /**
   * Load MediaPipe FaceDetector asynchronously.
   * Priority:
   *  1. blaze_face_full_range.tflite (192x192 tensor, anchors calibrated for up to 5 meters / distant background faces)
   *  2. blaze_face_short_range.tflite (128x128 tensor, fallback for closer range)
   * Uses locally served wasm+model assets from /public/mediapipe/ to avoid CDN failure.
   */
  public async loadMediaPipeModel(): Promise<boolean> {
    if (this.mediaPipeDetector) return true;
    if (this.modelLoadState === 'LOADING') return false;
    if (this.modelLoadState === 'FAILED') return false;
    if (typeof window === 'undefined') return false;

    this.modelLoadState = 'LOADING';
    this.modelLoadError = null;

    try {
      const { FilesetResolver, FaceDetector } = await import('@mediapipe/tasks-vision');

      const wasmFileset = await FilesetResolver.forVisionTasks(
        // Local path – assets copied to /public/mediapipe during build/setup
        '/mediapipe'
      );

      const modelCandidates = [
        { path: '/mediapipe/blaze_face_full_range.tflite', name: 'BlazeFace Full-Range' },
        { path: '/mediapipe/blaze_face_short_range.tflite', name: 'BlazeFace Short-Range' },
      ];

      let detector = null;
      let loadedModelName = '';

      for (const candidate of modelCandidates) {
        try {
          detector = await FaceDetector.createFromOptions(wasmFileset, {
            baseOptions: {
              modelAssetPath: candidate.path,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            minDetectionConfidence: 0.25,
            minSuppressionThreshold: 0.3,
          });
          loadedModelName = candidate.name;
          console.log(`[FaceDetectionService] Loaded ${candidate.name} with GPU delegate.`);
          break;
        } catch (gpuErr) {
          console.warn(`[FaceDetectionService] GPU delegate failed for ${candidate.name}, trying CPU:`, gpuErr);
          try {
            detector = await FaceDetector.createFromOptions(wasmFileset, {
              baseOptions: {
                modelAssetPath: candidate.path,
                delegate: 'CPU',
              },
              runningMode: 'VIDEO',
              minDetectionConfidence: 0.25,
              minSuppressionThreshold: 0.3,
            });
            loadedModelName = candidate.name;
            console.log(`[FaceDetectionService] Loaded ${candidate.name} with CPU delegate.`);
            break;
          } catch (cpuErr) {
            console.warn(`[FaceDetectionService] Failed to load ${candidate.name}:`, cpuErr);
          }
        }
      }

      if (!detector) {
        throw new Error('Could not load any MediaPipe FaceDetector model (tried full-range and short-range).');
      }

      this.mediaPipeDetector = detector as unknown as MediaPipeFaceDetector;
      this.activeModelName = loadedModelName;
      this.modelLoadState = 'READY';
      console.log(`[FaceDetectionService] MediaPipe FaceDetector ready using ${loadedModelName}.`);
      return true;
    } catch (err) {
      this.modelLoadState = 'FAILED';
      this.modelLoadError = err instanceof Error ? err.message : String(err);
      console.warn('[FaceDetectionService] MediaPipe model load failed:', err);
      return false;
    }
  }

  public getModelLoadState(): ModelLoadState {
    return this.modelLoadState;
  }

  public getModelLoadError(): string | null {
    return this.modelLoadError;
  }

  /**
   * True if any real ML detection model is available (MediaPipe, custom, or native Shape API).
   */
  public isModelSupported(): boolean {
    return this.mediaPipeDetector !== null || this.nativeDetector !== null || this.customDetector !== null;
  }

  public isSupported(): boolean {
    return this.isModelSupported();
  }

  /**
   * Inject a validated detector model for testing or custom inference.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public setCustomDetector(detector: any): void {
    this.customDetector = detector;
  }

  public getRecommendedDependency(): { name: string; size: string; command: string; reason: string } {
    return {
      name: '@mediapipe/tasks-vision',
      size: '~224 KB model + wasm bundle',
      command: 'npm install @mediapipe/tasks-vision',
      reason: 'MediaPipe BlazeFace Short Range model for real-time client-side face detection.'
    };
  }

  public onWarningChange(listener: FaceVisibilityWarningListener): () => void {
    this.warningListeners.add(listener);
    return () => this.warningListeners.delete(listener);
  }

  public onAbsenceEvent(listener: FaceAbsenceEventListener): () => void {
    this.absenceEventListeners.add(listener);
    return () => this.absenceEventListeners.delete(listener);
  }

  public onMultipleFacesEvent(listener: MultipleFacesEventListener): () => void {
    this.multipleFaceEventListeners.add(listener);
    return () => this.multipleFaceEventListeners.delete(listener);
  }

  public onDetectionResult(listener: (result: FaceDetectionResult) => void): () => void {
    this.resultListeners.add(listener);
    return () => this.resultListeners.delete(listener);
  }

  public getLastDetectionResult(): FaceDetectionResult | null {
    return this.lastDetectionResult;
  }

  public getDetectorStatus(): {
    isRunning: boolean;
    isModelSupported: boolean;
    modelLoadState: ModelLoadState;
    modelLoadError: string | null;
    activeModelName: string;
    warningActive: boolean;
    warningMessage: string;
    lastResult: FaceDetectionResult | null;
  } {
    return {
      isRunning: this.isRunning,
      isModelSupported: this.isModelSupported(),
      modelLoadState: this.modelLoadState,
      modelLoadError: this.modelLoadError,
      activeModelName: this.activeModelName,
      warningActive: this.warningActive,
      warningMessage: this.currentWarningMessage,
      lastResult: this.lastDetectionResult,
    };
  }

  private notifyResultListeners(result: FaceDetectionResult): void {
    this.lastDetectionResult = result;
    this.resultListeners.forEach(listener => {
      try {
        listener(result);
      } catch (err) {
        console.error('[FaceDetectionService] Error in result listener:', err);
      }
    });
  }

  public start(video: HTMLVideoElement): boolean {
    if (typeof window === 'undefined') return false;
    this.stop();

    this.videoElement = video;
    this.isRunning = true;
    this.absenceStartTime = null;
    this.multipleStartTime = null;
    this.absenceEventEmitted = false;
    this.multipleEventEmitted = false;
    this.warningActive = false;
    this.lastPauseStartTime = null;

    // Run face detection check every 500ms (2 Hz – reasonable CPU load)
    this.intervalTimer = setInterval(() => {
      this.tick();
    }, 500);

    return true;
  }

  public stop(): void {
    this.isRunning = false;
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
    this.videoElement = null;
    this.setWarning(false, '');
    this.absenceStartTime = null;
    this.multipleStartTime = null;
    this.lastMultipleDetectedAt = null;
    this.absenceEventEmitted = false;
    this.multipleEventEmitted = false;
    this.lastPauseStartTime = null;
    this.lastDetectionResult = null;

    // Explicitly notify listeners of the offline/inactive state
    const offlineResult: FaceDetectionResult = {
      detected: false,
      faceCount: -1,
      method: 'UNSUPPORTED',
      timestamp: Date.now()
    };
    this.resultListeners.forEach(listener => {
      try {
        listener(offlineResult);
      } catch (err) {
        console.error('[FaceDetectionService] Error notifying result listener on stop:', err);
      }
    });
  }

  public async detectFrame(video: HTMLVideoElement): Promise<FaceDetectionResult> {
    const timestamp = Date.now();

    if (
      !video ||
      video.readyState < 2 ||
      video.paused ||
      video.ended ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      const unsupported: FaceDetectionResult = { detected: false, faceCount: -1, method: 'UNSUPPORTED', timestamp };
      this.notifyResultListeners(unsupported);
      return unsupported;
    }

    const stream = video.srcObject as MediaStream | null;
    if (stream && typeof stream.getVideoTracks === 'function') {
      const tracks = stream.getVideoTracks();
      const activeTrack = tracks.find(t => t.readyState === 'live' && t.enabled);
      if (!activeTrack) {
        const unsupported: FaceDetectionResult = { detected: false, faceCount: -1, method: 'UNSUPPORTED', timestamp };
        this.notifyResultListeners(unsupported);
        return unsupported;
      }
    }

    // 1. Try injected custom model (for test harnesses)
    if (this.customDetector) {
      try {
        const result = await this.customDetector.detect(video);
        const count = Array.isArray(result) ? result.length : (typeof result === 'number' ? result : (result?.faceCount ?? 0));
        const res: FaceDetectionResult = {
          detected: count > 0,
          faceCount: count,
          confidence: 0.95,
          method: 'CUSTOM_MODEL',
          timestamp
        };
        this.notifyResultListeners(res);
        return res;
      } catch (err) {
        console.warn('[FaceDetectionService] Custom detector error:', err);
      }
    }

    // 2. Try MediaPipe FaceDetector (primary real ML model)
    if (this.mediaPipeDetector) {
      try {
        let frameTimestamp = (typeof performance !== 'undefined' && performance.now) ? performance.now() : timestamp;
        if (frameTimestamp <= this.lastVideoTimestamp) {
          frameTimestamp = this.lastVideoTimestamp + 1;
        }
        this.lastVideoTimestamp = frameTimestamp;

        const result = this.mediaPipeDetector.detectForVideo(video, frameTimestamp);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rawDetections: any[] = (result && Array.isArray(result.detections)) ? result.detections : [];

        // Parse initial full-frame MediaPipe detections
        const rawCandidates: RawFaceCandidate[] = rawDetections.map((d, index) => {
          let score = 0.8;
          if (Array.isArray(d.categories) && d.categories.length > 0) {
            const firstCat = d.categories[0];
            if (typeof firstCat?.score === 'number') {
              score = firstCat.score;
            }
          }
          const box = d.boundingBox ? {
            originX: Math.round(d.boundingBox.originX ?? 0),
            originY: Math.round(d.boundingBox.originY ?? 0),
            width: Math.round(d.boundingBox.width ?? 0),
            height: Math.round(d.boundingBox.height ?? 0)
          } : undefined;
          return {
            id: `raw-${index}`,
            score,
            box,
            status: 'VALID' as const,
            rejectionReason: null,
            source: 'FULL_FRAME' as const
          };
        });

        // Controlled ROI / Cropped-frame fallback:
        // If only 1 face was detected in full-frame and it is a large foreground face (student),
        // inspect the upper background region to ensure a smaller distant face is not missed.
        if (rawCandidates.length === 1 && rawCandidates[0].box && video.videoWidth > 0 && video.videoHeight > 0) {
          const fgBox = rawCandidates[0].box;
          const isForeground = fgBox.width >= video.videoWidth * 0.18 || fgBox.height >= video.videoHeight * 0.22;
          if (isForeground) {
            try {
              const bgTimestamp = frameTimestamp + 0.1;
              const bgResult = this.mediaPipeDetector.detectForVideo(video, bgTimestamp, {
                regionOfInterest: { left: 0.02, top: 0.02, right: 0.98, bottom: 0.85 }
              });
              if (bgResult && Array.isArray(bgResult.detections)) {
                for (let i = 0; i < bgResult.detections.length; i++) {
                  const bd = bgResult.detections[i];
                  let bScore = 0.8;
                  if (Array.isArray(bd.categories) && bd.categories.length > 0) {
                    const firstCat = bd.categories[0];
                    if (typeof firstCat?.score === 'number') {
                      bScore = firstCat.score;
                    }
                  }
                  const bBox = bd.boundingBox ? {
                    originX: Math.round(bd.boundingBox.originX ?? 0),
                    originY: Math.round(bd.boundingBox.originY ?? 0),
                    width: Math.round(bd.boundingBox.width ?? 0),
                    height: Math.round(bd.boundingBox.height ?? 0)
                  } : undefined;

                  // Only add if not duplicating the already-found foreground face
                  if (bBox && !isDuplicateFaceDetection(bBox, fgBox)) {
                    rawCandidates.push({
                      id: `roi-${i}`,
                      score: bScore,
                      box: bBox,
                      status: 'VALID',
                      rejectionReason: null,
                      source: 'ROI_FALLBACK'
                    });
                  }
                }
              }
            } catch {
              // Gracefully continue with full-frame detections if regionOfInterest is not supported by environment
            }
          }
        }

        const rawCount = rawCandidates.length;

        // Stage 1 & 2: Confidence & Dimension Filtering with per-candidate diagnostic attribution
        const minConfidence = 0.40;
        const frameArea = (video.videoWidth > 0 && video.videoHeight > 0) ? (video.videoWidth * video.videoHeight) : (640 * 480);
        const minArea = Math.min(150, frameArea * 0.0004);

        let passedConfidenceCount = 0;
        let passedSizeCount = 0;
        const rejectionReasons: Record<string, number> = {
          LOW_CONFIDENCE: 0,
          BELOW_MIN_DIMENSION: 0,
          BELOW_MIN_AREA: 0,
          DUPLICATE_NMS: 0,
        };

        const validCandidates: RawFaceCandidate[] = [];

        for (const candidate of rawCandidates) {
          if (candidate.score < minConfidence) {
            candidate.status = 'REJECTED';
            candidate.rejectionReason = 'LOW_CONFIDENCE';
            rejectionReasons.LOW_CONFIDENCE++;
            continue;
          }
          passedConfidenceCount++;

          if (candidate.box) {
            if (candidate.box.width < 14 || candidate.box.height < 14) {
              candidate.status = 'REJECTED';
              candidate.rejectionReason = 'BELOW_MIN_DIMENSION';
              rejectionReasons.BELOW_MIN_DIMENSION++;
              continue;
            }
            const area = candidate.box.width * candidate.box.height;
            if (area < minArea) {
              candidate.status = 'REJECTED';
              candidate.rejectionReason = 'BELOW_MIN_AREA';
              rejectionReasons.BELOW_MIN_AREA++;
              continue;
            }
          }
          passedSizeCount++;
          candidate.status = 'VALID';
          validCandidates.push(candidate);
        }

        // Stage 3: Non-Maximum Suppression / Cluster overlapping boxes belonging to the same physical face
        const { distinct: clusteredFaces, duplicates } = clusterFaceDetectionsWithDiagnostics(validCandidates);
        for (const dup of duplicates) {
          dup.status = 'REJECTED';
          dup.rejectionReason = 'DUPLICATE_NMS';
          rejectionReasons.DUPLICATE_NMS++;
        }

        const count = clusteredFaces.length;
        const highestConfidence = count > 0 ? Math.max(...clusteredFaces.map(f => f.score)) : 0;

        // Privacy-safe diagnostic metadata (no frames, images, or video stored)
        const diagnostics: FaceDetectionDiagnostics = {
          frameWidth: video.videoWidth,
          frameHeight: video.videoHeight,
          rawDetectionCount: rawCount,
          passedConfidenceCount,
          passedSizeCount,
          filteredCandidateCount: validCandidates.length,
          finalDistinctFaceCount: count,
          confidences: clusteredFaces.map(f => Number(f.score.toFixed(3))),
          rejectionReasons,
          candidates: rawCandidates.map(c => ({
            id: c.id,
            score: Number(c.score.toFixed(3)),
            box: c.box,
            status: c.status,
            rejectionReason: c.rejectionReason,
            source: c.source
          })),
          detectorError: null,
          method: 'MEDIAPIPE',
          modelAsset: this.activeModelName,
          timestamp,
        };
        console.log('[FACE_DIAGNOSTICS]', JSON.stringify(diagnostics));

        const res: FaceDetectionResult = {
          detected: count > 0,
          faceCount: count,
          confidence: highestConfidence,
          method: 'MEDIAPIPE',
          timestamp,
          rawDetectionsCount: rawCount,
          diagnostics,
        };
        this.notifyResultListeners(res);
        return res;
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        console.warn('[FaceDetectionService] MediaPipe detection error:', errorMsg);
        const errDiagnostics: FaceDetectionDiagnostics = {
          frameWidth: video.videoWidth,
          frameHeight: video.videoHeight,
          rawDetectionCount: 0,
          filteredCandidateCount: 0,
          finalDistinctFaceCount: 0,
          confidences: [],
          detectorError: errorMsg,
          method: 'MEDIAPIPE',
          timestamp,
        };
        console.log('[FACE_DIAGNOSTICS]', JSON.stringify(errDiagnostics));
        // Fall through to native detector
      }
    }

    // 3. Try native W3C Shape Detection API
    if (this.nativeDetector) {
      try {
        const faces = await this.nativeDetector.detect(video);
        const count = Array.isArray(faces) ? faces.length : 0;
        const res: FaceDetectionResult = {
          detected: count > 0,
          faceCount: count,
          confidence: 0.85,
          method: 'SHAPE_DETECTION_API',
          timestamp
        };
        this.notifyResultListeners(res);
        return res;
      } catch (err) {
        console.warn('[FaceDetectionService] Native FaceDetector error:', err);
      }
    }

    // No real detection model available
    const unsupported: FaceDetectionResult = { detected: false, faceCount: -1, method: 'UNSUPPORTED', timestamp };
    this.notifyResultListeners(unsupported);
    return unsupported;
  }

  private async tick(): Promise<void> {
    if (!this.isRunning || !this.videoElement) return;

    const now = Date.now();

    // If no real model is supported, pause timers and do not trigger heuristic warnings
    if (!this.isModelSupported()) {
      if (this.lastPauseStartTime === null) {
        this.lastPauseStartTime = now;
      }
      return;
    }

    try {
      const result = await this.detectFrame(this.videoElement);
      // If frame is unready, paused, or method is unsupported, do not count as zero faces
      if (result.method === 'UNSUPPORTED' || result.faceCount < 0) {
        if (this.lastPauseStartTime === null) {
          this.lastPauseStartTime = now;
        }
        return;
      }

      // Detector is actively evaluating a valid frame.
      // Compensate for any duration during which the camera/detector was paused:
      if (this.lastPauseStartTime !== null) {
        const pauseDuration = now - this.lastPauseStartTime;
        if (this.absenceStartTime !== null) {
          this.absenceStartTime += pauseDuration;
        }
        if (this.multipleStartTime !== null) {
          this.multipleStartTime += pauseDuration;
        }
        this.lastPauseStartTime = null;
      }

      if (result.faceCount === 0) {
        // Zero faces: start or update absence timer
        this.multipleStartTime = null;
        this.multipleEventEmitted = false;
        this.lastMultipleDetectedAt = null;

        if (!this.absenceStartTime) {
          this.absenceStartTime = now;
        }

        const duration = now - this.absenceStartTime;
        if (duration >= this.continuousAbsenceThresholdMs) {
          this.setWarning(true, 'No face detected. Please return to the camera view.');
          if (!this.absenceEventEmitted) {
            this.absenceEventEmitted = true;
            this.absenceEventListeners.forEach(l => l(duration));
          }
        }
      } else if (result.faceCount > 1) {
        // Multiple faces: start or update multi-face timer
        this.absenceStartTime = null;
        this.absenceEventEmitted = false;
        this.lastMultipleDetectedAt = now;

        if (!this.multipleStartTime) {
          this.multipleStartTime = now;
        }

        const duration = now - this.multipleStartTime;
        if (duration >= this.continuousMultipleThresholdMs) {
          this.setWarning(true, 'Multiple faces detected. Please ensure only the student is in view.');
          if (!this.multipleEventEmitted) {
            this.multipleEventEmitted = true;
            this.multipleFaceEventListeners.forEach(l => l(duration, result.faceCount));
          }
        }
      } else {
        // Exactly one face: normal expected condition
        this.absenceStartTime = null;
        this.absenceEventEmitted = false;

        // If warning is already active, immediately clear it when student returns to 1 face
        if (this.warningActive) {
          this.setWarning(false, '');
          this.multipleStartTime = null;
          this.multipleEventEmitted = false;
          this.lastMultipleDetectedAt = null;
        } else {
          // While accumulating towards the continuous multi-face threshold, apply jitter smoothing
          // so a transient single-frame drop (< 2000ms) does not prematurely reset multipleStartTime.
          const isTransientJitter = this.lastMultipleDetectedAt !== null && (now - this.lastMultipleDetectedAt < 2000);
          if (!isTransientJitter) {
            this.multipleStartTime = null;
            this.multipleEventEmitted = false;
            this.lastMultipleDetectedAt = null;
          }
        }
      }
    } catch (err) {
      console.warn('[FaceDetectionService] Error during detection tick:', err);
      if (this.lastPauseStartTime === null) {
        this.lastPauseStartTime = now;
      }
    }
  }

  public setWarning(active: boolean, message: string): void {
    if (this.warningActive !== active || this.currentWarningMessage !== message) {
      this.warningActive = active;
      this.currentWarningMessage = message;
      this.warningListeners.forEach(listener => {
        try {
          listener(active, message);
        } catch (err) {
          console.error('[FaceDetectionService] Error in warning listener:', err);
        }
      });
    }
  }
}

export const faceDetectionService = new FaceDetectionService();
