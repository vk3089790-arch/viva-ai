import { questionBank } from './lib/data/questionBank';
import { interviewerService } from './lib/services/interviewerService';

console.log("==================== TEST A: 2NF / 3NF ====================");
const q1 = questionBank.find(q => q.id === 'dbms-1')!;
const a1 = "2nf second normal form means there is no partial dependency and every non key attribute depends on the whole primary key. 3nf third normal form means there is no transitive depend and non key attributes should not depend on another non key attribute.";
console.log("TEST A:", interviewerService.evaluateAnswer(a1, q1));

console.log("\n==================== TEST B: BST ====================");
const q2 = questionBank.find(q => q.id === 'ds-1')!;
const a2 = "A binary search tree has smaller values on the left and greater values on the right. The average search complexity is O of log n.";
console.log("TEST B:", interviewerService.evaluateAnswer(a2, q2));

console.log("\n==================== TEST C: Process / Thread ====================");
const q3 = questionBank.find(q => q.id === 'os-1')!;
const a3 = "A process is a program in execution with its own memory space while a thread is a lightweight unit of execution inside a process and threads share memory.";
console.log("TEST C:", interviewerService.evaluateAnswer(a3, q3));

console.log("\n==================== TEST D: Off-topic Audio ====================");
const a4 = "Khoya Khoya Khoya Dil Se Taron Mein Chamke Jiski Do Aankhen...";
console.log("TEST D (OS):", interviewerService.evaluateAnswer(a4, q3));

const qOSI = questionBank.find(q => q.id === 'cn-1')!;
const aOSI_off = "han Jeene Do Sansar Jina...";
console.log("TEST D (OSI):", interviewerService.evaluateAnswer(aOSI_off, qOSI));

console.log("\n==================== TEST E: Valid imperfect grammar ====================");
const a5 = "3nf no transitive depend non key should not depend another non key.";
console.log("TEST E (against 2NF/3NF):", interviewerService.evaluateAnswer(a5, q1));

const q3nf = questionBank.find(q => q.id === 'dbms-3')!;
console.log("TEST E (against Explain 3NF):", interviewerService.evaluateAnswer(a5, q3nf));
