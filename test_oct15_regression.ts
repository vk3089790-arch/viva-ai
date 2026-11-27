import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';
import { scoringService } from './lib/services/scoringService';
import { faceDetectionService } from './lib/services/faceDetectionService';
import { integrityService } from './lib/services/integrityService';
import { VivaSession, VivaTurn, Question } from './lib/types';

async function runOct15RegressionTests() {
  console.log("==================================================================");
  console.log("RUNNING OCT 15 AUDIT REGRESSION TEST SUITE");
  console.log("==================================================================");

  let passed = 0;
  let total = 0;

  function assert(condition: boolean, desc: string) {
    total++;
    if (condition) {
      console.log(`✓ PASS: ${desc}`);
      passed++;
    } else {
      console.error(`✗ FAIL: ${desc}`);
      throw new Error(`Assertion failed: ${desc}`);
    }
  }

  // =========================================================================
  // 1. EVALUATION-TO-QUESTION CONSISTENCY (DBMS -> OSI)
  // =========================================================================
  console.log("\n--- 1. Evaluation-to-Question Consistency: DBMS -> OSI Routing ---");

  const qDBMS = questionBank.find(q => q.id === 'dbms-1')!;
  const qOSI = questionBank.find(q => q.id === 'cn-1')!;

  assert(!!qDBMS, "DBMS normalization question (dbms-1) found in questionBank");
  assert(!!qOSI, "OSI routing question (cn-1) found in questionBank");

  const turnId1 = "turn-dbms-101";
  const ansDBMS = "Second normal form 2NF requires no partial dependency and third normal form 3NF requires no transitive dependency.";
  const evalDBMS = interviewerService.evaluateAnswer(ansDBMS, qDBMS, turnId1);

  assert(evalDBMS.questionId === 'dbms-1', "DBMS evaluation is linked to exact question ID 'dbms-1'");
  assert(evalDBMS.turnId === turnId1, "DBMS evaluation is linked to exact turn ID");
  assert(evalDBMS.topic === 'Database Systems', "DBMS evaluation topic is Database Systems");
  assert(evalDBMS.level === 'STRONG', "DBMS answer is evaluated as STRONG");
  assert(evalDBMS.relevance === 'RELEVANT', "DBMS answer is RELEVANT");
  assert(evalDBMS.matchedConcepts.includes('2NF') && evalDBMS.matchedConcepts.includes('3NF'), "DBMS matched 2NF and 3NF");

  const turnId2 = "turn-osi-102";
  const ansOSI = "In the OSI model, routing happens at layer 3 the network layer using IP addresses and packets to route data.";
  const evalOSI = interviewerService.evaluateAnswer(ansOSI, qOSI, turnId2);

  assert(evalOSI.questionId === 'cn-1', "OSI evaluation is linked to exact question ID 'cn-1'");
  assert(evalOSI.turnId === turnId2, "OSI evaluation is linked to exact turn ID");
  assert(evalOSI.topic === 'Computer Networks', "OSI evaluation topic is Computer Networks");
  assert(evalOSI.level === 'STRONG', "OSI answer is evaluated as STRONG");
  assert(evalOSI.relevance === 'RELEVANT', "OSI answer is RELEVANT");
  assert(evalOSI.matchedConcepts.length > 0, "OSI answer matched network layer routing");

  // Verify that an off-topic response to OSI question NEVER refers to normal forms or database dependencies
  const ansOffTopic = "Khoya khoya dil se taron me chamke jiski do aankhen...";
  const evalOffTopicOSI = interviewerService.evaluateAnswer(ansOffTopic, qOSI, "turn-osi-off");

  assert(evalOffTopicOSI.relevance === 'OFF_TOPIC', "Song lyrics to OSI question is OFF_TOPIC");
  assert(evalOffTopicOSI.disposition === 'OFF_TOPIC', "Disposition is OFF_TOPIC");
  assert(!evalOffTopicOSI.reason.toLowerCase().includes('normal form'), "OSI OFF_TOPIC reason NEVER mentions 'normal form'");
  assert(!evalOffTopicOSI.reason.toLowerCase().includes('database'), "OSI OFF_TOPIC reason NEVER mentions 'database'");
  assert(!evalOffTopicOSI.reason.toLowerCase().includes('depend'), "OSI OFF_TOPIC reason NEVER mentions 'dependencies'");
  assert(evalOffTopicOSI.reason.includes('network layers') || evalOffTopicOSI.reason.includes('OSI') || evalOffTopicOSI.reason.includes('routing'), "OSI OFF_TOPIC reason refers to network layers, routing, or OSI");

  // Verify that an off-topic response to DBMS question refers to database concepts, NOT network concepts
  const evalOffTopicDBMS = interviewerService.evaluateAnswer(ansOffTopic, qDBMS, "turn-dbms-off");
  assert(evalOffTopicDBMS.relevance === 'OFF_TOPIC', "Song lyrics to DBMS question is OFF_TOPIC");
  assert(!evalOffTopicDBMS.reason.toLowerCase().includes('network'), "DBMS OFF_TOPIC reason does NOT mention network layers");
  assert(!evalOffTopicDBMS.reason.toLowerCase().includes('osi'), "DBMS OFF_TOPIC reason does NOT mention OSI");
  assert(evalOffTopicDBMS.reason.includes('normal forms') || evalOffTopicDBMS.reason.includes('database dependencies'), "DBMS OFF_TOPIC reason refers to normal forms or database dependencies");

  // Verify cross-question answer: DBMS answer submitted against OSI question must be marked OFF_TOPIC with OSI concepts
  const evalCrossOSI = interviewerService.evaluateAnswer(ansDBMS, qOSI, "turn-cross-1");
  assert(evalCrossOSI.relevance === 'OFF_TOPIC', "DBMS answer submitted to OSI question is OFF_TOPIC");
  assert(evalCrossOSI.questionId === 'cn-1', "Cross-evaluation retains current question ID 'cn-1'");
  assert(!evalCrossOSI.reason.toLowerCase().includes('normal form'), "Cross-evaluation on OSI question does not complain about normal forms");
  assert(evalCrossOSI.reason.includes('network layers') || evalCrossOSI.reason.includes('OSI') || evalCrossOSI.reason.includes('routing'), "Cross-evaluation on OSI question instructs candidate about network concepts");

  // =========================================================================
  // 2. MEDIAPIPE FACE DETECTION CLUSTERING & CAMERA OFFLINE STATE
  // =========================================================================
  console.log("\n--- 2. MediaPipe Detections Clustering & Camera Offline Handling ---");

  // Simulate MediaPipe detector that returns 4 raw detections (1 candidate face + 1 overlapping anchor box + 1 tiny artifact + 1 low confidence noise)
  const mockMediaPipeWith4Detections = {
    detectForVideo: () => ({
      detections: [
        {
          // Candidate face - high confidence
          categories: [{ score: 0.94, categoryName: 'face' }],
          boundingBox: { originX: 200, originY: 120, width: 140, height: 160 }
        },
        {
          // Overlapping anchor box for SAME person (IoU > 0.5)
          categories: [{ score: 0.82, categoryName: 'face' }],
          boundingBox: { originX: 208, originY: 125, width: 130, height: 150 }
        },
        {
          // Tiny background false positive (12x14 px)
          categories: [{ score: 0.58, categoryName: 'face' }],
          boundingBox: { originX: 40, originY: 50, width: 12, height: 14 }
        },
        {
          // Very low confidence noise
          categories: [{ score: 0.38, categoryName: 'face' }],
          boundingBox: { originX: 450, originY: 300, width: 60, height: 60 }
        }
      ]
    }),
    close: () => {}
  };

  // Inject into faceDetectionService
  (faceDetectionService as any).mediaPipeDetector = mockMediaPipeWith4Detections;

  const mockVideoElem: any = {
    readyState: 4,
    paused: false,
    ended: false,
    videoWidth: 640,
    videoHeight: 480,
    srcObject: {
      getVideoTracks: () => [{ readyState: 'live', enabled: true }]
    }
  };

  const detectionRes = await faceDetectionService.detectFrame(mockVideoElem);
  console.log("MediaPipe Clustered Result:", {
    faceCount: detectionRes.faceCount,
    rawDetectionsCount: detectionRes.rawDetectionsCount,
    confidence: detectionRes.confidence
  });

  assert(detectionRes.rawDetectionsCount === 4, "Raw MediaPipe detections count was 4");
  assert(detectionRes.faceCount === 1, "Clustering & filtering resolves 4 raw MediaPipe detections to EXACTLY 1 person");
  assert(detectionRes.confidence === 0.94, "Reported confidence reflects highest candidate face score (0.94), not hardcoded placeholder");
  assert(detectionRes.detected === true, "Face detected is true");

  // Camera Offline / Disconnection Handling
  console.log("\n--- Testing Camera Offline State & Stale Count Clearance ---");
  let lastReportedResult: any = null;
  const unbindResult = faceDetectionService.onDetectionResult((res) => {
    lastReportedResult = res;
  });

  // Call stop() as when camera is disabled or video track ends
  faceDetectionService.stop();

  assert(faceDetectionService['isRunning'] === false, "FaceDetectionService is stopped");
  assert(faceDetectionService.getLastDetectionResult() === null, "Internal lastDetectionResult is cleared to null");
  assert(lastReportedResult !== null, "Result listener was notified on camera stop");
  assert(lastReportedResult.faceCount === -1, "Notified faceCount is -1 (explicit offline/unavailable, NOT stale 4 or 1)");
  assert(lastReportedResult.method === 'UNSUPPORTED', "Notified method is UNSUPPORTED when offline");
  assert(lastReportedResult.detected === false, "Detected flag is false when offline");

  unbindResult();
  (faceDetectionService as any).mediaPipeDetector = null;

  // =========================================================================
  // 3. INDIAN-ENGLISH TECHNICAL TERMINOLOGY NORMALIZATION & SCORING
  // =========================================================================
  console.log("\n--- 3. Indian-English Speech & Technical Terminology Scoring ---");

  // A. Database Normalization phonetic transcripts
  const ansSpeech2NF3NF = "two nf has no partial dependency and three nf has no transitive dependency";
  const evalSpeechDBMS = interviewerService.evaluateAnswer(ansSpeech2NF3NF, qDBMS, "turn-speech-dbms");
  assert(evalSpeechDBMS.level === 'STRONG', "'two nf' and 'three nf' recognized as 2NF and 3NF");
  assert(evalSpeechDBMS.score === 5, "'two nf / three nf' answer scores 5/5");

  const ansPhonetic2NF = "to nf means non prime attribute not depend on subset of candidate key";
  const evalPhonetic2NF = interviewerService.evaluateAnswer(ansPhonetic2NF, qDBMS, "turn-to-nf");
  assert(evalPhonetic2NF.matchedConcepts.includes('2NF'), "'to nf' recognized as 2NF");

  // B. OSI & Computer Networks phonetic transcripts
  const ansSpeechOSI = "o s i model rooting happens at layer 3 the network layer using pacet forwarding and i p address";
  const evalSpeechOSI = interviewerService.evaluateAnswer(ansSpeechOSI, qOSI, "turn-speech-osi");
  assert(evalSpeechOSI.level === 'STRONG', "'o s i', 'rooting', 'pacet', 'i p address' recognized for OSI routing");
  assert(evalSpeechOSI.score === 5, "OSI speech answer scores 5/5");

  const qTCP = questionBank.find(q => q.id === 'cn-2')!;
  const ansSpeechTCP = "t c p i p uses sliding window for flow control with ack messages";
  const evalSpeechTCP = interviewerService.evaluateAnswer(ansSpeechTCP, qTCP, "turn-speech-tcp");
  assert(evalSpeechTCP.level === 'STRONG', "'t c p i p' and 'ack' recognized for TCP flow control");

  // C. Data structures & OS terms
  const qHash = questionBank.find(q => q.id === 'ds-2')!;
  const ansSpeechHash = "hash table collision resolution using link list chaining";
  const evalSpeechHash = interviewerService.evaluateAnswer(ansSpeechHash, qHash, "turn-speech-hash");
  assert(evalSpeechHash.level === 'STRONG', "'link list' recognized for linked list chaining in hash tables");

  const qDeadlock = questionBank.find(q => q.id === 'os-2')!;
  const ansSpeechDeadlock = "dead lock happens when mutual exclusion hold and wait no preemption circular wait";
  const evalSpeechDeadlock = interviewerService.evaluateAnswer(ansSpeechDeadlock, qDeadlock, "turn-speech-deadlock");
  assert(evalSpeechDeadlock.level === 'STRONG', "'dead lock' recognized for deadlock Coffman conditions");

  // D. Non-punitive scoring: Recognition errors and speech variations never create integrity events
  let integrityEventEmitted = false;
  const unbindIntegrity = integrityService.addListener(() => {
    integrityEventEmitted = true;
  });

  // Evaluate speech answers with heavy accents / phonetic spelling
  interviewerService.evaluateAnswer("random garbled speech pacet routing o s i", qOSI);
  interviewerService.evaluateAnswer("to nf three nf database normal form", qDBMS);
  assert(integrityEventEmitted === false, "Speech phonetic variations NEVER emit integrity events");
  unbindIntegrity();

  // =========================================================================
  // 4. MULTI-TURN SESSION AUDIT INTEGRITY & AUDIT TRAIL
  // =========================================================================
  console.log("\n--- 4. Session Multi-Turn Association Audit Trail ---");

  const multiTurnSession: VivaSession = {
    id: "sess-oct15-audit",
    studentId: "student-oct15",
    startTime: Date.now() - 300000,
    currentPhase: 'COMPLETE',
    status: 'COMPLETED',
    turns: [
      {
        id: turnId1,
        question: qDBMS,
        answer: {
          text: ansDBMS,
          evaluation: evalDBMS
        },
        timestamp: Date.now() - 200000
      },
      {
        id: turnId2,
        question: qOSI,
        answer: {
          text: ansOSI,
          evaluation: evalOSI
        },
        timestamp: Date.now() - 100000
      }
    ],
    transcript: [
      {
        id: "tr-1",
        speaker: 'AI',
        text: qDBMS.text,
        timestamp: Date.now() - 210000
      },
      {
        id: "tr-2",
        speaker: 'STUDENT',
        text: ansDBMS,
        timestamp: Date.now() - 200000,
        turnId: turnId1
      },
      {
        id: "tr-3",
        speaker: 'AI',
        text: qOSI.text,
        timestamp: Date.now() - 110000
      },
      {
        id: "tr-4",
        speaker: 'STUDENT',
        text: ansOSI,
        timestamp: Date.now() - 100000,
        turnId: turnId2
      }
    ],
    integrityEvents: []
  };

  // Verify transcript-to-turn mapping
  const studentSegments = multiTurnSession.transcript.filter(t => t.speaker === 'STUDENT');
  assert(studentSegments[0].turnId === turnId1, "Student segment 1 explicitly linked to turn 1");
  assert(studentSegments[1].turnId === turnId2, "Student segment 2 explicitly linked to turn 2");

  const reloadedTurn1 = multiTurnSession.turns.find(t => t.id === studentSegments[0].turnId)!;
  const reloadedTurn2 = multiTurnSession.turns.find(t => t.id === studentSegments[1].turnId)!;

  assert(reloadedTurn1.question.id === 'dbms-1', "Turn 1 question is dbms-1");
  assert(reloadedTurn1.answer?.evaluation?.questionId === 'dbms-1', "Turn 1 evaluation questionId matches question");
  assert(reloadedTurn2.question.id === 'cn-1', "Turn 2 question is cn-1");
  assert(reloadedTurn2.answer?.evaluation?.questionId === 'cn-1', "Turn 2 evaluation questionId matches question");
  assert(reloadedTurn1.answer?.evaluation?.turnId === turnId1, "Turn 1 evaluation turnId matches");
  assert(reloadedTurn2.answer?.evaluation?.turnId === turnId2, "Turn 2 evaluation turnId matches");

  console.log(`\n==================================================================`);
  console.log(`ALL OCT 15 AUDIT REGRESSION TESTS PASSED (${passed}/${total})`);
  console.log(`==================================================================\n`);
}

runOct15RegressionTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error("Test failed:", err);
    process.exit(1);
  });
