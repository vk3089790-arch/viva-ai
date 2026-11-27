import { Question } from '../types';

export const questionBank: Question[] = [
  {
    id: 'os-1',
    subject: 'Computer Science',
    topic: 'Operating Systems',
    text: 'Explain the difference between a process and a thread.',
    difficulty: 'easy',
    expectedConcepts: [
      {
        concept: 'process is a program in execution',
        weight: 30,
        aliases: [
          'process is a program',
          'program',
          'a process is a program',
          'program in execution',
          'program executing',
          'executing program',
          'running program',
          'program currently running',
          'program running'
        ]
      },
      {
        concept: 'process has its own memory space',
        weight: 25,
        aliases: [
          'own memory space',
          'own address space',
          'separate memory',
          'isolated memory',
          'isolated address space',
          'independent memory',
          'isolation',
          'memory isolation',
          'separate address space',
          'isolated address spaces',
          'own memory',
          'process has own memory',
          'process owns memory',
          'private memory',
          'private address space',
          'separate memory space',
          'distinct memory space',
          'independent memory space',
          'own virtual memory',
          'own heap and stack',
          'on memory space',
          'on memory',
          'apna memory space',
          'apna address space'
        ]
      },
      {
        concept: 'thread is a lightweight unit of execution',
        weight: 25,
        aliases: [
          'small unit which together makes execution possible',
          'small unit which makes execution possible',
          'unit which together makes execution possible',
          'small unit',
          'small unit of execution',
          'lightweight unit of execution',
          'lightweight unit',
          'lightweight process',
          'execution unit',
          'unit of execution',
          'light weight unit',
          'smallest unit of execution',
          'sub process',
          'chhota unit of execution'
        ]
      },
      {
        concept: 'threads share memory/resources',
        weight: 20,
        aliases: [
          'share memory',
          'shared memory',
          'share resources',
          'shared resources',
          'share address space',
          'shared address space',
          'shared thread resources',
          'threads share memory',
          'threads share resources',
          'resource sharing',
          'memory is shared',
          'shares process memory',
          'share same address space',
          'shares address space',
          'memory share karta hai',
          'shares memory'
        ]
      }
    ]
  },
  {
    id: 'os-2',
    subject: 'Computer Science',
    topic: 'Operating Systems',
    text: 'What are the necessary conditions for a deadlock to occur?',
    difficulty: 'medium',
    expectedConcepts: [
      {
        concept: 'mutual exclusion',
        weight: 25,
        aliases: [
          'mutual exclusion',
          'non shareable',
          'non-shareable',
          'mutual exclusive',
          'mutually exclusive',
          'mutually exclusion',
          'non shareable resource',
          'non shareable resources'
        ]
      },
      {
        concept: 'hold and wait',
        weight: 25,
        aliases: [
          'hold and wait',
          'holding resource',
          'holden weight',
          'holding weight',
          'hold and weight',
          'hold on wait',
          'hold on weight',
          'holding and waiting',
          'hold waiting',
          'holding wait',
          'hold wait'
        ]
      },
      {
        concept: 'no preemption',
        weight: 25,
        aliases: [
          'no preemption',
          'cannot preempt',
          'non preemption',
          'without preemption',
          'no premption',
          'non premption',
          'without premption',
          'no pre emption',
          'no pre-emption',
          'non pre-emption',
          'cannot be preempted',
          'can not preempt',
          'no preempt',
          'non preempt',
          'no preemptive',
          'non preemptive',
          'no promotion',
          'no crimson'
        ]
      },
      {
        concept: 'circular wait',
        weight: 25,
        aliases: [
          'circular wait',
          'wait in circle',
          'cycle in wait',
          'circular dependency',
          'circular dependencies',
          'circular weight',
          'circular waiting',
          'circular weights',
          'circle wait'
        ]
      }
    ]
  },
  {
    id: 'os-3',
    subject: 'Computer Science',
    topic: 'Operating Systems',
    text: 'How does virtual memory work and what problem does it solve?',
    difficulty: 'hard',
    expectedConcepts: [
      {
        concept: 'uses disk as extension of ram',
        weight: 35,
        aliases: [
          'disk as extension of ram',
          'disk as memory',
          'disk as ram',
          'swap space',
          'secondary storage as memory',
          'secondary storage',
          'backing storage',
          'disk-backed memory',
          'disk-backed paging',
          'disk backing',
          'paging to disk',
          'swapping to disk',
          'swap to disk',
          'secondary storage when physical ram is insufficient',
          'secondary storage when ram is insufficient'
        ]
      },
      {
        concept: 'page faults',
        weight: 30,
        aliases: [
          'page fault',
          'page faults',
          'page miss',
          'demand paging',
          'page replacement',
          'page table'
        ]
      },
      {
        concept: 'solves physical memory limits',
        weight: 35,
        aliases: [
          'physical memory limits',
          'physical memory limitations',
          'physical ram limitations',
          'overcome physical ram limitations',
          'overcoming physical memory limitations',
          'helps overcome physical ram limitations',
          'larger than available physical ram',
          'larger than physical ram',
          'larger than physical memory',
          'larger than ram',
          'address space larger than available physical ram',
          'address space larger than physical ram',
          'allows a process to use an address space larger than available physical ram',
          'uses secondary storage when ram is insufficient',
          'secondary storage when physical ram is insufficient',
          'uses secondary storage when physical ram is insufficient',
          'when ram is insufficient',
          'when physical ram is insufficient',
          'ram is insufficient',
          'physical ram is insufficient',
          'insufficient ram',
          'insufficient physical memory',
          'not enough ram',
          'not enough physical memory',
          'without requiring all pages to remain in ram',
          'programs can run without all their pages being loaded into memory',
          'programs can run without all pages being loaded'
        ]
      }
    ]
  },
  {
    id: 'dbms-1',
    subject: 'Computer Science',
    topic: 'Database Systems',
    text: 'Explain the difference between 2NF and 3NF.',
    difficulty: 'medium',
    expectedConcepts: [
      {
        concept: '2NF',
        weight: 25,
        aliases: [
          '2nf',
          'second normal form',
          '2 nf',
          '2nd normal form',
          'two nf',
          'to nf',
          'too nf',
          'second nf',
          '2nd nf',
          'two enough',
          'to enough',
          'two and f',
          '2 and f'
        ]
      },
      {
        concept: 'partial dependency',
        weight: 25,
        aliases: [
          'partial dependency',
          'partial depend',
          'partial dependencies',
          'partial dependence',
          'partial dependancy',
          'partial dependancies',
          'no partial dependency',
          'no partial dependencies',
          'no partial depend',
          'no partial dependancy',
          'no partial dependancies',
          'full functional dependency',
          'whole primary key'
        ]
      },
      {
        concept: '3NF',
        weight: 25,
        aliases: [
          '3nf',
          'third normal form',
          '3 nf',
          '3rd normal form',
          'three nf',
          '3rd nf',
          'third nf',
          'tree nf',
          '3 and f',
          'three and f'
        ]
      },
      {
        concept: 'transitive dependency',
        weight: 25,
        aliases: [
          'transitive dependency',
          'transitive depend',
          'transitive dependencies',
          'transitive dependence',
          'transitive dependancy',
          'transitive dependancies',
          'no transitive dependency',
          'no transitive dependencies',
          'no transitive depend',
          'no transitive dependancy',
          'no transitive dependancies',
          'non key attribute depends on another non key'
        ]
      }
    ]
  },
  {
    id: 'dbms-2',
    subject: 'Computer Science',
    topic: 'Database Systems',
    text: 'What are ACID properties in a database transaction?',
    difficulty: 'easy',
    expectedConcepts: [
      { concept: 'atomicity', weight: 25, aliases: ['atomicity', 'atomic', 'all or nothing'] },
      { concept: 'consistency', weight: 25, aliases: ['consistency', 'consistent'] },
      { concept: 'isolation', weight: 25, aliases: ['isolation', 'isolated'] },
      { concept: 'durability', weight: 25, aliases: ['durability', 'durable'] }
    ]
  },
  {
    id: 'dbms-3',
    subject: 'Computer Science',
    topic: 'Database Systems',
    text: 'Explain 3NF.',
    difficulty: 'easy',
    expectedConcepts: [
      {
        concept: '3NF',
        weight: 50,
        aliases: [
          '3nf',
          'third normal form',
          '3 nf',
          '3rd normal form',
          'three nf',
          '3rd nf',
          'third nf',
          'tree nf',
          '3 and f',
          'three and f'
        ]
      },
      {
        concept: 'transitive dependency',
        weight: 50,
        aliases: [
          'transitive dependency',
          'transitive depend',
          'transitive dependencies',
          'transitive dependence',
          'transitive dependancy',
          'transitive dependancies',
          'no transitive dependency',
          'no transitive dependencies',
          'no transitive depend',
          'no transitive dependancy',
          'no transitive dependancies',
          'non key attribute depends on another non key'
        ]
      }
    ]
  },
  {
    id: 'cn-1',
    subject: 'Computer Science',
    topic: 'Computer Networks',
    text: 'Which layer of the OSI model is responsible for routing?',
    difficulty: 'easy',
    expectedConcepts: [
      {
        concept: 'network layer',
        weight: 100,
        aliases: [
          'network layer',
          'layer 3',
          'layer three',
          'network layer of osi',
          'network layer of the osi model',
          'osi network layer'
        ]
      }
    ]
  },
  {
    id: 'cn-2',
    subject: 'Computer Science',
    topic: 'Computer Networks',
    text: 'How does TCP handle flow control?',
    difficulty: 'hard',
    expectedConcepts: [
      { concept: 'sliding window protocol', weight: 60, aliases: ['sliding window', 'receiver window', 'window size', 'advertised window'] },
      { concept: 'acknowledgment', weight: 40, aliases: ['acknowledgment', 'acknowledgement', 'ack', 'buffer'] }
    ]
  },
  {
    id: 'oop-1',
    subject: 'Computer Science',
    topic: 'Object Oriented Programming',
    text: 'What is the difference between compile-time and run-time polymorphism?',
    difficulty: 'medium',
    expectedConcepts: [
      {
        concept: 'compile-time is method overloading',
        weight: 50,
        aliases: [
          'method overloading',
          'overloading',
          'static binding',
          'early binding',
          'compile time overloading',
          'overloaded methods',
          'compile time method overloading'
        ]
      },
      {
        concept: 'run-time is method overriding',
        weight: 50,
        aliases: [
          'method overriding',
          'overriding',
          'dynamic binding',
          'late binding',
          'runtime overriding',
          'overridden methods',
          'runtime method overriding'
        ]
      }
    ]
  },
  {
    id: 'ds-1',
    subject: 'Computer Science',
    topic: 'Data Structures',
    text: 'What is a Binary Search Tree and what is its average search time complexity?',
    difficulty: 'easy',
    expectedConcepts: [
      {
        concept: 'BST structure (Binary Tree)',
        weight: 25,
        aliases: [
          'binary search tree',
          'bst',
          'binary tree',
          'tree data structure',
          'tree structure',
          'binary'
        ]
      },
      {
        concept: 'Left smaller / Right greater',
        weight: 35,
        aliases: [
          'left smaller right greater',
          'smaller on left greater on right',
          'smaller values on left and greater values on right',
          'smaller values on the left and greater values on the right',
          'left subtree smaller',
          'left child smaller',
          'smaller on left',
          'smaller on the left',
          'smaller values on left',
          'smaller values on the left',
          'right subtree greater',
          'right child greater',
          'greater on right',
          'greater on the right',
          'greater values on right',
          'greater values on the right',
          'tree ordering',
          'binary search property',
          'left subtree smaller right subtree greater'
        ]
      },
      {
        concept: 'Average search O(log n)',
        weight: 40,
        aliases: [
          'o(log n)',
          'o of log n',
          'o log n',
          'order of log n',
          'order log n',
          'o(log(n))',
          'o of log(n)',
          'o log(n)',
          'order of log(n)',
          'big o of log n',
          'big o log n',
          'big o(log n)',
          'oh of log n',
          'oh log n',
          'o of log in',
          'o of login',
          'o log in',
          'o login',
          'order of log in',
          'order of login',
          'logarithmic',
          'logarithmic time',
          'logarithmic complexity',
          'log n',
          'order of login'
        ]
      }
    ]
  },
  {
    id: 'ds-2',
    subject: 'Computer Science',
    topic: 'Data Structures',
    text: 'Explain how collision resolution works in a hash table using chaining.',
    difficulty: 'medium',
    expectedConcepts: [
      {
        concept: 'collision resolution using chaining',
        weight: 60,
        aliases: [
          'stores colliding elements in a linked list',
          'elements with the same index are stored in a linked list',
          'stored in a linked list',
          'stores colliding elements in linked list',
          'colliding elements stored in linked list',
          'linked list at the same index',
          'linked list at each index',
          'linked list at each slot',
          'linked list at each bucket',
          'separate chaining',
          'chaining',
          'linked list',
          'linked lists',
          'bucket'
        ]
      },
      {
        concept: 'elements map to same index',
        weight: 40,
        aliases: [
          'same index',
          'same hash value',
          'same slot',
          'same bucket',
          'hash collision',
          'colliding elements',
          'elements with the same index'
        ]
      }
    ]
  }
];

export const warmupQuestion: Question = {
  id: 'warmup-opener',
  subject: 'Computer Science',
  topic: 'General / Warmup',
  phase: 'WARMUP',
  text: 'Welcome to your viva examination. Please confirm your identity, and to get started, tell me about a project you built.',
  difficulty: 'easy',
  expectedConcepts: [
    {
      concept: 'project overview and architecture',
      weight: 50,
      aliases: ['project', 'built', 'system', 'application', 'architecture', 'implemented', 'app', 'website', 'service', 'developed']
    },
    {
      concept: 'technical technologies and tools',
      weight: 50,
      aliases: ['technologies', 'tools', 'database', 'frontend', 'backend', 'framework', 'api', 'language', 'stack', 'library']
    }
  ]
};

export const wrapupQuestion: Question = {
  id: 'wrapup-close',
  subject: 'Computer Science',
  topic: 'General / Wrapup',
  phase: 'WRAPUP',
  text: 'We are nearing the conclusion of the viva examination. Do you have anything you would like to add, clarify, or reflect on regarding your technical answers before we conclude?',
  difficulty: 'easy',
  expectedConcepts: [
    {
      concept: 'concluding reflections and remarks',
      weight: 100,
      aliases: ['thank you', 'thanks', 'nothing to add', 'conclude', 'clarification', 'project', 'viva', 'satisfied', 'all good', 'no additions', 'covered everything']
    }
  ]
};

export const appliedProblems: Question[] = [
  {
    id: 'applied-os-1',
    subject: 'Computer Science',
    topic: 'Operating Systems',
    phase: 'APPLIED_PROBLEM',
    difficulty: 'hard',
    text: 'A high-throughput backend server suddenly hits 100% CPU utilization, but request throughput drops to nearly zero. Thread dumps show hundreds of worker threads stuck in BLOCKED state waiting on a shared database connection pool lock. Explain your diagnostic reasoning and step-by-step troubleshooting approach aloud.',
    scenarioContext: '100% CPU lock contention and thread dump debugging scenario',
    appliedProblem: {
      scenario: 'High-throughput backend server hits 100% CPU with near-zero throughput. Thread dumps show hundreds of worker threads BLOCKED waiting on a shared connection pool lock.',
      expectedApproach: 'Analyze thread dumps (jstack/top), differentiate CPU-spinning threads from blocked threads, and resolve lock contention by optimizing critical section length and tuning connection pool sizing.'
    },
    expectedConcepts: [
      {
        concept: 'identify lock contention and thread starvation',
        weight: 35,
        aliases: ['lock contention', 'blocked threads', 'deadlock', 'starvation', 'thread dump', 'thread starvation', 'blocked state', 'connection pool', 'lock', 'thread block']
      },
      {
        concept: 'profile and inspect thread CPU vs waiting',
        weight: 35,
        aliases: ['profiling', 'top', 'stack trace', 'inspect threads', 'cpu profiling', 'thread state', 'analyze dump', 'thread stack', 'jstack']
      },
      {
        concept: 'remediation via pool sizing / lock granularity',
        weight: 30,
        aliases: ['connection pool size', 'lock granularity', 'timeout', 'increase pool', 'non-blocking', 'async', 'reduce critical section', 'pool sizing']
      }
    ]
  },
  {
    id: 'applied-dbms-1',
    subject: 'Computer Science',
    topic: 'Database Systems',
    phase: 'APPLIED_PROBLEM',
    difficulty: 'hard',
    text: 'In an e-commerce checkout system, two customers simultaneously purchase the last remaining inventory item. Both transactions successfully complete, resulting in an inventory count of -1 (overselling). Explain aloud how you would debug this concurrency issue and redesign the database transaction or isolation strategy to prevent it.',
    scenarioContext: 'Overselling race condition in concurrent inventory database checkout',
    appliedProblem: {
      scenario: 'Concurrent checkout on last remaining inventory item leads to overselling (inventory count = -1).',
      expectedApproach: 'Identify read-modify-write lost update/race condition under default read-committed isolation, and resolve via SELECT FOR UPDATE (pessimistic lock), optimistic version check, or atomic conditional updates (WHERE quantity > 0).'
    },
    expectedConcepts: [
      {
        concept: 'identify race condition / dirty or lost update',
        weight: 35,
        aliases: ['race condition', 'lost update', 'concurrent updates', 'read before write', 'isolation level', 'dirty read', 'simultaneous update', 'race']
      },
      {
        concept: 'pessimistic locking / SELECT FOR UPDATE',
        weight: 35,
        aliases: ['select for update', 'pessimistic lock', 'pessimistic locking', 'row lock', 'exclusive lock', 'for update']
      },
      {
        concept: 'optimistic locking / check constraint or atomic decrement',
        weight: 30,
        aliases: ['optimistic locking', 'version field', 'atomic update', 'check constraint', 'where quantity > 0', 'serializable', 'atomic decrement']
      }
    ]
  },
  {
    id: 'applied-cn-1',
    subject: 'Computer Science',
    topic: 'Computer Networks',
    phase: 'APPLIED_PROBLEM',
    difficulty: 'hard',
    text: 'During a traffic surge, an API gateway receives intermittent 504 Gateway Timeouts when calling an internal authentication service. Packet captures reveal high TCP SYN retransmissions and zero-window packets between the services. Explain your diagnostic reasoning aloud to locate the bottleneck.',
    scenarioContext: 'TCP SYN retransmissions, zero-window flow control, and 504 Gateway Timeouts',
    appliedProblem: {
      scenario: 'Intermittent 504 Gateway Timeouts during traffic surge; packet captures reveal high TCP SYN retransmissions and zero-window packets.',
      expectedApproach: 'Interpret TCP zero-window as receiver socket buffer saturation, recognize SYN retransmission as socket accept backlog overflow, and diagnose auth service processing bottlenecks.'
    },
    expectedConcepts: [
      {
        concept: 'TCP zero window indicates receiver buffer full',
        weight: 40,
        aliases: ['zero window', 'buffer full', 'receiver buffer', 'receive buffer full', 'flow control', 'cannot consume', 'backpressure', 'receiver window']
      },
      {
        concept: 'SYN retransmission indicates backlog queue overflow',
        weight: 35,
        aliases: ['syn retransmission', 'backlog queue', 'listen queue', 'syn queue', 'connection backlog', 'dropped syn', 'cannot accept', 'tcp syn']
      },
      {
        concept: 'remediation via scaling auth service or tuning socket backlog',
        weight: 25,
        aliases: ['scale auth service', 'increase backlog', 'tune socket', 'increase buffer', 'horizontal scaling', 'load balancing', 'autoscale']
      }
    ]
  },
  {
    id: 'applied-ds-1',
    subject: 'Computer Science',
    topic: 'Data Structures',
    phase: 'APPLIED_PROBLEM',
    difficulty: 'hard',
    text: 'A real-time search autocomplete system is experiencing 500ms response latencies because it searches a database containing 1,000,000 keyword prefixes sequentially on every keystroke. Explain aloud how you would optimize the in-memory data structures and algorithms to achieve sub-millisecond autocomplete query times.',
    scenarioContext: 'Sequential search bottleneck in real-time prefix autocomplete',
    appliedProblem: {
      scenario: '500ms response latency on real-time prefix search due to sequential search over 1,000,000 keyword prefixes.',
      expectedApproach: 'Replace linear disk search with an in-memory Trie (prefix tree) to achieve O(k) lookup time where k is prefix length, supplemented with priority queues/heaps for top-k scoring.'
    },
    expectedConcepts: [
      {
        concept: 'replace linear search with Trie / prefix tree',
        weight: 50,
        aliases: ['trie', 'prefix tree', 'radix tree', 'trie data structure', 'prefix search', 'trie tree']
      },
      {
        concept: 'sub-millisecond prefix lookup complexity O(k)',
        weight: 30,
        aliases: ['o(k)', 'o(length)', 'key length', 'prefix length', 'fast lookup', 'constant with dataset size', 'time complexity o(k)']
      },
      {
        concept: 'caching or precomputed top suggestions',
        weight: 20,
        aliases: ['cache', 'top suggestions', 'precomputed', 'heap', 'priority queue', 'store top results', 'ranking']
      }
    ]
  }
];

export const depthQuestionsByTopic: Record<string, Question[]> = {
  'Operating Systems': [
    {
      id: 'depth-os-why-1',
      subject: 'Computer Science',
      topic: 'Operating Systems',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Why is mutual exclusion alone insufficient to cause a deadlock, and what would happen if resource preemption were allowed in the system?',
      expectedConcepts: [
        {
          concept: 'all 4 coffman conditions required simultaneously',
          weight: 50,
          aliases: ['all 4 conditions', 'coffman conditions', 'four conditions', 'mutual exclusion hold and wait no preemption circular wait', 'together']
        },
        {
          concept: 'preemption breaks circular wait / deadlock cycle',
          weight: 50,
          aliases: ['preemption breaks deadlock', 'take away resource', 'breaks circular wait', 'revoking resource', 'preempting resources']
        }
      ]
    },
    {
      id: 'depth-os-tradeoff-1',
      subject: 'Computer Science',
      topic: 'Operating Systems',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Can you explain the trade-off between user-level threads and kernel-level threads regarding context switching overhead and handling blocking system calls?',
      expectedConcepts: [
        {
          concept: 'user-level threads faster switch without kernel trap',
          weight: 50,
          aliases: ['user threads faster', 'no kernel trap', 'no context switch overhead', 'user space', 'lighter', 'fast context switch']
        },
        {
          concept: 'blocking syscall in user thread blocks entire process',
          weight: 50,
          aliases: ['blocks entire process', 'kernel threads handle blocking', 'blocking system call', 'kernel schedules independently', 'multicore']
        }
      ]
    },
    {
      id: 'depth-os-edge-1',
      subject: 'Computer Science',
      topic: 'Operating Systems',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'What would happen in an edge case where a page fault occurs during the handling of another page fault in a virtual memory subsystem (double page fault)?',
      expectedConcepts: [
        {
          concept: 'nested page fault handling / kernel stack page not present',
          weight: 50,
          aliases: ['nested page fault', 'double fault', 'kernel page fault', 'page table not in memory', 'kernel stack']
        },
        {
          concept: 'kernel panic or triple fault if unhandled',
          weight: 50,
          aliases: ['kernel panic', 'triple fault', 'crash', 'system crash', 'fatal exception', 'reboot']
        }
      ]
    }
  ],
  'Database Systems': [
    {
      id: 'depth-dbms-why-1',
      subject: 'Computer Science',
      topic: 'Database Systems',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Why does 3NF require eliminating transitive dependencies, and what happens to insert, update, and delete operations if a table is deliberately left in 2NF?',
      expectedConcepts: [
        {
          concept: 'transitive dependency causes modification anomalies',
          weight: 50,
          aliases: ['modification anomalies', 'update anomaly', 'insertion anomaly', 'deletion anomaly', 'redundancy', 'data redundancy']
        },
        {
          concept: 'non-key attribute depends on another non-key attribute',
          weight: 50,
          aliases: ['non key depends on non key', 'transitive dependency', 'indirect dependency', 'separate into new table']
        }
      ]
    },
    {
      id: 'depth-dbms-tradeoff-1',
      subject: 'Computer Science',
      topic: 'Database Systems',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Can you explain the trade-off between strict ACID serializable isolation and transaction throughput in high-concurrency database systems?',
      expectedConcepts: [
        {
          concept: 'serializability guarantees strict consistency but limits throughput',
          weight: 50,
          aliases: ['strict consistency', 'no anomalies', 'lower throughput', 'lock overhead', 'aborts', 'serialization failures', 'phantom reads prevented']
        },
        {
          concept: 'lower isolation levels (read committed/repeatable read) boost concurrency',
          weight: 50,
          aliases: ['higher throughput', 'read committed', 'repeatable read', 'snapshot isolation', 'concurrency vs consistency', 'tradeoff']
        }
      ]
    }
  ],
  'Computer Networks': [
    {
      id: 'depth-cn-why-1',
      subject: 'Computer Science',
      topic: 'Computer Networks',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Why does TCP utilize a 3-way handshake rather than a 2-way handshake to establish a connection, and what happens if the final ACK is lost?',
      expectedConcepts: [
        {
          concept: 'both sides must synchronize sequence numbers reliably',
          weight: 50,
          aliases: ['synchronize sequence numbers', 'both sides confirm', 'bidirectional', 'isn', 'initial sequence number', 'prevent duplicate packets']
        },
        {
          concept: 'prevents delayed duplicate SYNs from creating phantom connections',
          weight: 50,
          aliases: ['phantom connection', 'delayed syn', 'old syn', 'server retransmits syn ack', 'half open connection']
        }
      ]
    },
    {
      id: 'depth-cn-tradeoff-1',
      subject: 'Computer Science',
      topic: 'Computer Networks',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Can you explain the trade-off between TCP flow control (receiver sliding window) and TCP congestion control (network capacity adaptation)?',
      expectedConcepts: [
        {
          concept: 'flow control protects receiver buffer from being overwhelmed',
          weight: 50,
          aliases: ['protects receiver', 'receiver buffer', 'receive window', 'rwnd', 'advertised window', 'end to end']
        },
        {
          concept: 'congestion control protects intermediate network routers and links',
          weight: 50,
          aliases: ['protects network', 'congestion window', 'cwnd', 'routers', 'packet loss', 'aimd', 'slow start']
        }
      ]
    }
  ],
  'Data Structures': [
    {
      id: 'depth-ds-why-1',
      subject: 'Computer Science',
      topic: 'Data Structures',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Why does a simple binary search tree degrade to O(n) worst-case search complexity, and how do tree rotations in AVL or Red-Black trees prevent this degradation?',
      expectedConcepts: [
        {
          concept: 'skewed tree when elements inserted in sorted order',
          weight: 50,
          aliases: ['skewed tree', 'sorted insertion', 'linked list degradation', 'unbalanced', 'height becomes n', 'linear height']
        },
        {
          concept: 'tree rotations rebalance height to maintain O(log n)',
          weight: 50,
          aliases: ['rotations', 'avl rotations', 'red black', 'rebalance', 'height balance', 'log n height', 'left right rotation']
        }
      ]
    },
    {
      id: 'depth-ds-tradeoff-1',
      subject: 'Computer Science',
      topic: 'Data Structures',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Can you explain the trade-off between separate chaining and open addressing for hash table collision resolution as the load factor approaches 1.0?',
      expectedConcepts: [
        {
          concept: 'chaining handles load factors > 1.0 gracefully with linked nodes',
          weight: 50,
          aliases: ['chaining load factor > 1', 'linked list', 'extra pointer memory', 'never fills up', 'handles high load factor']
        },
        {
          concept: 'open addressing has better cache locality but suffers primary clustering',
          weight: 50,
          aliases: ['cache locality', 'clustering', 'primary clustering', 'linear probing', 'requires rehashing before load factor 1', 'memory contiguous']
        }
      ]
    }
  ],
  'Object Oriented Programming': [
    {
      id: 'depth-oop-why-1',
      subject: 'Computer Science',
      topic: 'Object Oriented Programming',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Why is run-time polymorphism implemented via virtual method tables (vtables), and what happens in memory if a base class destructor is not declared virtual?',
      expectedConcepts: [
        {
          concept: 'vtable contains function pointers for dynamic dispatch',
          weight: 50,
          aliases: ['vtable', 'vptr', 'virtual table', 'function pointer', 'dynamic dispatch', 'lookup at runtime', 'pointer to function']
        },
        {
          concept: 'non-virtual destructor causes memory leak of derived class resources',
          weight: 50,
          aliases: ['memory leak', 'derived destructor not called', 'undefined behavior', 'only base destructor called', 'resource leak']
        }
      ]
    },
    {
      id: 'depth-oop-tradeoff-1',
      subject: 'Computer Science',
      topic: 'Object Oriented Programming',
      phase: 'DEPTH',
      difficulty: 'hard',
      text: 'Can you explain the trade-off between deep class inheritance hierarchies and object composition with interfaces?',
      expectedConcepts: [
        {
          concept: 'inheritance causes tight coupling and fragile base class problem',
          weight: 50,
          aliases: ['tight coupling', 'fragile base class', 'is-a relationship', 'inflexible', 'rigid hierarchy']
        },
        {
          concept: 'composition offers loose coupling and runtime flexibility',
          weight: 50,
          aliases: ['loose coupling', 'composition over inheritance', 'has-a relationship', 'runtime flexibility', 'testability', 'dependency injection']
        }
      ]
    }
  ]
};

// Export combined list so any legacy or test consumer sees all questions
export const allQuestions: Question[] = [
  ...questionBank,
  warmupQuestion,
  wrapupQuestion,
  ...appliedProblems,
  ...Object.values(depthQuestionsByTopic).flat(),
];

