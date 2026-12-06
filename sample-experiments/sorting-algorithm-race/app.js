(function () {
  const stage = document.getElementById('stage');
  const modeSelect = document.getElementById('mode');
  const inputSelect = document.getElementById('input');
  const playBtn = document.getElementById('play');
  const size = Lab.slider('size', () => newInput(), (v) => String(v));
  const speed = Lab.slider('speed', null, (v) => String(v));

  const NAMES = {
    bubble: 'Bubble',
    insertion: 'Insertion',
    selection: 'Selection',
    merge: 'Merge',
    quick: 'Quick',
    heap: 'Heap',
  };
  const BAR = Lab.color('--c7');
  const COMPARE = Lab.color('--c1');
  const WRITE = Lab.color('--c2');
  const DONE = Lab.color('--accent');

  /*
   * Each algorithm is a generator over an array-access object. It yields after every
   * comparison or write so the race advances one operation at a time.
   */
  const ALGORITHMS = {
    *bubble(a) {
      const n = a.length;
      for (let end = n - 1; end > 0; end -= 1) {
        let swapped = false;
        for (let i = 0; i < end; i += 1) {
          if (yield* a.greater(i, i + 1)) {
            yield* a.swap(i, i + 1);
            swapped = true;
          }
        }
        if (!swapped) return;
      }
    },
    *insertion(a) {
      for (let i = 1; i < a.length; i += 1) {
        let j = i;
        while (j > 0 && (yield* a.greater(j - 1, j))) {
          yield* a.swap(j - 1, j);
          j -= 1;
        }
      }
    },
    *selection(a) {
      for (let i = 0; i < a.length - 1; i += 1) {
        let min = i;
        for (let j = i + 1; j < a.length; j += 1) {
          if (yield* a.greater(min, j)) min = j;
        }
        if (min !== i) yield* a.swap(i, min);
      }
    },
    *merge(a) {
      function* sort(lo, hi) {
        if (hi - lo < 1) return;
        const mid = (lo + hi) >> 1;
        yield* sort(lo, mid);
        yield* sort(mid + 1, hi);
        const left = a.values.slice(lo, mid + 1);
        const right = a.values.slice(mid + 1, hi + 1);
        let i = 0;
        let j = 0;
        let k = lo;
        while (i < left.length && j < right.length) {
          a.compares += 1;
          a.marks = [lo + i, mid + 1 + j];
          yield;
          if (left[i] <= right[j]) yield* a.set(k, left[i++]);
          else yield* a.set(k, right[j++]);
          k += 1;
        }
        while (i < left.length) yield* a.set(k++, left[i++]);
        while (j < right.length) yield* a.set(k++, right[j++]);
      }
      yield* sort(0, a.length - 1);
    },
    *quick(a) {
      function* sort(lo, hi) {
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          yield* a.swap(mid, hi); // middle pivot avoids O(n²) on sorted input
          let store = lo;
          for (let i = lo; i < hi; i += 1) {
            if (yield* a.greater(hi, i)) {
              if (i !== store) yield* a.swap(i, store);
              store += 1;
            }
          }
          yield* a.swap(store, hi);
          if (store - lo < hi - store) {
            yield* sort(lo, store - 1);
            lo = store + 1;
          } else {
            yield* sort(store + 1, hi);
            hi = store - 1;
          }
        }
      }
      yield* sort(0, a.length - 1);
    },
    *heap(a) {
      const n = a.length;
      function* sift(start, end) {
        let root = start;
        while (2 * root + 1 <= end) {
          let child = 2 * root + 1;
          if (child + 1 <= end && (yield* a.greater(child + 1, child))) child += 1;
          if (yield* a.greater(child, root)) {
            yield* a.swap(root, child);
            root = child;
          } else return;
        }
      }
      for (let start = (n >> 1) - 1; start >= 0; start -= 1) yield* sift(start, n - 1);
      for (let end = n - 1; end > 0; end -= 1) {
        yield* a.swap(0, end);
        yield* sift(0, end - 1);
      }
    },
  };

  function makeArray(values) {
    const a = {
      values: [...values],
      compares: 0,
      writes: 0,
      marks: [],
      writeMarks: [],
      get length() {
        return this.values.length;
      },
      *greater(i, j) {
        a.compares += 1;
        a.marks = [i, j];
        a.writeMarks = [];
        yield;
        return a.values[i] > a.values[j];
      },
      *swap(i, j) {
        [a.values[i], a.values[j]] = [a.values[j], a.values[i]];
        a.writes += 2;
        a.writeMarks = [i, j];
        yield;
      },
      *set(i, v) {
        a.values[i] = v;
        a.writes += 1;
        a.writeMarks = [i];
        yield;
      },
    };
    return a;
  }

  let input = [];
  let lanes = [];
  let ops = 0;
  let finishOrder = 0;
  let running = false;

  function generateInput() {
    const n = size.value;
    const sorted = Array.from({ length: n }, (_, i) => i + 1);
    switch (inputSelect.value) {
      case 'reversed':
        return sorted.reverse();
      case 'nearly': {
        const arr = [...sorted];
        for (let k = 0; k < Math.max(1, Math.floor(n / 15)); k += 1) {
          const i = Math.floor(Math.random() * (n - 1));
          [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
        }
        return arr;
      }
      case 'few':
        return sorted.map(() => Math.ceil(Math.random() * 5) * Math.ceil(n / 5));
      default: {
        const arr = [...sorted];
        for (let i = arr.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      }
    }
  }

  function buildLanes() {
    const keys = modeSelect.value === 'race' ? Object.keys(ALGORITHMS) : [modeSelect.value];
    stage.classList.toggle('single', keys.length === 1);
    stage.innerHTML = '';
    lanes = keys.map((key) => {
      const el = document.createElement('div');
      el.className = 'lane';
      el.innerHTML = `<div class="lane-label"><strong>${NAMES[key]}</strong><span></span></div><canvas></canvas>`;
      stage.append(el);
      const array = makeArray(input);
      return {
        key,
        el,
        stats: el.querySelector('span'),
        view: Lab.canvas(el.querySelector('canvas')),
        array,
        gen: ALGORITHMS[key](array),
        done: false,
        finishedAt: null,
      };
    });
    ops = 0;
    finishOrder = 0;
    renderScore();
  }

  function newInput() {
    input = generateInput();
    setRunning(false);
    buildLanes();
  }

  function setRunning(value) {
    running = value;
    playBtn.textContent = running ? 'Pause' : lanes.every((l) => l.done) && lanes.length ? 'Restart' : 'Start';
  }

  function advance(lane) {
    if (lane.done) return;
    if (lane.gen.next().done) {
      lane.done = true;
      lane.array.marks = [];
      lane.array.writeMarks = [];
      finishOrder += 1;
      lane.finishedAt = finishOrder;
      lane.el.classList.add('done');
    }
  }

  function draw(lane) {
    const { ctx, width: w, height: h } = lane.view;
    const { values, marks, writeMarks } = lane.array;
    const n = values.length;
    const max = Math.max(...values);
    const top = 26;
    const barW = w / n;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < n; i += 1) {
      const bh = (values[i] / max) * (h - top - 6);
      ctx.fillStyle = lane.done ? DONE : writeMarks.includes(i) ? WRITE : marks.includes(i) ? COMPARE : BAR;
      ctx.fillRect(i * barW + 0.5, h - bh, Math.max(1, barW - 1), bh);
    }
    lane.stats.textContent = `${lane.array.compares} cmp · ${lane.array.writes} wr`;
  }

  function renderScore() {
    const rows = [...lanes].sort((a, b) => {
      if (a.finishedAt && b.finishedAt) return a.finishedAt - b.finishedAt;
      if (a.finishedAt) return -1;
      if (b.finishedAt) return 1;
      return a.array.compares + a.array.writes - (b.array.compares + b.array.writes);
    });
    document.getElementById('score').innerHTML = rows
      .map(
        (l) =>
          `<tr><td>${NAMES[l.key]}</td><td>${l.array.compares}</td><td>${l.array.writes}</td><td>${l.finishedAt ? `#${l.finishedAt}` : '…'}</td></tr>`,
      )
      .join('');
  }

  function stepOnce() {
    lanes.forEach(advance);
    ops += 1;
  }

  Lab.loop((dt) => {
    if (running && dt > 0) {
      for (let k = 0; k < speed.value; k += 1) stepOnce();
      if (lanes.every((l) => l.done)) setRunning(false);
    }
    lanes.forEach(draw);
    renderScore();
  });

  playBtn.addEventListener('click', () => {
    if (lanes.every((l) => l.done)) buildLanes();
    setRunning(!running);
  });
  document.getElementById('step').addEventListener('click', () => {
    setRunning(false);
    stepOnce();
  });
  document.getElementById('shuffle').addEventListener('click', newInput);
  inputSelect.addEventListener('change', newInput);
  modeSelect.addEventListener('change', () => {
    setRunning(false);
    buildLanes();
  });

  newInput();
})();
