/* Quick Quiz - host renderer (DOM based) */
(function () {
  'use strict';
  const { el, avatar, sfx } = PP;
  const COLORS = ['#f43f5e', '#3b82f6', '#f59e0b', '#10b981'];
  const SHAPES = ['▲', '◆', '●', '■'];

  PartyGames.quiz = {
    create(stage, api) {
      const root = el('div', 'quiz');
      stage.appendChild(root);

      // static skeleton
      const top = el('div', 'quiz-top');
      const count = el('span', null, '');
      const cat = el('span', 'cat', '');
      const timer = el('div', 'quiz-timer');
      const bar = el('div', 'bar');
      timer.appendChild(bar);
      const secs = el('span', 'quiz-secs', '');
      top.append(count, cat, timer, secs);
      const qEl = el('div', 'quiz-q card', '');
      const opts = el('div', 'quiz-opts');
      const optEls = [0, 1, 2, 3].map((i) => {
        const o = el('div', 'opt');
        o.style.setProperty('--oc', COLORS[i]);
        const sh = el('span', 'sh', SHAPES[i]);
        const tx = el('span', 'txt', '');
        const pk = el('span', 'picks');
        o.append(sh, tx, pk);
        opts.appendChild(o);
        return { o, tx, pk };
      });
      const board = el('div', 'quiz-players');
      const intro = el('div', 'quiz-intro');
      intro.innerHTML = '';
      const introMain = el('div', null, '🧠 Quick Quiz');
      const introSub = el('small', null, 'Answer on your phone. Faster = more points.');
      introMain.appendChild(introSub);
      intro.appendChild(introMain);
      root.append(top, qEl, opts, board, intro);

      let lastPhase = '';
      let lastQi = -2;

      function render(s) {
        const isIntro = s.phase === 'intro' || s.phase === 'over';
        intro.hidden = !isIntro;
        [top, qEl, opts, board].forEach((x) => { x.hidden = isIntro; });
        if (isIntro) {
          introMain.firstChild.textContent = s.phase === 'over' ? '🏁 That’s all!' : '🧠 Quick Quiz';
          return;
        }
        if (!s.q) return;

        count.textContent = `Question ${s.qi + 1} / ${s.total}`;
        cat.textContent = s.q.cat;
        qEl.textContent = s.q.text;
        const reveal = s.phase === 'reveal';
        const frac = reveal ? 0 : Math.max(0, s.tLeft / s.tTotal);
        bar.style.width = frac * 100 + '%';
        secs.textContent = reveal ? '' : String(Math.ceil(s.tLeft));

        optEls.forEach((e, i) => {
          e.tx.textContent = s.q.options[i] === undefined ? '' : s.q.options[i];
          e.o.style.display = s.q.options[i] === undefined ? 'none' : '';
          e.o.classList.toggle('dim', reveal && i !== s.correct);
          e.o.classList.toggle('right', reveal && i === s.correct);
          e.pk.textContent = '';
          if (reveal) {
            Object.keys(s.picks).forEach((id) => {
              if (s.picks[id].choice === i) {
                const a = avatar(api.player(id));
                a.style.width = a.style.height = '1.8em';
                e.pk.appendChild(a);
              }
            });
          }
        });

        // player strip
        board.textContent = '';
        const order = api.players.slice();
        if (reveal) order.sort((a, b) => (s.scores[b.id] || 0) - (s.scores[a.id] || 0));
        order.forEach((p) => {
          const meta = api.player(p.id);
          const done = s.answered && s.answered[p.id];
          const c = el('div', 'qp' + (reveal ? '' : done ? ' done' : ' waiting'));
          c.appendChild(avatar(meta));
          c.appendChild(el('span', null, meta.name));
          if (reveal && s.picks[p.id]) {
            const pk = s.picks[p.id];
            if (pk.ok) c.appendChild(el('span', 'd', `+${pk.delta}`));
            c.appendChild(el('span', 's', String(s.scores[p.id] || 0)));
          } else if (done) {
            c.appendChild(el('span', 'd', '✓'));
          }
          board.appendChild(c);
        });
      }

      return {
        update(s) {
          if (s.phase !== lastPhase || s.qi !== lastQi) {
            lastPhase = s.phase;
            lastQi = s.qi;
          }
          for (const e of s.ev || []) {
            if (e.e === 'q') sfx.question();
            else if (e.e === 'lock') sfx.lock();
            else if (e.e === 'reveal') sfx.reveal();
            else if (e.e === 'win') sfx.win();
          }
          render(s);
        },
        destroy() { root.remove(); },
      };
    },
  };
})();
