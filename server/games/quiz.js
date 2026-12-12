'use strict';
/**
 * Quick Quiz - 10 multiple-choice questions, faster answers score more,
 * streaks add bonus points. Answer on your phone, questions are on the big screen.
 */
const { ts, r1, shuffle } = require('./util');
const BANK = require('./questions');

const FUN = ['General', 'Sports', 'Maths', 'Food', 'Music'];

/** Pick `count` questions, preferring the chosen category and topping up from the rest. */
function pickQuestions(count, cat) {
  const match = (q) => cat === 'all' || q[5] === cat || (cat === 'Fun' && FUN.includes(q[5]));
  const main = shuffle(BANK.filter(match));
  const rest = shuffle(BANK.filter((q) => !match(q)));
  return main.concat(rest).slice(0, Math.min(count, BANK.length));
}
const TLIMIT = 15;

class Quiz {
  constructor(ctx) {
    this.ctx = ctx;
    this.ps = ctx.players.map((p) => ({ id: p.id, score: 0, streak: 0, choice: null, delta: 0, ok: false, at: 0 }));
    this.byId = new Map(this.ps.map((p) => [p.id, p]));
    const o = ctx.options || {};
    this.questions = pickQuestions(Number(o.count) || 10, o.cat || 'all');
    this.qi = -1;
    this.phase = 'intro';
    this.t = ts(3);
    this.tLeft = TLIMIT;
    this.q = null; // current question { text, options, correct, cat }
    this.counts = [0, 0, 0, 0];
    this.done = false;
    this.events = [];
    this.accEmit = 0;
  }

  start() {
    for (const p of this.ps) {
      this.ctx.ui(p.id, { mode: 'wait', emoji: '🧠', title: 'Get ready!', msg: `${this.questions.length} questions. Faster answers score more.` });
    }
  }

  nextQuestion() {
    this.qi++;
    if (this.qi >= this.questions.length) {
      this.phase = 'over';
      this.t = ts(0.5);
      this.events.push({ e: 'win' });
      return;
    }
    const [text, right, ...rest] = this.questions[this.qi];
    const cat = rest.pop();
    const order = shuffle([0, 1, 2, 3]);
    const all = [right, ...rest];
    const options = order.map((i) => all[i]);
    this.q = { text, options, correct: order.indexOf(0), cat };
    this.phase = 'question';
    this.tLeft = TLIMIT;
    this.counts = [0, 0, 0, 0];
    for (const p of this.ps) {
      p.choice = null;
      p.delta = 0;
      p.ok = false;
      this.ctx.ui(p.id, {
        mode: 'answers',
        options,
        hint: `Question ${this.qi + 1} of ${this.questions.length}`,
      });
    }
    this.events.push({ e: 'q' });
  }

  input(pid, d) {
    const p = this.byId.get(pid);
    if (!p || !d || this.phase !== 'question' || p.choice !== null) return;
    const a = Number(d.a);
    if (!Number.isInteger(a) || a < 0 || a > 3) return;
    p.choice = a;
    p.at = this.tLeft;
    this.counts[a]++;
    this.ctx.ui(pid, { mode: 'wait', emoji: '🔒', title: 'Locked in!', msg: 'Waiting for the others…' });
    this.events.push({ e: 'lock' });
  }

  reveal() {
    this.phase = 'reveal';
    this.t = ts(5);
    const ans = this.q.options[this.q.correct];
    for (const p of this.ps) {
      p.ok = p.choice === this.q.correct;
      if (p.ok) {
        p.streak++;
        const bonus = Math.min(3, p.streak - 1) * 100;
        p.delta = Math.round(500 + 500 * (p.at / TLIMIT)) + bonus;
        p.score += p.delta;
      } else {
        p.streak = 0;
        p.delta = 0;
      }
      this.ctx.ui(
        p.id,
        p.ok
          ? { mode: 'wait', emoji: '✅', tone: 'good', title: 'Correct!', msg: `+${p.delta} points${p.streak > 1 ? ` · ${p.streak} in a row 🔥` : ''}\nTotal: ${p.score}` }
          : {
              mode: 'wait', emoji: p.choice === null ? '⏰' : '❌', tone: 'bad',
              title: p.choice === null ? 'Too slow!' : 'Not quite',
              msg: `Answer: ${ans}\nTotal: ${p.score}`,
            }
      );
    }
    this.events.push({ e: 'reveal' });
  }

  tick(dt) {
    if (this.phase === 'intro') {
      this.t -= dt;
      if (this.t <= 0) this.nextQuestion();
      return true;
    }
    if (this.phase === 'question') {
      this.tLeft -= dt;
      const connected = this.ps.filter((p) => this.ctx.isConnected(p.id));
      const everyone = connected.length > 0 && connected.every((p) => p.choice !== null);
      if (this.tLeft <= 0 || everyone) {
        this.tLeft = Math.max(0, this.tLeft);
        this.reveal();
        return true;
      }
      this.accEmit += dt;
      if (this.accEmit >= 0.2 || this.events.length) {
        this.accEmit = 0;
        return true;
      }
      return false;
    }
    if (this.phase === 'reveal') {
      this.t -= dt;
      if (this.t <= 0) this.nextQuestion();
      return false;
    }
    if (this.phase === 'over') {
      this.t -= dt;
      if (this.t <= 0) this.done = true;
      return false;
    }
    return false;
  }

  state() {
    const scores = {};
    for (const p of this.ps) scores[p.id] = p.score;
    const s = {
      phase: this.phase,
      qi: this.qi,
      total: this.questions.length,
      tTotal: TLIMIT,
      tLeft: r1(Math.max(0, this.tLeft)),
      scores,
      ev: this.events.splice(0),
    };
    if (this.q && (this.phase === 'question' || this.phase === 'reveal')) {
      s.q = { text: this.q.text, options: this.q.options, cat: this.q.cat };
      const answered = {};
      for (const p of this.ps) answered[p.id] = p.choice !== null;
      s.answered = answered;
    }
    if (this.phase === 'reveal') {
      s.correct = this.q.correct;
      s.counts = this.counts;
      const picks = {};
      for (const p of this.ps) picks[p.id] = { choice: p.choice, delta: p.delta, ok: p.ok, streak: p.streak };
      s.picks = picks;
    }
    return s;
  }

  results() {
    return this.ps
      .slice()
      .sort((a, b) => b.score - a.score)
      .map((p) => ({ id: p.id, detail: `${p.score} pts` }));
  }
}

module.exports = {
  id: 'quiz',
  name: 'Quick Quiz',
  icon: '🧠',
  desc: 'Quick-fire questions. Answer fast on your phone, build streaks, climb the board.',
  controls: 'Answer buttons',
  min: 1,
  max: 8,
  howTo: [
    'Questions appear on the big screen.',
    'Answer on your phone. Faster correct answers score more.',
    'Get several right in a row for a streak bonus.',
  ],
  controlsHelp: [
    { k: '▲ ◆ ● ■', t: 'Tap the shape that matches the answer' },
  ],
  options: [
    { id: 'count', label: 'Questions', def: 10, choices: [{ v: 5, label: '5' }, { v: 10, label: '10' }, { v: 15, label: '15' }] },
    { id: 'cat', label: 'Topic', def: 'all', choices: [{ v: 'all', label: 'Mixed' }, { v: 'Nepal', label: 'Nepal' }, { v: 'Science', label: 'Science' }, { v: 'Geography', label: 'Geography' }, { v: 'Tech', label: 'Tech' }, { v: 'Fun', label: 'Fun & sports' }] },
  ],
  create: (ctx) => new Quiz(ctx),
};
