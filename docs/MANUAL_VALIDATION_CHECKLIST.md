# VivaAI — Manual Real-World Validation Checklist & Faculty Evaluation Sheet

**Audit Date:** October 19, 2026  
**Auditor:** Antigravity Senior QA & Reliability Engineer  
**Purpose:** Provides exact, repeatable instructions for actions that require physical hardware (microphone, webcam), real human voice articulation, and independent faculty scoring.

---

## 1. Physical Hardware & Browser Preparation

### 1.1 Prerequisites
1. **Supported Browser:** Google Chrome (v120+) or Microsoft Edge (v120+). (Safari and Firefox have partial or non-standard Web Speech API support).
2. **Local Application Server:** Start the Next.js application server:
   ```bash
   npm run dev
   # Server listens on http://localhost:3000
   ```
3. **Hardware Requirements:**
   - Functional USB/built-in webcam (minimum 720p).
   - Functional microphone with appropriate input gain.
   - Quiet to moderately quiet room (simulating a standard viva environment).

---

## 2. Real Speech & Microphone Validation Workflow

### 2.1 Browser Setup Steps
1. Navigate to `http://localhost:3000`.
2. When prompted by Chrome, click **Allow** for Camera and Microphone permissions.
3. Select the preferred language mode:
   - **Indian English (`en-IN`)**: Recommended for standard academic English.
   - **Hinglish (`hi-IN`)**: Recommended when using colloquial Hindi phrasing with English technical terms.
4. Verify that the HUD displays:
   - Camera Feed: Active, bounding box visible.
   - Mic Status: `READY` or `LISTENING`.

---

### 2.2 Technical Question Spoken Test Suite

Speak the following 6 technical responses into the microphone. For each response, observe the real-time transcript on screen, verify concept recognition, and record the results in the table below.

#### Question 1: Operating System Deadlock
- **Target Question:** *"What are the necessary conditions for a deadlock to occur?"*
- **Spoken Text (Indian English / Hinglish):**  
  > *"Sir, deadlock happens when four Coffman conditions occur simultaneously: mutual exclusion, hold and wait, no preemption, and circular wait."*
- **Expected Core Concepts:** `mutual exclusion`, `hold and wait`, `no preemption`, `circular wait`.
- **Expected VivaAI Level:** `STRONG` (Score: 5/5).

#### Question 2: Process vs. Thread
- **Target Question:** *"Explain the difference between a process and a thread."*
- **Spoken Text:**  
  > *"A process is an executing instance of a program with its own private virtual address space. A thread is a lightweight unit of execution inside a process that shares the process heap and code segment."*
- **Expected Core Concepts:** `program in execution`, `isolated memory space`, `lightweight unit`, `shared resources`.
- **Expected VivaAI Level:** `STRONG` (Score: 5/5).

#### Question 3: DBMS Normalization (2NF & 3NF)
- **Target Question:** *"Explain the difference between 2NF and 3NF."*
- **Spoken Text:**  
  > *"In 2NF, we eliminate partial dependencies so non-prime attributes depend on the full candidate key. In 3NF, we eliminate transitive dependencies."*
- **Expected Core Concepts:** `2NF`, `partial dependency`, `3NF`, `transitive dependency`.
- **Expected VivaAI Level:** `STRONG` (Score: 5/5).

#### Question 4: OSI Routing Layer
- **Target Question:** *"Which layer of the OSI model handles routing and packet forwarding?"*
- **Spoken Text:**  
  > *"Layer 3, which is the Network Layer, handles packet switching, logical IP addressing, and path routing between routers."*
- **Expected Core Concepts:** `network layer`, `layer 3`, `packet switching / routing`.
- **Expected VivaAI Level:** `STRONG` (Score: 5/5).

#### Question 5: Binary Search Tree (BST) Complexity
- **Target Question:** *"What is a Binary Search Tree and what is its average search complexity?"*
- **Spoken Text:**  
  > *"A BST is a binary tree where all elements in the left subtree are smaller than the root, and right subtree elements are greater. The average search complexity is O(log n)."*
- **Expected Core Concepts:** `BST structure`, `left smaller / right greater`, `O(log n)`.
- **Expected VivaAI Level:** `STRONG` (Score: 5/5).

#### Question 6: TCP Flow Control
- **Target Question:** *"How does TCP handle flow control?"*
- **Spoken Text:**  
  > *"TCP uses a sliding window protocol with acknowledgments and receiver window advertisements so the sender does not overflow the receiver buffer."*
- **Expected Core Concepts:** `sliding window protocol`, `acknowledgment (ACK)`, `window size / buffer`.
- **Expected VivaAI Level:** `STRONG` (Score: 5/5).

---

### 2.3 Physical Microphone Validation Results Log (To be filled by Operator)

| Question # | Topic | Actual Recognized Transcript (ASR Output) | Expected Concepts | Matched Concepts | VivaAI Score | Discrepancies / Notes |
|:---:|:---|:---|:---|:---:|:---:|:---|
| 1 | OS Deadlock | | 4 | | / 5 | |
| 2 | Process vs Thread | | 4 | | / 5 | |
| 3 | DBMS 2NF / 3NF | | 4 | | / 5 | |
| 4 | OSI Routing Layer | | 1 | | / 5 | |
| 5 | BST Complexity | | 3 | | / 5 | |
| 6 | TCP Flow Control | | 2 | | / 5 | |

---

## 3. Real-World Camera & Integrity Lifecycle Checklist

Perform these physical actions in front of the camera and verify system response:

| # | Action | Expected Physical System Behavior | Pass / Fail | Operator Notes |
|:---:|:---|:---|:---:|:---|
| 1 | **Single Face Centered** | Green/neutral bounding box tracks student face; HUD status displays `NORMAL`; no warnings logged. | [ ] | |
| 2 | **Second Person Steps Behind (6–10 ft away)** | MediaPipe distant-face detector triggers within 2 seconds; warning banner displays `Multiple Faces Detected`; warning count increments. | [ ] | |
| 3 | **Student Completely Leaves Frame** | Face detection loses bounding box; 20-second recovery countdown begins on screen. | [ ] | |
| 4 | **Student Returns Within 12 Seconds** | Countdown timer immediately clears; status returns to `NORMAL`; session continues uninterrupted. | [ ] | |
| 5 | **Hardware Unplug / Camera Disable** | Device event `TRACK_MUTED` or `TRACK_ENDED` fires; red banner displays `Camera Disconnected — Reconnect within 20s`. | [ ] | |
| 6 | **Browser Refresh During Active Viva** | Page reloads; session restores exact start time from server; elapsed time and phase are strictly preserved. | [ ] | |
| 7 | **Tab Switch / Minimize Window** | `visibilitychange` event triggers; tab blur integrity warning is recorded in session history. | [ ] | |

---

## 4. Double-Blind Faculty Evaluation Sheet

> **Instructions for External Evaluator:** Score the candidate's answers below strictly against the syllabus criteria on a scale of **1 to 5** without inspecting VivaAI's score beforehand. Once completed, compare your scores to VivaAI's automated score to calculate the empirical human-AI score correlation.

### 4.1 Evaluation Sheet Template

**Candidate ID:** _______________________  
**Evaluator Name / Department:** _______________________  
**Date of Viva:** _______________________  

| Question / Topic | Student Spoken Answer Summary | 1. Conceptual Understanding (30%) [1–5] | 2. Depth & Reasoning (25%) [1–5] | 3. Problem Solving (20%) [1–5] | 4. Practical Knowledge (15%) [1–5] | 5. Communication (10%) [1–5] | Human Weighted Turn Score |
|:---|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| **Q1: Warm-up (Project Opener)** | *Project discussion* | N/A (Warmup) | N/A (Warmup) | N/A (Warmup) | N/A (Warmup) | [ ] | |
| **Q2: Fundamentals 1 (OS Deadlock)** | | [ ] | [ ] | [ ] | [ ] | [ ] | |
| **Q3: Fundamentals 2 (Process vs Thread)**| | [ ] | [ ] | [ ] | [ ] | [ ] | |
| **Q4: Depth 1 (Coffman Preemption)** | | [ ] | [ ] | [ ] | [ ] | [ ] | |
| **Q5: Depth 2 (Thread Scheduling Trade-off)** | | [ ] | [ ] | [ ] | [ ] | [ ] | |
| **Q6: Applied Problem (Lock Contention)** | | [ ] | [ ] | [ ] | [ ] | [ ] | |
| **Q7: Wrapup (Closing Reflections)** | *Wrap-up discussion* | N/A (Wrapup) | N/A (Wrapup) | N/A (Wrapup) | N/A (Wrapup) | [ ] | |

### 4.2 Score Calculation Formula
$$\text{Total Human Score} = (\text{Concepts Avg} \times 6) + (\text{Depth Avg} \times 5) + (\text{Problem Avg} \times 4) + (\text{Practical Avg} \times 3) + (\text{Comm Avg} \times 2)$$

- **Human Evaluator Final Score:** ________ / 100
- **VivaAI Automated Final Score:** ________ / 100
- **Absolute Difference:** ________ points

---

## 5. Acoustic Audio WER Measurement Pipeline (When Audio Files Are Collected)

When actual `.wav` recordings from human candidates are available:
1. Save uncompressed 16 kHz mono `.wav` audio files into `scratch/audio/`.
2. Transcribe the reference ground-truth audio verbatim into `scratch/audio/ground_truth.json`.
3. Pass audio files through the browser Web Speech recognition or offline pipeline.
4. Calculate standard Levenshtein WER using:
   ```bash
   npx tsx scripts/benchmark_wer_indian_speech.ts
   ```
5. If no audio files are available, **state clearly in competition materials that real-audio acoustic WER remains unmeasured** and that current figures reflect transcript-level normalizer resilience.
