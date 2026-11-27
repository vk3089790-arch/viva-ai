# VivaAI — Question Bank & Rubric Configuration

**Version:** 2.0 (Competition Edition)  
**Modules:** [`lib/data/questionBank.ts`](file:///Users/vinaykumar/viva-ai/lib/data/questionBank.ts), [`lib/services/scoringService.ts`](file:///Users/vinaykumar/viva-ai/lib/services/scoringService.ts), [`lib/services/interviewerService.ts`](file:///Users/vinaykumar/viva-ai/lib/services/interviewerService.ts)

---

## 1. Question Bank Structure

The question repository is structured across four primary pedagogical tiers:

### 1.1 Fundamentals Tier (10 Core Concept Questions)
- `os-1`: Process vs Thread isolation, shared heap, private stack.
- `os-2`: Deadlock necessary conditions (Mutual Exclusion, Hold and Wait, No Preemption, Circular Wait).
- `os-3`: Virtual Memory, demand paging, page faults, secondary disk backing.
- `dbms-1`: Normalization: 1NF (atomic attributes), 2NF (no partial dependency), 3NF (no transitive dependency).
- `dbms-2`: ACID transaction guarantees (Atomicity, Consistency, Isolation, Durability) and crash recovery.
- `cn-1`: OSI Reference Model, Layer 3 Network Layer routing responsibility.
- `cn-2`: TCP Flow Control, sliding window protocol, advertised receiver buffer.
- `oop-1`: Compile-time polymorphism (overloading) vs Run-time polymorphism (overriding).
- `ds-1`: Binary Search Tree (BST) ordering invariants and average $O(\log n)$ search complexity.
- `ds-2`: Hash Table collision handling via separate chaining in linked lists.

### 1.2 Depth & Follow-Up Pools (Grouped by Topic)
When transitioning to the 05:00–10:00 Depth phase, the candidate's strongest demonstrated topic is selected:
- **Operating Systems:**
  - `depth-os-why-1`: Why mutual exclusion alone cannot cause deadlock, and how preemption breaks the cycle.
  - `depth-os-tradeoff-1`: Context-switching trade-offs between user-level and kernel-level threads on blocking syscalls.
  - `depth-os-edge-1`: Mitigating priority inversion in real-time operating systems using priority inheritance.
- **Database Systems:**
  - `depth-dbms-why-1`: Why B+ Trees are preferred over Hash Indexes for range queries in storage engines.
  - `depth-dbms-tradeoff-1`: Trade-offs between READ COMMITTED and SERIALIZABLE transaction isolation levels.
- **Computer Networks:**
  - `depth-cn-why-1`: Why TCP employs Slow Start and Exponential Backoff during network congestion.
  - `depth-cn-tradeoff-1`: Trade-offs between TCP Head-of-Line blocking and UDP-based QUIC / HTTP/3.
- **Data Structures:**
  - `depth-ds-why-1`: Degeneracy of unbalanced BSTs into linked lists ($O(n)$) and AVL / Red-Black self-balancing mechanisms.
  - `depth-ds-tradeoff-1`: Space-time trade-offs between open addressing (linear/quadratic probing) and separate chaining.

### 1.3 Applied Problems Tier (Complex Diagnostic Scenarios)
- `applied-os-1`: High-concurrency backend hitting 100% CPU with near-zero throughput. Diagnosis via `jstack` / `top` thread dumps to differentiate CPU-spinning from connection pool lock contention.
- `applied-dbms-1`: E-commerce flash sale inventory overselling prevention using row-level pessimistic locks (`SELECT FOR UPDATE`) or atomic Redis conditional updates.
- `applied-cn-1`: Video streaming service packet loss optimization using adaptive bitrate algorithms and UDP fallback.
- `applied-ds-1`: Designing an in-memory LRU Cache with $O(1)$ lookup and eviction using a Hash Table combined with a Doubly Linked List.

### 1.4 Warmup & Wrapup Questions
- `warmup-opener`: "Tell me about a technical project you built recently." (Warmup comfort question).
- `wrapup-close`: "We have completed the technical evaluation. Do you have any concluding thoughts or reflections on the topics we covered?" (Wrapup closing question).

---

## 2. Five-Dimension Rubric Scoring Engine

Every completed session is evaluated across five weighted rubric dimensions:

```
+---------------------------------------------------------------------------------+
|                               FINAL VIVA SCORE (0 - 100)                        |
|                                                                                 |
|  [30%] Conceptual Understanding  ============================== (Max: 30 pts)   |
|  [25%] Depth and Reasoning       =========================      (Max: 25 pts)   |
|  [20%] Problem Solving           ====================           (Max: 20 pts)   |
|  [15%] Practical Knowledge       ===============                (Max: 15 pts)   |
|  [10%] Communication             ==========                     (Max: 10 pts)   |
+---------------------------------------------------------------------------------+
```

### 2.1 Rubric Dimensions & Criteria

1. **Conceptual Understanding (Weight: 30% | Max: 30 points)**
   - Evaluates foundational turns across core CS subjects.
   - Requires identification of primary definitions, invariants, and architectural components.
2. **Depth and Reasoning (Weight: 25% | Max: 25 points)**
   - Evaluates turns answered in the Depth phase and technical follow-ups.
   - Rewards comparative trade-off explanations, edge case analysis, and mechanistic "why" explanations.
3. **Problem Solving (Weight: 20% | Max: 20 points)**
   - Evaluates the Applied Problem phase.
   - Assesses diagnostic methodology, systematic debugging, and step-by-step troubleshooting.
4. **Practical Knowledge (Weight: 15% | Max: 15 points)**
   - Rewards familiarity with industry tools and real-world mechanisms (e.g., `jstack`, `top -H`, row-level locking, connection pool sizing, cache eviction policies).
5. **Communication (Weight: 10% | Max: 10 points)**
   - Assesses clarity, conciseness, technical vocabulary precision, and complete sentences (penalty for monosyllabic or off-topic responses).

### 2.2 Strict Scoring Rules & Constraints

- **Warmup and Wrapup Non-Assessment Invariant:**
  Turns in `WARMUP` and `WRAPUP` phases are strictly excluded from technical rubric calculations. Candidates can introduce their projects freely without risking technical penalties.
- **Skipped / Off-Topic Zero Award:**
  If a student skips a question (`disposition: 'SKIPPED'`) or provides an unrelated answer (`relevance: 'OFF_TOPIC'`), the turn is awarded 0 points.
- **Integrity Penalties & Flags:**
  Any session accumulating unexcused integrity violations (e.g. multiple faces, camera disconnect beyond 20s recovery window) is marked with `MANDATORY_REVIEW: true` and flagged with an audit alert for human faculty verification.
