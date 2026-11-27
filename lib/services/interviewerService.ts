import { Question, Evaluation, DetailedEvaluation, VivaTurn, ExpectedConcept } from '../types';
import { phaseService } from './phaseService';
import {
  warmupQuestion,
  wrapupQuestion,
  appliedProblems,
  depthQuestionsByTopic,
} from '../data/questionBank';

export interface InterviewerService {
  generateNextQuestion(
    currentPhase: string,
    turns: VivaTurn[],
    availableQuestions: Question[],
    lastTurn?: VivaTurn
  ): Promise<Question | null>;
  
  evaluateAnswer(
    answer: string,
    question: Question,
    turnId?: string
  ): DetailedEvaluation;

  identifyStrongestTopic(turns: VivaTurn[]): {
    topic: string;
    score: number;
    strongCount: number;
    reason: string;
    scores: Record<string, number>;
  };
}

function stemWord(word: string): string {
  if (/^depend(s|ed|ing|ent|ence|ency|encies|ancy|ancies)?$/.test(word)) return 'depend';
  if (/^transit(ive|ivity|ory|ion|ional)?$/.test(word)) return 'transit';
  if (/^preempt(s|ed|ing|ion|ions|ive)?$|^prempt(s|ed|ing|ion|ions|ive)?$/.test(word)) return 'preempt';
  if (/^exclud(e|es|ed|ing)?$|^exclus(ive|ion|ions)?$/.test(word)) return 'exclus';
  if (/^process(es|ed|ing)?$/.test(word)) return 'process';
  if (/^thread(s|ed|ing)?$/.test(word)) return 'thread';
  if (/^execut(e|es|ed|ing|ion|ions)?$/.test(word)) return 'execut';
  if (/^isolat(e|es|ed|ing|ion)?$/.test(word)) return 'isolat';
  if (/^durab(le|ility)?$/.test(word)) return 'durab';
  if (/^consisten(t|cy)?$/.test(word)) return 'consisten';
  if (/^atom(ic|icity)?$/.test(word)) return 'atom';
  if (/^acknowledg(e|es|ed|ing|ment|ements)?$/.test(word)) return 'ack';
  if (/^collid(e|es|ed|ing)?$|^collis(ion|ions)?$/.test(word)) return 'collis';
  if (/^resolv(e|es|ed|ing)?$|^resolut(ion|ions)?$/.test(word)) return 'resolv';
  if (/^chain(s|ed|ing)?$/.test(word)) return 'chain';
  if (/^element(s)?$/.test(word)) return 'element';
  if (/^attribut(e|es)?$/.test(word)) return 'attribut';
  if (/^resourc(e|es)?$/.test(word)) return 'resourc';
  if (/^packet(s)?$/.test(word)) return 'packet';
  if (/^child(ren)?$/.test(word)) return 'child';
  if (/^(leaf|leaves)$/.test(word)) return 'leaf';
  if (/^connect(s|ed|ing|ion|ions)?$/.test(word)) return 'connect';
  if (/^polymorph(ic|ism)?$/.test(word)) return 'polymorph';
  if (/^overrid(e|es|ing|en)?$/.test(word)) return 'overrid';
  if (/^overload(s|ed|ing)?$/.test(word)) return 'overload';
  if (/^synchro(nous|nize|nization)?$/.test(word)) return 'sync';
  if (/^memor(y|ies)?$/.test(word)) return 'memori';
  if (/^complexit(y|ies)?$/.test(word)) return 'complex';
  if (/^structur(e|es|ed)?$/.test(word)) return 'structur';
  if (/^valu(e|es|ed)?$/.test(word)) return 'valu';

  // Common English plural / verb endings
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('es') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) return word.slice(0, -1);
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ed') && word.length > 5) return word.slice(0, -2);

  return word;
}

const topicDomainKeywords: Record<string, string[]> = {
  'Object Oriented Programming': [
    'polymorph', 'class', 'object', 'method', 'interfac', 'inherit', 'encapsul',
    'abstract', 'form', 'behav', 'instanc', 'overload', 'overrid', 'bind', 'type',
    'subclass', 'superclass', 'program', 'function', 'procedur', 'variabl', 'messag'
  ],
  'Operating Systems': [
    'process', 'thread', 'cpu', 'memori', 'execut', 'schedul', 'ram', 'disk',
    'pag', 'page', 'frame', 'deadlock', 'isolat', 'virtual', 'kernel', 'task',
    'system', 'storag', 'swap', 'multitask', 'concurr'
  ],
  'Database Systems': [
    'databas', 'dbms', 'tabl', 'relat', 'sql', 'normal', 'depend', 'transit',
    'partial', 'acid', 'atom', 'consisten', 'isolat', 'durab', 'key',
    'primari', 'foreign', 'schema', 'queri', 'record', 'column', 'row'
  ],
  'Computer Networks': [
    'network', 'osi', 'tcp', 'ip', 'udp', 'layer', 'packet', 'rout', 'router',
    'flow', 'control', 'protocol', 'window', 'ack', 'buffer', 'frame', 'switch',
    'segment', 'connect', 'transmiss', 'datalink'
  ],
  'Data Structures': [
    'tree', 'bst', 'binari', 'node', 'root', 'leaf', 'hash', 'tabl', 'collis',
    'chain', 'list', 'link', 'array', 'complex', 'search', 'element', 'index',
    'bucket', 'travers', 'queue', 'stack', 'graph'
  ]
};

export class DeterministicInterviewerService implements InterviewerService {
  normalizeQuestionText(text: string, context?: { topic?: string; questionId?: string; questionText?: string }): string {
    let norm = text.toLowerCase();

    // OS / Deadlock speech normalization (strictly scoped to Operating Systems / Deadlock context):
    const isDeadlockContext = Boolean(
      (context && (
        context.questionId === 'os-2' ||
        (context.topic === 'Operating Systems' && /deadlock|conditions?/i.test(context.questionText || '')) ||
        /deadlock/i.test(context.questionText || '')
      )) ||
      /\bdead\s*lock\b/i.test(norm) ||
      (/\b(?:condition|conditions|coffman)\b/i.test(norm) && /\b(?:hold|wait|weight|preempt|prempt|exclusion|exclusive)\b/i.test(norm)) ||
      (/\b(?:mutual\s*exclusion|circular\s*wait|hold\s*and\s*wait|no\s*preemption)\b/i.test(norm)) ||
      (/\b(?:circular\s*weight|holden\s*weight|holding\s*weight|hold\s*and\s*weight)\b/i.test(norm))
    );

    if (isDeadlockContext) {
      // 1. Hold and wait speech variants:
      norm = norm.replace(/\bhold(?:en|ing)?\s+(?:and\s+|on\s+|in\s+)?(?:weight|wait|waiting)\b/gi, ' hold and wait ');
      norm = norm.replace(/\bhold\s+(?:weight|wait)\b/gi, ' hold and wait ');
      norm = norm.replace(/\bholding\s+(?:resources?)\b/gi, ' hold and wait ');

      // 2. Circular wait speech variants:
      norm = norm.replace(/\b(?:circular|circle)\s+(?:weight|weights|waiting|wait)\b/gi, ' circular wait ');
      norm = norm.replace(/\bwait\s+in\s+(?:a\s+)?circle\b/gi, ' circular wait ');
      norm = norm.replace(/\bcycle\s+in\s+wait\b/gi, ' circular wait ');

      // 3. No preemption speech & textual variants:
      norm = norm.replace(/\b(?:no|non|without)\s+pre[\s\-]*empt(?:ion|ive)?\b/gi, ' no preemption ');
      norm = norm.replace(/\b(?:no|non|without)\s+prempt(?:ion|ive)?\b/gi, ' no preemption ');
      norm = norm.replace(/\b(?:no|non|without)\s+pre\s+emption\b/gi, ' no preemption ');
      norm = norm.replace(/\b(?:no|non|without)\s+preempt\b/gi, ' no preemption ');
      norm = norm.replace(/\b(?:cannot|can\s+not)\s+(?:be\s+)?preempt(?:ed)?\b/gi, ' no preemption ');
      norm = norm.replace(/\bno\s+(?:promotion|crimson)\b/gi, ' no preemption ');

      // 4. Mutual exclusion variants:
      norm = norm.replace(/\bmutual(?:ly)?\s+exclus(?:ion|ive)\b/gi, ' mutual exclusion ');
      norm = norm.replace(/\bnon[\s\-]+shareable(?:\s+resources?)?\b/gi, ' mutual exclusion ');

      // 5. Deadlock prevention resource ordering & integer index variants:
      norm = norm.replace(/\bassign(?:ing)?\s+(?:a\s+)?unique\s+(?:integer|index)\b/gi, ' resource ordering unique integer index ');
      norm = norm.replace(/\b(?:linear|lock)\s+ordering\b/gi, ' resource ordering ');
    }

    // Process & thread speech variants & Indian-English/Hinglish transcripts:
    norm = norm.replace(/\b(?:process\s+has\s+)?(?:on|one)\s+(?:memory|address)(?:\s+space)?\b/gi, ' own memory space ');
    norm = norm.replace(/\bapna\s+(?:khud\s+ka\s+)?(?:memory|address)(?:\s+space)?\b/gi, ' own memory space ');
    norm = norm.replace(/\bprocess\s+owns?\s+memory\b/gi, ' own memory space ');
    norm = norm.replace(/\b(?:light\s*weight|light\s+weight)\s*(?:unit|execution|process)?\b/gi, ' lightweight unit of execution ');
    norm = norm.replace(/\bchhota\s+unit\b/gi, ' lightweight unit of execution ');
    norm = norm.replace(/\bthreads?\s+shares?\s+(?:process\s+)?(?:memory|address|resources?)\b/gi, ' threads share memory resources ');
    norm = norm.replace(/\bprogram\s+(?:in\s+execution|executing|currently\s+running)\b/gi, ' program in execution ');

    // Denormalization real-world scenarios speech variants:
    norm = norm.replace(/\bhigh[\s\-]+read\s+reporting\b/gi, ' high read reporting ');
    norm = norm.replace(/\bhistorical\s+snapshots?\b/gi, ' historical snapshot ');
    norm = norm.replace(/\bdistributed\s+database(?:s)?\b/gi, ' distributed database ');
    norm = norm.replace(/\bavoid(?:ing)?\s+expensive\s+joins?\b/gi, ' avoid expensive joins ');

    // Computer Networks / OSI & protocol speech & text variants (including Indian-English phonetic transcripts):
    norm = norm.replace(/\b(o\s*s\s*i|o\s+s\s+eye|os\s+eye|o\s+s\s+i\s+model)\b/gi, ' osi ');
    norm = norm.replace(/\b(t\s*c\s*p\s*[\/\-]?\s*i\s*p|t\s+c\s+p\s+i\s+p|tcp[\/\-]ip)\b/gi, ' tcp ip ');
    norm = norm.replace(/\b(u\s*d\s*p|you\s+d\s+p)\b/gi, ' udp ');
    norm = norm.replace(/\bi\s*p\s+(address(?:ing|es)?)\b/gi, ' ip address ');
    norm = norm.replace(/\b(rooting|rowting)\b/gi, ' routing ');
    norm = norm.replace(/\b(rooter|rowter)\b/gi, ' router ');
    norm = norm.replace(/\b(pacet|pacets|pakets)\b/gi, ' packet ');
    norm = norm.replace(/\bdata[\s\-]*link\s*(?:layer)?\b/gi, ' datalink ');
    norm = norm.replace(/\bnetwork\s+layer\b/gi, ' network layer ');
    norm = norm.replace(/\b(layer\s*3|layer\s+three|third\s+layer)\b/gi, ' layer 3 ');

    // CS Acronyms speech & text equivalents:
    norm = norm.replace(/\boop\b/g, ' object oriented programming ');
    norm = norm.replace(/\bos\b/g, ' operating system ');
    norm = norm.replace(/\bdbms\b/g, ' database management system ');
    norm = norm.replace(/\bdb\b/g, ' database ');
    norm = norm.replace(/\bvm\b/g, ' virtual memory ');
    norm = norm.replace(/\bbst\b/g, ' binary search tree ');
    
    // Normal forms speech & phonetic equivalents (including "two nf", "three nf", "two enough", "tree nf"):
    norm = norm.replace(/\b(third|3\s*rd|three|tree)\s+normal\s+form\b/gi, ' 3nf ');
    norm = norm.replace(/\b(3\s*nf|three\s*nf|tree\s*nf|third\s*nf|3\s*rd\s*nf|three\s*and\s*f|3\s*and\s*f)\b/gi, ' 3nf ');
    norm = norm.replace(/\b(second|2\s*nd|two|to|too)\s+normal\s+form\b/gi, ' 2nf ');
    norm = norm.replace(/\b(2\s*nf|two\s*nf|to\s*nf|too\s*nf|second\s*nf|2\s*nd\s*nf|two\s*enough|to\s*enough|two\s*and\s*f|2\s*and\s*f)\b/gi, ' 2nf ');
    norm = norm.replace(/\b(first|1\s*st|one)\s+normal\s+form\b/gi, ' 1nf ');
    norm = norm.replace(/\b(1\s*nf|one\s*nf)\b/gi, ' 1nf ');
    norm = norm.replace(/\b(b\s*c\s*n\s*f|boyce\s+codd(?:\s+normal\s+form)?)\b/gi, ' bcnf ');
    
    // Data structures & OS speech equivalents:
    norm = norm.replace(/\b(binari|binery)\b/gi, ' binary ');
    norm = norm.replace(/\b(link|linke|linkd)\s*list\b/gi, ' linked list ');
    norm = norm.replace(/\blinklist\b/gi, ' linked list ');
    norm = norm.replace(/\bdead\s*lock\b/gi, ' deadlock ');
    norm = norm.replace(/\bmulti\s*thread(?:ing)?\b/gi, ' multithreading ');
    norm = norm.replace(/\bpoly\s*morphism\b/gi, ' polymorphism ');
    norm = norm.replace(/\bnon[\s\-]+key\b/gi, ' non key ');
    norm = norm.replace(/\bnon[\s\-]+prime\b/gi, ' non prime ');

    // Big-O complexities speech equivalents:
    // Big-O complexities speech & written equivalents:
    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?|oh\s+(?:of\s+)?)\(?\s*log\s*(?:\(\s*)?n\s*\)?\)?/gi, ' ologn ');
    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?|oh\s+(?:of\s+)?)\(?\s*log\s*in\b/gi, ' ologn ');
    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?|oh\s+(?:of\s+)?)\(?\s*login\b/gi, ' ologn ');
    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?|oh\s+(?:of\s+)?)\(?\s*logarithmic\b/gi, ' ologn ');
    norm = norm.replace(/\blogarithmic\s+(?:time|complexit(?:y|ies)|search)?\b/gi, ' ologn ');
    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?)?\(\s*log\s*n\s*\)/gi, ' ologn ');
    norm = norm.replace(/\blog\s*\(?\s*n\s*\)?\b/gi, ' ologn ');

    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?)?\(\s*1\s*\)/g, ' o1 ');
    norm = norm.replace(/\b(big\s+o\s+of\s+|big\s+o\s+|order\s+of\s+|order\s+|o\s+of\s+|o\s+)1\b/g, ' o1 ');
    norm = norm.replace(/\bconstant\s+time\b/g, ' o1 ');

    norm = norm.replace(/\b(big\s+o\s+(?:of\s+)?|order\s+(?:of\s+)?|o\s+(?:of\s+)?)?\(\s*n\s*\)/g, ' on ');
    norm = norm.replace(/\b(big\s+o\s+of\s+|big\s+o\s+|order\s+of\s+|order\s+|o\s+of\s+|o\s+)n\b/g, ' on ');
    norm = norm.replace(/\blinear\s+time\b/g, ' on ');

    // I/O equivalents:
    norm = norm.replace(/\binput\s*[\/\-]?\s*output\b/g, ' io ');
    norm = norm.replace(/\bi\s*\/\s*o\b/g, ' io ');

    // Clean punctuation
    norm = norm.replace(/[^\w\s]/g, ' ');

    // Stem each word
    const words = norm.split(/\s+/).filter(w => w.length > 0).map(stemWord);
    return words.join(' ').trim();
  }

  isSkipResponse(answer: string): boolean {
    const raw = answer.toLowerCase().replace(/['’]/g, '').replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw) return false;

    const skipPatterns = [
      /\b(i\s*dont\s*know|i\s*do\s*not\s*know)\b/,
      /\b(can\s*we\s*move\s*to\s*(?:the\s*)?next|can\s*we\s*go\s*to\s*(?:the\s*)?next)\b/,
      /\b(move\s*to\s*(?:the\s*)?next\s*question|go\s*to\s*(?:the\s*)?next\s*question|next\s*question\s*please|next\s*question)\b/,
      /\b(skip\s*(?:this\s*)?question|please\s*skip|skip\s*this|just\s*skip)\b/,
      /\b(i\s*am\s*unable\s*to\s*answer|unable\s*to\s*answer|cannot\s*answer|cant\s*answer)\b/,
      /\b(no\s*idea|pass\s*this|pass\s*question)\b/,
      /^pass$/,
      /^skip$/
    ];

    return skipPatterns.some(pat => pat.test(raw));
  }

  private checkConceptMatch(
    normalizedAnswer: string,
    answerWords: Set<string>,
    conceptStr: string,
    aliases?: string[],
    context?: { topic?: string; questionId?: string; questionText?: string }
  ): boolean {
    const candidates = [conceptStr, ...(aliases || [])];
    const stopWords = new Set([
      'a', 'an', 'the', 'is', 'are', 'in', 'of', 'to', 'for', 'it', 'its', 'has', 'have',
      'there', 'means', 'should', 'not', 'no', 'with', 'by', 'as', 'on', 'at', 'that', 'this',
      'and', 'or', 'be', 'ek', 'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein',
      'hota', 'hoti', 'hote', 'karta', 'karti', 'karte', 'bhi', 'toh', 'aur', 'yeh', 'woh', 'liye'
    ]);

    for (const candidate of candidates) {
      const normCand = this.normalizeQuestionText(candidate, context);
      if (!normCand) continue;

      // 1. Exact normalized phrase match with word boundaries
      const candWords = normCand.split(' ');
      if (candWords.length > 1) {
        if (` ${normalizedAnswer} `.includes(` ${normCand} `)) {
          return true;
        }
      } else {
        if (answerWords.has(normCand)) {
          return true;
        }
      }

      // 2. Multi-word token match (requires multiple distinct tokens)
      const candTokens = candWords.filter(w => !stopWords.has(w) && w.length > 1);
      if (candTokens.length > 1 && candTokens.every(w => answerWords.has(w))) {
        return true;
      }
    }

    const normConcept = this.normalizeQuestionText(conceptStr);

    // Composite logic for 2NF/3NF normal forms
    if (normConcept.includes('2nf') && normConcept.includes('partial') && normConcept.includes('depend')) {
      if (answerWords.has('2nf') && answerWords.has('partial') && answerWords.has('depend')) {
        return true;
      }
    }
    if (normConcept.includes('3nf') && normConcept.includes('transit') && normConcept.includes('depend')) {
      if (answerWords.has('3nf') && answerWords.has('transit') && answerWords.has('depend')) {
        return true;
      }
    }

    // Composite logic for Virtual Memory physical limitations
    if (normConcept.includes('physic') && (normConcept.includes('limit') || normConcept.includes('ram') || normConcept.includes('memori'))) {
      const hasMemoryTerm = answerWords.has('ram') || answerWords.has('memori') || normalizedAnswer.includes('address space');
      const hasLimitTerm = answerWords.has('insuffici') || answerWords.has('limit') || answerWords.has('larger') || answerWords.has('exceed') || answerWords.has('overcom') || normalizedAnswer.includes('not enough');
      if (hasMemoryTerm && hasLimitTerm) {
        return true;
      }
      if (normalizedAnswer.includes('address space larger') || normalizedAnswer.includes('without requir all page') || normalizedAnswer.includes('run without all')) {
        return true;
      }
    }

    // Composite logic for Hash table chaining collision resolution
    if ((normConcept.includes('chain') || normConcept.includes('collis')) && (normConcept.includes('list') || normConcept.includes('store') || normConcept.includes('resolv'))) {
      const mentionsList = (answerWords.has('link') && answerWords.has('list')) || answerWords.has('bucket') || answerWords.has('chain');
      const mentionsStoreOrIndexOrCollis = answerWords.has('store') || answerWords.has('collis') || answerWords.has('index') || answerWords.has('element');
      if (mentionsList && mentionsStoreOrIndexOrCollis) {
        return true;
      }
    }

    // Composite logic for BST average search complexity
    if (normConcept.includes('ologn') || (normConcept.includes('search') && normConcept.includes('complex'))) {
      if (answerWords.has('ologn') || answerWords.has('logarithm')) {
        return true;
      }
      const hasComplexityTerm = answerWords.has('complex') || answerWords.has('time') || answerWords.has('search') || answerWords.has('averag') || answerWords.has('order');
      const hasLogTerm = answerWords.has('log') || answerWords.has('ologn') || answerWords.has('logarithm') || normalizedAnswer.includes('log n') || normalizedAnswer.includes('login') || normalizedAnswer.includes('log in');
      if (hasComplexityTerm && hasLogTerm && (answerWords.has('n') || answerWords.has('in') || answerWords.has('ologn') || answerWords.has('logarithm') || normalizedAnswer.includes('login') || normalizedAnswer.includes('log in'))) {
        return true;
      }
    }

    // Composite logic for Deadlock necessary conditions (os-2)
    if (normConcept.includes('hold') && (normConcept.includes('wait') || normConcept.includes('weight'))) {
      if (
        normalizedAnswer.includes('hold and wait') ||
        normalizedAnswer.includes('hold and weight') ||
        normalizedAnswer.includes('holden weight') ||
        normalizedAnswer.includes('holding weight') ||
        normalizedAnswer.includes('hold on wait') ||
        ((answerWords.has('hold') || answerWords.has('holden') || answerWords.has('holding')) && (answerWords.has('wait') || answerWords.has('weight')))
      ) {
        return true;
      }
    }

    if (
      !normConcept.includes('order') &&
      !normConcept.includes('hierarchi') &&
      normConcept.includes('circular') &&
      (normConcept.includes('wait') || normConcept.includes('weight') || normConcept.includes('depend'))
    ) {
      if (
        normalizedAnswer.includes('circular wait') ||
        normalizedAnswer.includes('circular weight') ||
        normalizedAnswer.includes('circular waiting') ||
        ((answerWords.has('circular') || answerWords.has('circle')) && (answerWords.has('wait') || answerWords.has('weight') || answerWords.has('depend')))
      ) {
        return true;
      }
    }

    if (normConcept.includes('preempt') || normConcept.includes('prempt')) {
      if (
        normalizedAnswer.includes('no preemption') ||
        normalizedAnswer.includes('no premption') ||
        normalizedAnswer.includes('without preemption') ||
        normalizedAnswer.includes('cannot preempt') ||
        normalizedAnswer.includes('non preemption') ||
        normalizedAnswer.includes('no promotion') ||
        normalizedAnswer.includes('no crimson') ||
        ((answerWords.has('no') || answerWords.has('non') || answerWords.has('without') || answerWords.has('cannot')) && (answerWords.has('preempt') || answerWords.has('prempt')))
      ) {
        return true;
      }
    }

    if (normConcept.includes('mutual') && normConcept.includes('exclus')) {
      if (
        normalizedAnswer.includes('mutual exclusion') ||
        normalizedAnswer.includes('mutually exclusive') ||
        normalizedAnswer.includes('mutual exclusive') ||
        normalizedAnswer.includes('non shareable') ||
        (answerWords.has('mutual') && (answerWords.has('exclus') || answerWords.has('exclusion') || answerWords.has('exclusive')))
      ) {
        return true;
      }
    }

    // Composite logic for Process own memory space / address space (os-1)
    if (
      normConcept.includes('process') &&
      normConcept.includes('own') &&
      (normConcept.includes('memori') || normConcept.includes('address') || normConcept.includes('space'))
    ) {
      const mentionsProcess = answerWords.has('process') || normalizedAnswer.includes('process');
      const mentionsMemoryOrAddress = answerWords.has('memori') || answerWords.has('address') || answerWords.has('space');
      const mentionsOwnOrIsolated =
        answerWords.has('own') ||
        answerWords.has('separ') ||
        answerWords.has('isolat') ||
        answerWords.has('privat') ||
        answerWords.has('dedic') ||
        answerWords.has('independ') ||
        answerWords.has('distinct') ||
        answerWords.has('apna') ||
        normalizedAnswer.includes('own memory') ||
        normalizedAnswer.includes('own address') ||
        normalizedAnswer.includes('separate memory') ||
        normalizedAnswer.includes('separate address') ||
        normalizedAnswer.includes('on memori') ||
        normalizedAnswer.includes('on address') ||
        normalizedAnswer.includes('each process has memori');
      if (mentionsProcess && mentionsMemoryOrAddress && mentionsOwnOrIsolated) {
        return true;
      }
    }

    // Composite logic for Deadlock prevention resource ordering / hierarchy (os-2 follow-up)
    if (
      (normConcept.includes('order') || normConcept.includes('hierarchi') || normConcept.includes('index') || normConcept.includes('prevent')) &&
      (normConcept.includes('resourc') || normConcept.includes('lock') || normConcept.includes('circular') || normConcept.includes('wait'))
    ) {
      const hasOrderingTerm =
        answerWords.has('order') ||
        answerWords.has('hierarchi') ||
        answerWords.has('index') ||
        answerWords.has('integ') ||
        answerWords.has('linear') ||
        answerWords.has('numer') ||
        answerWords.has('increas') ||
        normalizedAnswer.includes('greater than') ||
        normalizedAnswer.includes('assign unique') ||
        normalizedAnswer.includes('unique integer') ||
        normalizedAnswer.includes('unique index');
      const hasResourceTerm =
        answerWords.has('resourc') ||
        answerWords.has('lock') ||
        answerWords.has('request') ||
        answerWords.has('hold') ||
        answerWords.has('deadlock');
      if (hasOrderingTerm && hasResourceTerm) {
        return true;
      }
      if (
        ((answerWords.has('mutual') && answerWords.has('exclus')) || answerWords.has('preempt')) &&
        (answerWords.has('hard') || answerWords.has('difficult') || answerWords.has('cannot') || answerWords.has('elimin') || answerWords.has('impractic'))
      ) {
        return true;
      }
    }

    // Composite logic for Denormalization scenarios (dbms-1 follow-up)
    if (
      normConcept.includes('scenario') ||
      normConcept.includes('report') ||
      normConcept.includes('snapshot') ||
      normConcept.includes('distribut') ||
      normConcept.includes('nosql')
    ) {
      const hasScenarioTerm =
        answerWords.has('report') ||
        answerWords.has('analyt') ||
        answerWords.has('snapshot') ||
        answerWords.has('invoic') ||
        answerWords.has('distribut') ||
        answerWords.has('nosql') ||
        answerWords.has('shard') ||
        answerWords.has('warehous') ||
        answerWords.has('dashboard') ||
        answerWords.has('redund') ||
        answerWords.has('overhead') ||
        normalizedAnswer.includes('historical snapshot') ||
        normalizedAnswer.includes('high read') ||
        normalizedAnswer.includes('read heavy') ||
        normalizedAnswer.includes('write overhead') ||
        normalizedAnswer.includes('point in time') ||
        normalizedAnswer.includes('audit log');
      if (hasScenarioTerm) {
        return true;
      }
    }

    // Composite logic for Denormalization read performance / avoiding joins
    if (
      normConcept.includes('read') &&
      (normConcept.includes('perform') || normConcept.includes('join'))
    ) {
      const hasReadTerm =
        answerWords.has('read') ||
        answerWords.has('queri') ||
        answerWords.has('perform') ||
        answerWords.has('fast') ||
        answerWords.has('speed') ||
        answerWords.has('optim') ||
        answerWords.has('slow') ||
        answerWords.has('latenc') ||
        answerWords.has('avoid') ||
        answerWords.has('cross') ||
        answerWords.has('elimin') ||
        answerWords.has('reduc') ||
        normalizedAnswer.includes('too slow') ||
        normalizedAnswer.includes('cross node') ||
        normalizedAnswer.includes('impossible');
      const hasJoinOrPerfTerm =
        answerWords.has('join') ||
        answerWords.has('perform') ||
        answerWords.has('expens') ||
        answerWords.has('read');
      if (hasReadTerm && hasJoinOrPerfTerm) {
        return true;
      }
    }

    return false;
  }

  evaluateAnswer(answer: string, question: Question, turnId?: string): DetailedEvaluation {
    // 1. Check for student SKIP request
    if (this.isSkipResponse(answer)) {
      return {
        level: 'WEAK',
        score: 0,
        matchedConcepts: [],
        missingConcepts: [],
        reason: 'Question was skipped by the student.',
        relevance: 'RELEVANT',
        disposition: 'SKIPPED',
        topic: question.topic,
        questionId: question.id,
        turnId
      };
    }

    const questionContext = {
      topic: question.topic,
      questionId: question.id,
      questionText: question.text,
    };
    const normalizedAnswer = this.normalizeQuestionText(answer, questionContext);
    const answerWords = new Set(normalizedAnswer.split(' ').filter(w => w.length > 0));
    
    let totalWeight = 0;
    let earnedWeight = 0;
    const matchedConcepts: string[] = [];
    const missingConcepts: string[] = [];

    for (const exp of question.expectedConcepts) {
      const weight = exp.weight !== undefined ? exp.weight : (100 / question.expectedConcepts.length);
      totalWeight += weight;

      const matched = this.checkConceptMatch(
        normalizedAnswer,
        answerWords,
        exp.concept,
        exp.aliases,
        questionContext
      );

      if (matched) {
        earnedWeight += weight;
        matchedConcepts.push(exp.concept);
      } else {
        missingConcepts.push(exp.concept);
      }
    }

    // OFF-TOPIC Check:
    const questionStopWords = new Set(['what', 'is', 'the', 'difference', 'between', 'a', 'and', 'explain', 'how', 'does', 'work', 'why', 'are', 'in', 'an', 'of', 'its', 'average', 'to', 'for', 'which', 'with', 'using', 'can', 'you']);
    const qStemmedTokens = this.normalizeQuestionText(question.text)
      .split(' ')
      .filter(w => !questionStopWords.has(w) && w.length > 2);

    const topicStemmedTokens = this.normalizeQuestionText(question.topic)
      .split(' ')
      .filter(w => w.length > 2);

    const conceptTokens: string[] = [];
    for (const exp of question.expectedConcepts) {
      const allStr = [exp.concept, ...(exp.aliases || [])].join(' ');
      const words = this.normalizeQuestionText(allStr)
        .split(' ')
        .filter(w => !questionStopWords.has(w) && w.length > 2);
      conceptTokens.push(...words);
    }

    const domainKeywords = new Set([
      ...qStemmedTokens,
      ...topicStemmedTokens,
      ...conceptTokens,
      ...(topicDomainKeywords[question.topic] || [])
    ]);
    const hasDomainKeyword = Array.from(domainKeywords).some(k => answerWords.has(k));
    const isRelevant = matchedConcepts.length > 0 || hasDomainKeyword;

    if (!isRelevant) {
      let offTopicReason = "Answer appears unrelated to the question.";
      const lowerQ = question.text.toLowerCase();
      const topic = question.topic;

      // Ensure OFF-TOPIC feedback strictly uses the CURRENT question's topic & expected concepts:
      if (topic === 'Computer Networks' || lowerQ.includes('osi') || lowerQ.includes('routing')) {
        offTopicReason = "The response does not address network layers, routing, or OSI.";
      } else if (topic === 'Database Systems' || lowerQ.includes('2nf') || lowerQ.includes('3nf') || lowerQ.includes('normal form')) {
        offTopicReason = "The response does not address normal forms or database dependencies.";
      } else if (lowerQ.includes('process') && lowerQ.includes('thread')) {
        offTopicReason = "The response does not address processes, threads, execution, or memory.";
      } else if (lowerQ.includes('virtual memory')) {
        offTopicReason = "The response does not address virtual memory, paging, or RAM limitations.";
      } else if (topic === 'Data Structures' || lowerQ.includes('tree') || lowerQ.includes('bst')) {
        offTopicReason = "The response does not address trees, nodes, or search complexities.";
      } else if (topic === 'Object Oriented Programming' || lowerQ.includes('polymorph')) {
        offTopicReason = "The response does not address polymorphism, methods, or object-oriented concepts.";
      } else if (question.expectedConcepts && question.expectedConcepts.length > 0) {
        offTopicReason = `The response does not address the expected concepts (${question.expectedConcepts.map(c => c.concept).join(', ')}).`;
      }

      return {
        level: 'WEAK',
        score: 0,
        matchedConcepts: [],
        missingConcepts: [],
        reason: offTopicReason,
        relevance: 'OFF_TOPIC',
        disposition: 'OFF_TOPIC',
        topic: question.topic,
        questionId: question.id,
        turnId
      };
    }

    if (matchedConcepts.length === 0) {
      // The answer discusses the subject/topic domain, but omitted the required expected concepts.
      // E.g., defining polymorphism without explaining method overloading and overriding.
      const isOopPolymorphism = question.id === 'oop-1' || question.text.toLowerCase().includes('polymorph');
      const mentionsPolymorphismCore = isOopPolymorphism && (
        answerWords.has('polymorph') ||
        answerWords.has('interfac') ||
        answerWords.has('form') ||
        answerWords.has('behav') ||
        answerWords.has('object') ||
        answerWords.has('class')
      );

      if (isOopPolymorphism && mentionsPolymorphismCore) {
        return {
          level: 'PARTIAL',
          score: 2,
          matchedConcepts: [],
          missingConcepts,
          reason: 'Relevant definition of polymorphism, but incomplete. You omitted the distinction between compile-time polymorphism (method overloading) and run-time polymorphism (method overriding).',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
          topic: question.topic,
          questionId: question.id,
          turnId
        };
      }

      // Check for Virtual Memory conceptual understanding (sandbox / virtual addressing / memory beyond physical memory)
      const isVirtualMemory = question.id === 'os-3' || question.text.toLowerCase().includes('virtual memory');
      const lowerRawAnswer = answer.toLowerCase();
      const mentionsVmConceptual = isVirtualMemory && (
        lowerRawAnswer.includes('sandbox') ||
        lowerRawAnswer.includes('virtual environment') ||
        lowerRawAnswer.includes('virtual address') ||
        lowerRawAnswer.includes('logical address') ||
        lowerRawAnswer.includes('address translation') ||
        lowerRawAnswer.includes('address space') ||
        lowerRawAnswer.includes('not have physical memory') ||
        lowerRawAnswer.includes('does not have physical') ||
        lowerRawAnswer.includes('beyond physical memory') ||
        lowerRawAnswer.includes('beyond physical ram') ||
        lowerRawAnswer.includes('memory which is does not exist') ||
        lowerRawAnswer.includes('memory which does not exist') ||
        lowerRawAnswer.includes('memory that does not exist') ||
        lowerRawAnswer.includes('illusion of memory') ||
        lowerRawAnswer.includes('illusion of large memory') ||
        (answerWords.has('virtual') && (answerWords.has('environ') || answerWords.has('address') || answerWords.has('space') || answerWords.has('sandbox')))
      );

      if (isVirtualMemory && mentionsVmConceptual) {
        return {
          level: 'PARTIAL',
          score: 2,
          matchedConcepts: [],
          missingConcepts,
          reason: 'Identified virtual memory conceptually as an abstract environment providing memory beyond physical RAM (sandbox/virtual addressing), but omitted technical mechanisms: disk-backed paging (using secondary storage as an extension of RAM), page faults, and physical memory limit management.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
          topic: question.topic,
          questionId: question.id,
          turnId
        };
      }

      if (isVirtualMemory) {
        return {
          level: 'WEAK',
          score: 1,
          matchedConcepts: [],
          missingConcepts,
          reason: 'The answer is vague and lacks core concepts. Virtual memory requires understanding virtual addressing, disk-backed paging (using secondary storage as an extension of RAM), page faults, and overcoming physical RAM limitations.',
          relevance: 'RELEVANT',
          disposition: 'ANSWERED',
          topic: question.topic,
          questionId: question.id,
          turnId
        };
      }

      return {
        level: 'WEAK',
        score: 1,
        matchedConcepts: [],
        missingConcepts,
        reason: `The answer is on topic but lacked the required core concepts. We expected concepts like: ${missingConcepts.slice(0, 2).join(', ')}.`,
        relevance: 'RELEVANT',
        disposition: 'ANSWERED',
        topic: question.topic,
        questionId: question.id,
        turnId
      };
    }

    const coverage = totalWeight > 0 ? (earnedWeight / totalWeight) : 1;
    let level: Evaluation = 'WEAK';
    let score = 1;
    let reason = '';

    const matchedCountStr = matchedConcepts.length === 1 ? '1 core concept' : `${matchedConcepts.length} core concepts`;
    const missingCountStr = missingConcepts.length === 1 ? '1 key point' : `${missingConcepts.length} key points`;

    if (coverage >= 0.7) {
      level = 'STRONG';
      // A 5/5 is acceptable if the question intentionally has one sufficient core concept and the answer demonstrates it completely.
      // For questions requiring multiple core concepts, one matched concept must not automatically produce 5/5.
      if (coverage >= 0.9 && (question.expectedConcepts.length <= 1 || matchedConcepts.length > 1)) {
        score = 5;
      } else {
        score = 4;
      }
      reason = `Excellent answer. You correctly identified ${matchedCountStr}.`;
    } else if (coverage >= 0.28) {
      level = 'PARTIAL';
      score = coverage >= 0.5 ? 3 : 2;
      reason = `Good start, but missing some depth. You identified ${matchedCountStr}, but missed ${missingCountStr}.`;
    } else {
      level = 'WEAK';
      score = 1;
      reason = `The answer lacked the necessary core concepts. We expected concepts like: ${missingConcepts.slice(0, 2).join(', ')}.`;
    }

    // Guard for BST question (ds-1): average search time complexity O(log n) is essential.
    // Missing this concept must reduce the score appropriately. Do not award STRONG solely because tree ordering is explained.
    if (question.id === 'ds-1' && missingConcepts.includes('Average search O(log n)')) {
      if (level === 'STRONG') {
        level = 'PARTIAL';
        score = Math.min(score, 3);
      }
      reason = `Good explanation of BST structure and ordering, but missing the required average search time complexity O(log n).`;
    }

    return {
      level,
      score,
      matchedConcepts,
      missingConcepts,
      reason,
      relevance: 'RELEVANT',
      disposition: 'ANSWERED',
      topic: question.topic,
      questionId: question.id,
      turnId
    };
  }

  identifyStrongestTopic(turns: VivaTurn[]): {
    topic: string;
    score: number;
    strongCount: number;
    reason: string;
    scores: Record<string, number>;
  } {
    const topicStats: Record<string, { totalScore: number; count: number; strongCount: number; matchedCount: number }> = {};

    for (const turn of turns) {
      const q = turn.question;
      if (q.id === 'warmup-opener' || q.id === 'wrapup-close' || q.phase === 'WARMUP' || q.phase === 'WRAPUP') {
        continue;
      }
      const ev = turn.answer?.evaluation;
      if (!ev || ev.disposition === 'SKIPPED' || ev.relevance === 'OFF_TOPIC') {
        continue;
      }

      const topic = q.topic;
      if (!topicStats[topic]) {
        topicStats[topic] = { totalScore: 0, count: 0, strongCount: 0, matchedCount: 0 };
      }
      topicStats[topic].totalScore += ev.score || 0;
      topicStats[topic].count += 1;
      if (ev.level === 'STRONG') topicStats[topic].strongCount += 1;
      topicStats[topic].matchedCount += (ev.matchedConcepts?.length || 0);
    }

    const topicScores: Record<string, number> = {};
    let bestTopic = 'Operating Systems';
    let highestScore = -1;
    let bestMatched = -1;

    for (const [t, stat] of Object.entries(topicStats)) {
      const avg = stat.count > 0 ? stat.totalScore / stat.count : 0;
      topicScores[t] = Math.round(avg * 10) / 10;
      const scoreWeight = stat.totalScore * 10 + avg + stat.strongCount * 5;
      if (scoreWeight > highestScore || (scoreWeight === highestScore && stat.matchedCount > bestMatched)) {
        highestScore = scoreWeight;
        bestMatched = stat.matchedCount;
        bestTopic = t;
      }
    }

    let reason: string;
    if (Object.keys(topicStats).length === 0) {
      reason = 'Selected Operating Systems as the best-supported topic from available answers based on initial fundamentals evaluation.';
    } else {
      const stat = topicStats[bestTopic];
      const avg = (stat.totalScore / stat.count).toFixed(1);
      reason = `Selected ${bestTopic} as strongest demonstrated topic based on performance in Fundamentals (average score: ${avg}/5 with ${stat.strongCount} strong answer${stat.strongCount === 1 ? '' : 's'}).`;
    }

    return {
      topic: bestTopic,
      score: topicScores[bestTopic] ?? 0,
      strongCount: topicStats[bestTopic]?.strongCount ?? 0,
      reason,
      scores: topicScores,
    };
  }

  private createSyntheticFollowUp(lastTurn: VivaTurn, usedTexts: Set<string>): Question | null {
    const currentTopic = lastTurn.question.topic;
    const depth = lastTurn.question.followUpDepth || 0;
    const syntheticId = `followup-${currentTopic.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Date.now()}`;
    const feedbackStr = `You are on the right track, but missed a few details.`;
    const questionText = `Can you explain more about ${currentTopic}?`;

    const topicFollowUpConcepts: Record<string, ExpectedConcept[]> = {
      'Operating Systems': [
        {
          concept: 'process management / CPU scheduling',
          weight: 35,
          aliases: ['process management', 'cpu scheduling', 'process scheduling', 'scheduling', 'multitasking', 'threads', 'process and thread management']
        },
        {
          concept: 'memory management',
          weight: 35,
          aliases: ['memory management', 'virtual memory', 'allocation', 'paging', 'allocating memory', 'address space', 'ram']
        },
        {
          concept: 'resource allocation / hardware abstraction',
          weight: 30,
          aliases: ['resource allocation', 'hardware abstraction', 'device management', 'file system', 'io management', 'resource management', 'system calls']
        }
      ],
      'Database Systems': [
        {
          concept: 'data storage and transactions',
          weight: 50,
          aliases: ['transactions', 'acid properties', 'data storage', 'tables', 'queries']
        },
        {
          concept: 'normalization and data integrity',
          weight: 50,
          aliases: ['normalization', 'data integrity', 'keys', 'relationships', 'normal forms']
        }
      ],
      'Computer Networks': [
        {
          concept: 'layered network architecture',
          weight: 50,
          aliases: ['osi model', 'tcp ip', 'network layers', 'protocol stack']
        },
        {
          concept: 'routing and data transmission',
          weight: 50,
          aliases: ['routing', 'packets', 'ip addressing', 'switching', 'transmission']
        }
      ],
      'Data Structures': [
        {
          concept: 'data organization and structures',
          weight: 50,
          aliases: ['data organization', 'trees', 'arrays', 'lists', 'hash tables']
        },
        {
          concept: 'algorithm time and space complexity',
          weight: 50,
          aliases: ['complexity', 'time complexity', 'space complexity', 'big o', 'search time']
        }
      ],
      'Object Oriented Programming': [
        {
          concept: 'encapsulation and abstraction',
          weight: 50,
          aliases: ['encapsulation', 'abstraction', 'classes', 'objects', 'data hiding']
        },
        {
          concept: 'inheritance and polymorphism',
          weight: 50,
          aliases: ['inheritance', 'polymorphism', 'overriding', 'overloading']
        }
      ]
    };

    const expectedConcepts = topicFollowUpConcepts[currentTopic] || [
      {
        concept: `core principles of ${currentTopic}`,
        weight: 100,
        aliases: [currentTopic.toLowerCase(), 'fundamentals', 'concepts', 'principles']
      }
    ];

    const candidateFollowUp: Question = {
      id: syntheticId,
      subject: lastTurn.question.subject,
      topic: currentTopic,
      text: questionText,
      difficulty: 'easy',
      expectedConcepts,
      parentQuestionId: lastTurn.question.id,
      isFollowUp: true,
      followUpDepth: depth + 1,
      feedback: feedbackStr,
      phase: 'FUNDAMENTALS',
    };

    if (!usedTexts.has(this.normalizeQuestionText(candidateFollowUp.text))) {
      return candidateFollowUp;
    }
    return null;
  }

  private getMeaningfulFollowUp(lastTurn: VivaTurn, isAvailable: (q: Question) => boolean): Question | null {
    const parentId = lastTurn.question.id;
    const parentTopic = lastTurn.question.topic;

    const followUpMap: Record<string, { text: string; feedback: string; expectedConcepts: ExpectedConcept[] }> = {
      'os-1': {
        text: 'Follow-up: How does context switching overhead differ between two threads of the same process versus two distinct processes?',
        feedback: 'You are on the right track. Thank you for your answer on process and thread basics.',
        expectedConcepts: [
          {
            concept: 'thread switch stays in same address space / no TLB flush',
            weight: 50,
            aliases: ['same address space', 'no tlb flush', 'same memory space', 'no page table change', 'faster', 'registers only']
          },
          {
            concept: 'process switch requires changing virtual memory mappings / page tables',
            weight: 50,
            aliases: ['change page tables', 'tlb flush', 'different address space', 'higher overhead', 'cache invalidate']
          }
        ]
      },
      'os-2': {
        text: 'Follow-up: In modern operating systems, which of the four Coffman conditions is most commonly attacked to prevent deadlocks, and why?',
        feedback: 'You are on the right track. Thank you for explaining the deadlock conditions.',
        expectedConcepts: [
          {
            concept: 'circular wait is the condition attacked',
            weight: 50,
            aliases: [
              'circular wait',
              'circular weight',
              'circle wait',
              'circle weight',
              'circular waiting',
              'attacking circular wait',
              'circular wait condition',
              'circular wait is attacked',
              'circular weight is attacked',
              'circular weight condition'
            ]
          },
          {
            concept: 'resource ordering or integer indexing hierarchy',
            weight: 50,
            aliases: [
              'resource ordering',
              'linear ordering',
              'lock ordering',
              'hierarchy',
              'order locks',
              'total ordering',
              'assign index',
              'assigning an index',
              'unique integer',
              'integer index',
              'increasing order',
              'greater than',
              'greater index',
              'resource index',
              'numerical order',
              'acquire in order',
              'request in order',
              'easiest to implement',
              'mutual exclusion cannot eliminate',
              'preemption difficult',
              'hardware cannot be shared'
            ]
          }
        ]
      },
      'dbms-1': {
        text: 'Follow-up: In what real-world scenarios might a database architect intentionally choose to denormalize tables down to 2NF or 1NF?',
        feedback: 'You are on the right track. Thank you for explaining normalization.',
        expectedConcepts: [
          {
            concept: 'read performance optimization / avoiding expensive joins',
            weight: 50,
            aliases: [
              'read performance',
              'avoid joins',
              'avoiding joins',
              'faster queries',
              'read heavy',
              'reduce joins',
              'query performance',
              'performance optimization',
              'expensive joins',
              'eliminating joins',
              'read intensive'
            ]
          },
          {
            concept: 'real-world scenarios: reporting/analytics, historical snapshots, or distributed databases',
            weight: 50,
            aliases: [
              'historical snapshots',
              'historical snapshot',
              'snapshots',
              'invoices',
              'invoice',
              'reporting',
              'high-read reporting',
              'high read reporting',
              'analytics',
              'analytical queries',
              'olap',
              'data warehouse',
              'data warehousing',
              'dashboards',
              'distributed database',
              'distributed databases',
              'distributed database scenarios',
              'distributed systems',
              'nosql',
              'sharded',
              'sharding',
              'microservices',
              'point in time',
              'audit logs',
              'tradeoff with write overhead',
              'redundancy',
              'duplicate data',
              'write overhead',
              'storage',
              'data inconsistency risk'
            ]
          }
        ]
      },
      'cn-1': {
        text: 'Follow-up: Why does DNS primarily use UDP on port 53 rather than TCP, and when does it fall back to TCP?',
        feedback: 'You are on the right track. Thank you for your networking answer.',
        expectedConcepts: [
          {
            concept: 'udp is connectionless with low overhead for small queries',
            weight: 60,
            aliases: ['low overhead', 'connectionless', 'fast', 'no handshake', 'small packet', 'under 512 bytes']
          },
          {
            concept: 'tcp fallback for large responses (DNSSEC / zone transfer > 512 bytes)',
            weight: 40,
            aliases: ['tcp fallback', 'zone transfer', 'dnssec', 'over 512 bytes', 'truncated packet', 'tc bit']
          }
        ]
      },
      'ds-1': {
        text: 'Follow-up: How does an in-order traversal of a binary search tree naturally produce the elements in ascending sorted order?',
        feedback: 'You are on the right track. Thank you for explaining binary search trees.',
        expectedConcepts: [
          {
            concept: 'traversal visits left subtree, current node, then right subtree',
            weight: 60,
            aliases: ['left root right', 'left node right', 'visit left first', 'in order traversal', 'recursive traversal']
          },
          {
            concept: 'left is always smaller and right is always greater by BST invariant',
            weight: 40,
            aliases: ['bst property', 'left smaller right greater', 'sorted order', 'bst invariant']
          }
        ]
      },
      'oop-1': {
        text: 'Follow-up: What is the core difference between an abstract class and an interface when designing polymorphic hierarchies?',
        feedback: 'You are on the right track. Thank you for explaining polymorphism.',
        expectedConcepts: [
          {
            concept: 'interface defines contract / multiple inheritance allowed',
            weight: 50,
            aliases: ['contract', 'multiple inheritance', 'no state', 'implements', 'methods only', 'can implement multiple']
          },
          {
            concept: 'abstract class can have state, constructors, and partial implementation',
            weight: 50,
            aliases: ['state', 'instance variables', 'constructor', 'partial implementation', 'single inheritance', 'is-a']
          }
        ]
      }
    };

    const entry = followUpMap[parentId];
    if (entry) {
      const q: Question = {
        id: `followup-${parentId}-${Date.now()}`,
        subject: lastTurn.question.subject,
        topic: parentTopic,
        text: entry.text,
        difficulty: 'medium',
        expectedConcepts: entry.expectedConcepts,
        parentQuestionId: parentId,
        isFollowUp: true,
        followUpDepth: 1,
        feedback: entry.feedback,
        phase: 'FUNDAMENTALS',
      };
      if (isAvailable(q)) return q;
    }

    return null;
  }

  async generateNextQuestion(
    currentPhase: string,
    turns: VivaTurn[],
    availableQuestions: Question[],
    lastTurn?: VivaTurn
  ): Promise<Question | null> {
    const phase = phaseService.normalizePhase(currentPhase);

    // Terminal or scoring phase: do not accept new interview questions
    if (phase === 'SCORING' || phase === 'COMPLETE') {
      return null;
    }

    const usedIds = new Set(turns.map(t => t.question.id));
    const usedTexts = new Set(turns.map(t => this.normalizeQuestionText(t.question.text)));

    const isAvailable = (q: Question) => {
      if (usedIds.has(q.id)) {
        return false;
      }
      if (usedTexts.has(this.normalizeQuestionText(q.text))) {
        return false;
      }
      return true;
    };

    const currentTopic = lastTurn?.question.topic;

    // 1. WARMUP PHASE (00:00 - 01:00)
    if (phase === 'WARMUP') {
      const hasWarmupTurn = turns.some(t => t.question.id === 'warmup-opener' || t.phase === 'WARMUP');
      if (!hasWarmupTurn && !usedIds.has(warmupQuestion.id)) {
        return { ...warmupQuestion, isFollowUp: false, followUpDepth: 0, phase: 'WARMUP' };
      }
      // If student already answered warmup opener, do not repeat warmup question; advance directly into Fundamentals!
    }

    // 2. WRAPUP PHASE (13:00 - 14:30)
    if (phase === 'WRAPUP') {
      const hasWrapupTurn = turns.some(t => t.question.id === 'wrapup-close' || t.phase === 'WRAPUP');
      if (!hasWrapupTurn && !usedIds.has(wrapupQuestion.id)) {
        return { ...wrapupQuestion, isFollowUp: false, followUpDepth: 0, phase: 'WRAPUP' };
      }
      // Wrapup question already answered: close questions and transition to scoring
      return null;
    }

    // 3. APPLIED_PROBLEM PHASE (10:00 - 13:00)
    if (phase === 'APPLIED_PROBLEM') {
      const strongest = this.identifyStrongestTopic(turns);
      const aligned = appliedProblems.find(q => q.topic === strongest.topic && isAvailable(q));
      const candidate = aligned || appliedProblems.find(isAvailable) || null;
      if (candidate) {
        return { ...candidate, isFollowUp: false, followUpDepth: 0, phase: 'APPLIED_PROBLEM' };
      }
    }

    // 4. DEPTH PHASE (05:00 - 10:00)
    if (phase === 'DEPTH') {
      // Check if last turn in DEPTH was partial and needs topic synthetic follow-up (supporting regression test)
      if (
        lastTurn &&
        lastTurn.answer &&
        lastTurn.answer.evaluation &&
        lastTurn.answer.evaluation.level === 'PARTIAL' &&
        (lastTurn.question.followUpDepth || 0) < 1
      ) {
        const synthetic = this.createSyntheticFollowUp(lastTurn, usedTexts);
        if (synthetic) {
          return { ...synthetic, phase: 'DEPTH' };
        }
      }

      const strongest = this.identifyStrongestTopic(turns);

      // If student reached follow-up limit in currentTopic without demonstrating strong mastery,
      // transition to another approved topic candidate
      if (
        strongest.strongCount === 0 &&
        lastTurn &&
        (lastTurn.question.followUpDepth || 0) >= 1 &&
        lastTurn.question.topic === strongest.topic
      ) {
        const otherTopicCandidates = availableQuestions.filter(
          q => q.topic !== currentTopic && isAvailable(q) && q.id !== 'warmup-opener' && q.id !== 'wrapup-close' && !q.id.startsWith('applied-')
        );
        if (otherTopicCandidates.length > 0) {
          const core = otherTopicCandidates.filter(q => q.difficulty === 'easy' || q.difficulty === 'medium');
          const pool = core.length > 0 ? core : otherTopicCandidates;
          return {
            ...pool[0],
            isFollowUp: false,
            followUpDepth: 0,
            phase: 'DEPTH',
            depthSelectionReason: 'Transitioning to new approved topic after follow-up depth limit reached.',
          };
        }
      }

      const depthPool = depthQuestionsByTopic[strongest.topic] || [];
      const unusedDepthQ = depthPool.find(isAvailable);
      if (unusedDepthQ) {
        return {
          ...unusedDepthQ,
          isFollowUp: false,
          followUpDepth: 0,
          phase: 'DEPTH',
          depthSelectionReason: strongest.reason,
        };
      }
      // If pool for strongest topic is exhausted, try candidate hard/medium in same topic from availableQuestions
      const sameTopicCandidates = availableQuestions.filter(q => q.topic === strongest.topic && isAvailable(q));
      if (sameTopicCandidates.length > 0) {
        const hardQ = sameTopicCandidates.find(q => q.difficulty === 'hard') || sameTopicCandidates[0];
        return {
          ...hardQ,
          isFollowUp: false,
          followUpDepth: 0,
          phase: 'DEPTH',
          depthSelectionReason: strongest.reason,
        };
      }
      // Fallback: search other topics in depthQuestionsByTopic
      for (const [, qList] of Object.entries(depthQuestionsByTopic)) {
        const q = qList.find(isAvailable);
        if (q) {
          return {
            ...q,
            isFollowUp: false,
            followUpDepth: 0,
            phase: 'DEPTH',
            depthSelectionReason: strongest.reason,
          };
        }
      }
    }

    // 5. FUNDAMENTALS PHASE (01:00 - 05:00) & DEFAULT TRANSITION
    const isWarmupOrWrapup = lastTurn?.question.id === 'warmup-1' ||
      lastTurn?.question.id === 'warmup-opener' ||
      lastTurn?.phase === 'WARMUP' ||
      lastTurn?.question.phase === 'WARMUP' ||
      lastTurn?.question.topic === 'General/Warmup' ||
      lastTurn?.question.id === 'wrapup-close' ||
      lastTurn?.question.id === 'wrapup-1';

    if (!isWarmupOrWrapup && lastTurn && lastTurn.answer && lastTurn.answer.evaluation) {
      const evalResult = lastTurn.answer.evaluation.level;
      const relevance = lastTurn.answer.evaluation.relevance || 'RELEVANT';
      const disposition = lastTurn.answer.evaluation.disposition || (relevance === 'OFF_TOPIC' ? 'OFF_TOPIC' : 'ANSWERED');
      const depth = lastTurn.question.followUpDepth || 0;

      if (disposition !== 'OFF_TOPIC' && disposition !== 'SKIPPED') {
        // 1. Try curated meaningful conceptual follow-up for this specific question first
        if (depth === 0 && !lastTurn.question.isFollowUp && (phase === 'FUNDAMENTALS' || phase === 'WARMUP')) {
          const meaningful = this.getMeaningfulFollowUp(lastTurn, isAvailable);
          if (meaningful) return meaningful;
        }

        // 2. If PARTIAL and depth < 1, generate synthetic follow-up
        if (evalResult === 'PARTIAL' && depth < 1) {
          const synthetic = this.createSyntheticFollowUp(lastTurn, usedTexts);
          if (synthetic) return synthetic;
        }
      }
    }

    // Select next main question from available questions
    // In FUNDAMENTALS, ask 2-3 core concept questions, shifting topics
    const newTopicCandidates = availableQuestions.filter(
      q => q.topic !== currentTopic &&
        isAvailable(q) &&
        q.id !== 'warmup-opener' &&
        q.id !== 'wrapup-close' &&
        !q.id.startsWith('applied-')
    );
    if (newTopicCandidates.length > 0) {
      const core = newTopicCandidates.filter(q => q.difficulty === 'easy' || q.difficulty === 'medium');
      const pool = core.length > 0 ? core : newTopicCandidates;
      return { ...pool[0], isFollowUp: false, followUpDepth: 0, phase: 'FUNDAMENTALS' };
    }

    const remaining = availableQuestions.filter(
      q => isAvailable(q) &&
        q.id !== 'warmup-opener' &&
        q.id !== 'wrapup-close' &&
        !q.id.startsWith('applied-')
    );
    if (remaining.length > 0) {
      return { ...remaining[0], isFollowUp: false, followUpDepth: 0, phase: 'FUNDAMENTALS' };
    }

    // 6. EARLY TRANSITION FALLBACK:
    // If a candidate rapidly completes all fundamental questions before the 5:00 mark,
    // do NOT return null and terminate the viva early. Naturally advance to the DEPTH phase!
    const strongest = this.identifyStrongestTopic(turns);
    const depthPool = depthQuestionsByTopic[strongest.topic] || [];
    const unusedDepthQ = depthPool.find(isAvailable);
    if (unusedDepthQ) {
      return {
        ...unusedDepthQ,
        isFollowUp: false,
        followUpDepth: 0,
        phase: 'DEPTH',
        depthSelectionReason: `Advanced to DEPTH early after completing all fundamentals: ${strongest.reason}`,
      };
    }

    // Fallback: check any unused depth question in other topics
    for (const [, qList] of Object.entries(depthQuestionsByTopic)) {
      const q = qList.find(isAvailable);
      if (q) {
        return {
          ...q,
          isFollowUp: false,
          followUpDepth: 0,
          phase: 'DEPTH',
          depthSelectionReason: `Advanced to DEPTH early: ${strongest.reason}`,
        };
      }
    }

    // If depth is also exhausted, proceed to APPLIED_PROBLEM
    const unusedApplied = appliedProblems.find(isAvailable);
    if (unusedApplied) {
      return {
        ...unusedApplied,
        isFollowUp: false,
        followUpDepth: 0,
        phase: 'APPLIED_PROBLEM',
      };
    }

    // If even applied problems are completed, proceed to WRAPUP
    if (!usedIds.has(wrapupQuestion.id)) {
      return { ...wrapupQuestion, isFollowUp: false, followUpDepth: 0, phase: 'WRAPUP' };
    }

    return null;
  }
}

export const interviewerService = new DeterministicInterviewerService();

