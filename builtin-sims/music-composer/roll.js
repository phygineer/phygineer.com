// Interactive multi-track Piano Roll & Drum Roll (System TrackRoll.tsx parity).
// Supports horizontal viewport virtualization, create/move/resize/marquee drags,
// chord stamping, out-of-key shading, ruler seek + loop-region drag, gutter
// audition, clipboard copy/paste/duplicate, arrow nudging, and live playhead.
(function (root) {
  'use strict';

  const C = root.MusicCore;
  const ROW_HEIGHT = 16;
  const DRUM_ROW_HEIGHT = 26;
  const BEAT_WIDTH = 40;
  const RULER_HEIGHT = 22;
  const GUTTER_W = 68;
  const RESIZE_HANDLE_PX = 7;
  const MIN_VISIBLE_BEATS = 32;
  const HORIZONTAL_OVERSCAN_PX = 600;

  let clipboard = [];

  class MusicRoll {
    constructor(hostEl, callbacks) {
      this.hostEl = hostEl;
      this.cb = callbacks; // { onChange, onSelectionChange, onSeek, onLoopRegionChange, onPreview }
      this.state = {
        track: null,
        notes: [],
        snapBeats: 0.25,
        beatsPerBar: 4,
        playing: false,
        playheadBeats: 0,
        loopRegion: null,
        scalePcs: null,
        chordMode: false,
        chordKey: null,
        songBeats: 0,
      };
      this.localNotes = [];
      this.selected = new Set();
      this.soundingIds = new Set();
      this.marquee = null;
      this.drag = null;
      this.rulerDrag = null;
      this.viewport = { left: 0, width: 1200 };
      this.userMovedView = false;
      this.userScrollUntil = 0;
      this.lastTrackId = null;
      this.rafPlay = 0;
      this.rafScroll = 0;
      this.noteEls = new Map();

      this._buildDom();
      this._bindEvents();
      this._unsubNote = root.MusicAudio.engine.onNoteEvent((trackId, _midi, on, noteId) => {
        if (!this.state.track || trackId !== this.state.track.id) return;
        if (on) this.soundingIds.add(noteId); else this.soundingIds.delete(noteId);
        const el = this.noteEls.get(noteId);
        if (el) el.classList.toggle('track-roll__note--sounding', on);
      });
      this._unsubStop = root.MusicAudio.engine.onStop(() => {
        this.soundingIds.clear();
        for (const el of this.noteEls.values()) el.classList.remove('track-roll__note--sounding');
        if (this.playheadEl) {
          this.playheadEl.style.transform = 'translateX(0px)';
          this.playheadEl.style.display = 'none';
        }
      });
    }

    _buildDom() {
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'track-roll';
      this.rootEl.tabIndex = 0;
      this.rootEl.setAttribute('aria-label', 'Piano roll editor');

      this.scrollEl = document.createElement('div');
      this.scrollEl.className = 'track-roll__scroll';

      this.outerEl = document.createElement('div');
      this.outerEl.className = 'track-roll__outer';

      this.rulerRowEl = document.createElement('div');
      this.rulerRowEl.className = 'track-roll__ruler-row';
      this.rulerRowEl.style.height = `${RULER_HEIGHT}px`;

      this.cornerEl = document.createElement('div');
      this.cornerEl.className = 'track-roll__ruler-corner';

      this.rulerEl = document.createElement('div');
      this.rulerEl.className = 'track-roll__ruler';
      this.rulerEl.title = 'Click to set playhead · drag to select a loop region · double-click to clear it';

      this.rulerRowEl.append(this.cornerEl, this.rulerEl);

      this.innerEl = document.createElement('div');
      this.innerEl.className = 'track-roll__inner';

      this.gutterEl = document.createElement('div');
      this.gutterEl.className = 'track-roll__gutter';

      this.gridEl = document.createElement('div');
      this.gridEl.className = 'track-roll__grid';

      this.shadesLayer = document.createElement('div');
      this.linesLayer = document.createElement('div');
      this.loopBandEl = document.createElement('div');
      this.loopBandEl.className = 'track-roll__loop-band';
      this.loopBandEl.hidden = true;
      this.notesLayer = document.createElement('div');
      this.marqueeEl = document.createElement('div');
      this.marqueeEl.className = 'track-roll__marquee';
      this.marqueeEl.hidden = true;
      this.playheadEl = document.createElement('div');
      this.playheadEl.className = 'track-roll__playhead';

      this.gridEl.append(this.shadesLayer, this.linesLayer, this.loopBandEl, this.notesLayer, this.marqueeEl, this.playheadEl);
      this.innerEl.append(this.gutterEl, this.gridEl);
      this.outerEl.append(this.rulerRowEl, this.innerEl);
      this.scrollEl.append(this.outerEl);
      this.rootEl.append(this.scrollEl);
      this.hostEl.replaceChildren(this.rootEl);
    }

    _isDrum() { return this.state.track?.instrument === 'drums'; }
    _rowH() { return this._isDrum() ? DRUM_ROW_HEIGHT : ROW_HEIGHT; }
    _rowMidis() {
      if (this._isDrum()) return C.DRUM_LANES.map((d) => d.midi);
      const out = [];
      for (let m = C.MIDI_MAX; m >= C.MIDI_MIN; m--) out.push(m);
      return out;
    }
    _rowIndexOfMidi(midi) {
      const idx = this._cachedRowMidis.indexOf(midi);
      return idx >= 0 ? idx : this._cachedRowMidis.length - 1;
    }
    _midiToY(midi) { return this._rowIndexOfMidi(midi) * this._rowH(); }
    _yToMidi(y) {
      const rows = this._cachedRowMidis.length;
      return this._cachedRowMidis[Math.min(Math.max(Math.floor(y / this._rowH()), 0), rows - 1)];
    }
    _xToBeat(x) { return Math.min(Math.max(x / BEAT_WIDTH, 0), this.totalBeats); }
    _snap(beat) { return Math.round(beat / this.state.snapBeats) * this.state.snapBeats; }

    _emitSelection() {
      this.cb.onSelectionChange?.([...this.selected]);
    }

    _commit(next) {
      this.localNotes = next;
      this.cb.onChange?.(next);
    }

    update(nextState) {
      const prevTrackId = this.lastTrackId;
      const prevPlaying = this.state.playing;
      const hadNotes = this.localNotes.length > 0;
      Object.assign(this.state, nextState);

      if (!this.state.track) {
        this.rootEl.hidden = true;
        return;
      }
      this.rootEl.hidden = false;

      const trackChanged = this.state.track.id !== prevTrackId;
      if (trackChanged) {
        this.lastTrackId = this.state.track.id;
        this.selected.clear();
        this.soundingIds.clear();
        this.userMovedView = false;
        this._emitSelection();
      }

      if (!this.drag) {
        this.localNotes = this.state.notes.slice();
        // Prune selected ids no longer present
        const valid = new Set(this.localNotes.map((n) => n.id));
        let pruned = false;
        for (const id of [...this.selected]) if (!valid.has(id)) { this.selected.delete(id); pruned = true; }
        if (pruned) this._emitSelection();
      }

      this._cachedRowMidis = this._rowMidis();
      this._renderAll();

      if (trackChanged || (!hadNotes && this.localNotes.length > 0)) {
        requestAnimationFrame(() => this.centerOnNotes());
      }
      if (prevPlaying !== this.state.playing || !this.state.playing) {
        this._syncPlayheadLoop();
      }
    }

    setSelected(ids) {
      this.selected = new Set(ids);
      this._renderNotes();
      this._emitSelection();
    }

    centerOnNotes() {
      if (!this.scrollEl || this._isDrum() || this.userMovedView) return;
      const viewH = this.scrollEl.clientHeight - RULER_HEIGHT;
      if (viewH <= 0) return;
      const midis = this.localNotes.length ? this.localNotes.map((n) => n.midi) : [60];
      const midRow = this._rowIndexOfMidi(Math.round((Math.min(...midis) + Math.max(...midis)) / 2));
      this.scrollEl.scrollTop = Math.max(midRow * this._rowH() + this._rowH() / 2 - viewH / 2, 0);
    }

    _syncPlayheadLoop() {
      cancelAnimationFrame(this.rafPlay);
      if (!this.state.playing) {
        this.soundingIds.clear();
        const x = this.state.playheadBeats * BEAT_WIDTH;
        this.playheadEl.style.transform = `translateX(${x}px)`;
        this.playheadEl.style.display = this.state.playheadBeats > 0 ? 'block' : 'none';
        return;
      }
      const tick = () => {
        const x = root.MusicAudio.engine.positionBeats() * BEAT_WIDTH;
        this.playheadEl.style.transform = `translateX(${x}px)`;
        this.playheadEl.style.display = 'block';
        if (Date.now() > this.userScrollUntil && (x < this.scrollEl.scrollLeft || x > this.scrollEl.scrollLeft + this.scrollEl.clientWidth - 80)) {
          this.scrollEl.scrollLeft = Math.max(x - 80, 0);
        }
        this.rafPlay = requestAnimationFrame(tick);
      };
      this.rafPlay = requestAnimationFrame(tick);
    }

    _renderAll() {
      const isDrum = this._isDrum();
      const rowH = this._rowH();
      const rows = this._cachedRowMidis.length;
      const bpb = this.state.beatsPerBar || 4;
      const last = this.localNotes.reduce((m, n) => Math.max(m, n.start + n.duration), this.state.songBeats || 0);
      const bars = Math.ceil(Math.max(last + bpb * 2, MIN_VISIBLE_BEATS) / bpb);
      this.totalBeats = bars * bpb;
      const gridW = this.totalBeats * BEAT_WIDTH;
      const gridH = rows * rowH;

      this.outerEl.style.width = `${gridW + GUTTER_W}px`;
      this.rulerEl.style.width = `${gridW}px`;
      this.innerEl.style.height = `${gridH}px`;
      this.gridEl.style.width = `${gridW}px`;
      this.gridEl.style.height = `${gridH}px`;
      this.playheadEl.style.height = `${gridH}px`;

      // Gutter + row shades
      const scalePcs = this.state.scalePcs;
      const gFrag = document.createDocumentFragment();
      const sFrag = document.createDocumentFragment();
      this._cachedRowMidis.forEach((midi, i) => {
        const black = !isDrum && C.isBlackKey(midi);
        const outOfKey = !isDrum && Boolean(scalePcs) && !scalePcs.has(midi % 12);
        const gr = document.createElement('div');
        gr.className = `track-roll__gutter-row${black ? ' track-roll__gutter-row--black' : ''}${isDrum ? ' track-roll__gutter-row--drum' : ''}`;
        gr.style.height = `${rowH}px`;
        gr.dataset.midi = String(midi);
        gr.textContent = isDrum ? C.drumLabel(midi) : (midi % 12 === 0 ? C.midiToNoteName(midi) : '');
        gr.title = isDrum ? C.drumLabel(midi) : C.midiToNoteName(midi);
        gFrag.append(gr);

        if (black || outOfKey || (isDrum && i % 2 === 1)) {
          const sh = document.createElement('div');
          sh.className = `track-roll__row-shade${outOfKey ? ' track-roll__row-shade--outkey' : ''}`;
          sh.style.top = `${i * rowH}px`;
          sh.style.height = `${rowH}px`;
          sFrag.append(sh);
        }
      });
      this.gutterEl.replaceChildren(gFrag);
      this.shadesLayer.replaceChildren(sFrag);

      // Loop region
      const lr = this.state.loopRegion;
      if (lr && lr.end > lr.start) {
        this.loopBandEl.hidden = false;
        this.loopBandEl.style.left = `${lr.start * BEAT_WIDTH}px`;
        this.loopBandEl.style.width = `${(lr.end - lr.start) * BEAT_WIDTH}px`;
      } else {
        this.loopBandEl.hidden = true;
      }

      this._renderHorizontalWindow();
    }

    _renderHorizontalWindow() {
      const bpb = this.state.beatsPerBar || 4;
      const startBeat = Math.max(Math.floor((this.viewport.left - HORIZONTAL_OVERSCAN_PX - GUTTER_W) / BEAT_WIDTH), 0);
      const endBeat = Math.min(Math.ceil((this.viewport.left + this.viewport.width + HORIZONTAL_OVERSCAN_PX - GUTTER_W) / BEAT_WIDTH), this.totalBeats);
      this._visRange = { start: startBeat, end: endBeat };

      // Ruler loop + bar numbers
      const rFrag = document.createDocumentFragment();
      const lr = this.state.loopRegion;
      if (lr && lr.end > lr.start) {
        const rl = document.createElement('div');
        rl.className = 'track-roll__ruler-loop';
        rl.style.left = `${lr.start * BEAT_WIDTH}px`;
        rl.style.width = `${(lr.end - lr.start) * BEAT_WIDTH}px`;
        rFrag.append(rl);
      }
      const firstBar = Math.ceil(startBeat / bpb) * bpb;
      for (let b = firstBar; b <= endBeat; b += bpb) {
        const num = document.createElement('div');
        num.className = 'track-roll__bar-number';
        num.style.left = `${b * BEAT_WIDTH + 3}px`;
        num.textContent = String(Math.floor(b / bpb) + 1);
        rFrag.append(num);
      }
      this.rulerEl.replaceChildren(rFrag);

      // Beat & bar lines
      const lFrag = document.createDocumentFragment();
      for (let b = startBeat; b <= endBeat; b++) {
        const line = document.createElement('div');
        line.className = `track-roll__beat-line${b % bpb === 0 ? ' track-roll__beat-line--bar' : ''}`;
        line.style.left = `${b * BEAT_WIDTH}px`;
        lFrag.append(line);
      }
      this.linesLayer.replaceChildren(lFrag);

      this._renderNotes();
    }

    _renderNotes() {
      const isDrum = this._isDrum();
      const isVocal = this.state.track?.instrument === 'vocal';
      const rowH = this._rowH();
      const color = C.INSTRUMENT_META[this.state.track?.instrument]?.color || '#14b8a6';
      const { start, end } = this._visRange || { start: 0, end: this.totalBeats };
      const frag = document.createDocumentFragment();
      this.noteEls.clear();

      for (const n of this.localNotes) {
        if (n.start > end || n.start + n.duration < start) continue;
        const el = document.createElement('div');
        const sel = this.selected.has(n.id);
        const snd = this.soundingIds.has(n.id);
        el.className = `track-roll__note${sel ? ' track-roll__note--selected' : ''}${snd ? ' track-roll__note--sounding' : ''}${isDrum ? ' track-roll__note--drum' : ''}`;
        el.dataset.id = n.id;
        el.setAttribute('role', 'button');
        el.setAttribute('aria-pressed', String(sel));
        const w = isDrum ? rowH - 4 : Math.max(n.duration * BEAT_WIDTH - 1, 4);
        el.style.left = `${n.start * BEAT_WIDTH}px`;
        el.style.top = `${this._midiToY(n.midi) + 1}px`;
        el.style.width = `${w}px`;
        el.style.height = `${rowH - 2}px`;
        el.style.opacity = String(0.55 + (n.velocity ?? 0.8) * 0.45);
        if (!sel && !isDrum) el.style.background = color;
        el.title = isDrum
          ? `${C.drumLabel(n.midi)} · beat ${n.start}`
          : `${C.midiToNoteName(n.midi)}${n.lyric ? ` “${n.lyric}”` : ''} · beat ${n.start} · ${n.duration} beats`;

        if (!isDrum && w > 28) {
          const lbl = document.createElement('span');
          lbl.className = 'track-roll__note-label';
          lbl.textContent = isVocal && n.lyric ? n.lyric : C.midiToNoteName(n.midi);
          el.append(lbl);
        }
        if (!isDrum) {
          const rh = document.createElement('span');
          rh.className = 'track-roll__note-resize';
          el.append(rh);
        }
        this.noteEls.set(n.id, el);
        frag.append(el);
      }
      this.notesLayer.replaceChildren(frag);
    }

    _bindEvents() {
      // Viewport tracking
      const measure = () => {
        cancelAnimationFrame(this.rafScroll);
        this.rafScroll = requestAnimationFrame(() => {
          const left = this.scrollEl.scrollLeft;
          const width = this.scrollEl.clientWidth || 1200;
          if (left !== this.viewport.left || width !== this.viewport.width) {
            this.viewport = { left, width };
            if (this.state.track) this._renderHorizontalWindow();
          }
        });
      };
      this.scrollEl.addEventListener('scroll', measure, { passive: true });
      const bump = () => { this.userMovedView = true; this.userScrollUntil = Date.now() + 2000; };
      this.scrollEl.addEventListener('wheel', bump, { passive: true });
      this.scrollEl.addEventListener('touchmove', bump, { passive: true });
      this.scrollEl.addEventListener('pointerdown', bump);
      this._ro = new ResizeObserver(() => {
        measure();
        if (!this.userMovedView) this.centerOnNotes();
      });
      this._ro.observe(this.scrollEl);

      // Gutter click audition
      this.gutterEl.addEventListener('pointerdown', (e) => {
        const row = e.target.closest('.track-roll__gutter-row');
        if (!row || !this.state.track) return;
        const midi = Number(row.dataset.midi);
        if (Number.isFinite(midi)) this.cb.onPreview?.(this.state.track.instrument, midi, 0.5);
      });

      // Ruler seek / loop region
      const rulerBeat = (e) => this._xToBeat(e.clientX - this.rulerEl.getBoundingClientRect().left);
      this.rulerEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        this.rulerDrag = { startBeat: rulerBeat(e), moved: false };
        this.rulerEl.setPointerCapture(e.pointerId);
      });
      this.rulerEl.addEventListener('pointermove', (e) => {
        const d = this.rulerDrag;
        if (!d) return;
        const beat = rulerBeat(e);
        if (Math.abs(beat - d.startBeat) * BEAT_WIDTH > 4) d.moved = true;
        if (d.moved) {
          const a = Math.floor(Math.min(d.startBeat, beat));
          const b = Math.ceil(Math.max(d.startBeat, beat));
          this.cb.onLoopRegionChange?.({ start: a, end: Math.max(b, a + 1) });
        }
      });
      this.rulerEl.addEventListener('pointerup', (e) => {
        const d = this.rulerDrag;
        this.rulerDrag = null;
        if (!d) return;
        if (!d.moved) this.cb.onSeek?.(this._snap(rulerBeat(e)));
      });
      this.rulerEl.addEventListener('dblclick', () => this.cb.onLoopRegionChange?.(null));

      // Grid & note pointer gestures
      const gridPos = (e) => {
        const rect = this.gridEl.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
      };

      this.gridEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !this.state.track) return;
        this.rootEl.focus({ preventScroll: true });
        const { x, y } = gridPos(e);
        const noteEl = e.target.closest('.track-roll__note');

        if (noteEl) {
          const note = this.localNotes.find((n) => n.id === noteEl.dataset.id);
          if (!note) return;
          if (e.shiftKey) {
            if (this.selected.has(note.id)) this.selected.delete(note.id); else this.selected.add(note.id);
            this._renderNotes();
            this._emitSelection();
            return;
          }
          const isDrum = this._isDrum();
          const noteRightPx = (note.start + note.duration) * BEAT_WIDTH;
          const mode = (!isDrum && noteRightPx - x <= RESIZE_HANDLE_PX) ? 'resize' : 'move';
          if (!this.selected.has(note.id)) {
            this.selected = new Set([note.id]);
            this._emitSelection();
          }
          this.drag = { mode, startX: x, startY: y, startBeat: this._xToBeat(x), noteId: note.id, original: this.localNotes.slice(), moved: false };
          this._renderNotes();
          this.gridEl.setPointerCapture(e.pointerId);
          return;
        }

        if (e.shiftKey) {
          this.drag = { mode: 'marquee', startX: x, startY: y, startBeat: this._xToBeat(x), original: this.localNotes.slice(), moved: false };
          this.marquee = { x0: x, y0: y, x1: x, y1: y };
          this._paintMarquee();
          this.gridEl.setPointerCapture(e.pointerId);
          return;
        }

        const isDrum = this._isDrum();
        const midi = this._yToMidi(y);
        const snapBeats = this.state.snapBeats;
        const start = Math.floor(this._xToBeat(x) / snapBeats) * snapBeats;
        const midis = (this.state.chordMode && !isDrum)
          ? C.chordMidis(midi, this.state.chordKey).filter((m) => m >= C.MIDI_MIN && m <= C.MIDI_MAX)
          : [midi];
        const created = midis.map((m) => ({
          id: C.uid('n'), track: this.state.track.id, midi: m, start, duration: snapBeats, velocity: 0.85,
        }));
        this.drag = {
          mode: 'create', startX: x, startY: y, startBeat: start,
          noteId: created[0].id, createdIds: new Set(created.map((n) => n.id)),
          original: this.localNotes.slice(), moved: false,
        };
        this.localNotes = [...this.localNotes, ...created];
        this.selected = new Set(created.map((n) => n.id));
        this._emitSelection();
        this._renderNotes();
        for (const m of midis) this.cb.onPreview?.(this.state.track.instrument, m, Math.min(snapBeats, 1));
        this.gridEl.setPointerCapture(e.pointerId);
      });

      this.gridEl.addEventListener('pointermove', (e) => {
        const d = this.drag;
        if (!d) return;
        const { x, y } = gridPos(e);
        if (Math.abs(x - d.startX) > 3 || Math.abs(y - d.startY) > 3) d.moved = true;
        const isDrum = this._isDrum();
        const snapBeats = this.state.snapBeats;

        if (d.mode === 'marquee') {
          this.marquee = { x0: d.startX, y0: d.startY, x1: x, y1: y };
          this._paintMarquee();
          return;
        }
        if (d.mode === 'create') {
          if (isDrum) return;
          const end = Math.max(this._snap(this._xToBeat(x)), d.startBeat + snapBeats);
          this.localNotes = this.localNotes.map((n) => (d.createdIds.has(n.id) ? { ...n, duration: end - d.startBeat } : n));
          this._renderNotes();
          return;
        }
        if (d.mode === 'move') {
          const deltaBeat = this._snap(this._xToBeat(x) - d.startBeat);
          const anchor = d.original.find((n) => n.id === d.noteId);
          const targetMidi = this._yToMidi(y);
          const deltaRow = anchor ? this._rowIndexOfMidi(targetMidi) - this._rowIndexOfMidi(anchor.midi) : 0;
          const moveIds = this.selected.has(d.noteId) ? this.selected : new Set([d.noteId]);
          const rows = this._cachedRowMidis.length;
          this.localNotes = d.original.map((n) => {
            if (!moveIds.has(n.id)) return n;
            const ri = Math.min(Math.max(this._rowIndexOfMidi(n.midi) + deltaRow, 0), rows - 1);
            return { ...n, start: Math.max(n.start + deltaBeat, 0), midi: this._cachedRowMidis[ri] };
          });
          this._renderNotes();
          return;
        }
        if (d.mode === 'resize') {
          const anchor = d.original.find((n) => n.id === d.noteId);
          if (!anchor) return;
          const newEnd = Math.max(this._snap(this._xToBeat(x)), anchor.start + snapBeats);
          const ids = this.selected.has(d.noteId) ? this.selected : new Set([d.noteId]);
          const delta = newEnd - (anchor.start + anchor.duration);
          this.localNotes = d.original.map((n) => (ids.has(n.id) ? { ...n, duration: Math.max(n.duration + delta, snapBeats) } : n));
          this._renderNotes();
        }
      });

      const finishPointer = () => {
        const d = this.drag;
        this.drag = null;
        if (!d) return;
        if (d.mode === 'marquee') {
          const box = this.marquee;
          this.marquee = null;
          this._paintMarquee();
          if (!box) return;
          const bx0 = Math.min(box.x0, box.x1), bx1 = Math.max(box.x0, box.x1);
          const by0 = Math.min(box.y0, box.y1), by1 = Math.max(box.y0, box.y1);
          const isDrum = this._isDrum(), rowH = this._rowH();
          for (const n of this.localNotes) {
            const nx0 = n.start * BEAT_WIDTH;
            const nx1 = nx0 + (isDrum ? rowH - 4 : Math.max(n.duration * BEAT_WIDTH, 4));
            const ny0 = this._midiToY(n.midi), ny1 = ny0 + rowH;
            if (nx0 < bx1 && nx1 > bx0 && ny0 < by1 && ny1 > by0) this.selected.add(n.id);
          }
          this._renderNotes();
          this._emitSelection();
          return;
        }
        if (d.mode === 'create' || d.moved) this._commit(this.localNotes);
      };
      this.gridEl.addEventListener('pointerup', finishPointer);
      this.gridEl.addEventListener('pointercancel', finishPointer);

      // Keyboard shortcuts on roll
      this.rootEl.addEventListener('keydown', (e) => {
        if (!this.state.track) return;
        const mod = e.metaKey || e.ctrlKey;
        const k = e.key.toLowerCase();
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (!this.selected.size) return;
          e.preventDefault();
          const next = this.localNotes.filter((n) => !this.selected.has(n.id));
          this.selected.clear();
          this._emitSelection();
          this._commit(next);
        } else if (mod && k === 'a') {
          e.preventDefault();
          this.selected = new Set(this.localNotes.map((n) => n.id));
          this._renderNotes();
          this._emitSelection();
        } else if (mod && k === 'c') {
          if (!this.selected.size) return;
          e.preventDefault();
          const picked = this.localNotes.filter((n) => this.selected.has(n.id));
          const minStart = Math.min(...picked.map((n) => n.start));
          clipboard = picked.map((n) => ({ ...n, start: n.start - minStart }));
        } else if (mod && k === 'v') {
          if (!clipboard.length) return;
          e.preventDefault();
          const at = this._snap(this.state.playheadBeats || 0);
          const pasted = clipboard.map((n) => ({ ...n, id: C.uid('n'), track: this.state.track.id, start: n.start + at }));
          this.selected = new Set(pasted.map((n) => n.id));
          this._emitSelection();
          this._commit([...this.localNotes, ...pasted]);
        } else if (mod && k === 'd') {
          if (!this.selected.size) return;
          e.preventDefault();
          const picked = this.localNotes.filter((n) => this.selected.has(n.id));
          const minStart = Math.min(...picked.map((n) => n.start));
          const maxEnd = Math.max(...picked.map((n) => n.start + n.duration));
          const sb = this.state.snapBeats;
          const span = Math.max(Math.ceil((maxEnd - minStart) / sb) * sb, sb);
          const copies = picked.map((n) => ({ ...n, id: C.uid('n'), start: n.start + span }));
          this.selected = new Set(copies.map((n) => n.id));
          this._emitSelection();
          this._commit([...this.localNotes, ...copies]);
        } else if (e.key === 'ArrowLeft' && this.selected.size) {
          e.preventDefault(); this._nudge(-this.state.snapBeats, 0, false);
        } else if (e.key === 'ArrowRight' && this.selected.size) {
          e.preventDefault(); this._nudge(this.state.snapBeats, 0, false);
        } else if (e.key === 'ArrowUp' && this.selected.size) {
          e.preventDefault(); this._nudge(0, -1, e.shiftKey);
        } else if (e.key === 'ArrowDown' && this.selected.size) {
          e.preventDefault(); this._nudge(0, 1, e.shiftKey);
        } else if (e.key === 'Escape' && this.selected.size) {
          this.selected.clear();
          this._renderNotes();
          this._emitSelection();
        }
      });
    }

    _nudge(dBeat, dRow, octave) {
      const isDrum = this._isDrum();
      const rows = this._cachedRowMidis.length;
      const next = this.localNotes.map((n) => {
        if (!this.selected.has(n.id)) return n;
        let midi = n.midi;
        if (dRow !== 0) {
          if (isDrum) {
            const ri = Math.min(Math.max(this._rowIndexOfMidi(n.midi) + dRow, 0), rows - 1);
            midi = this._cachedRowMidis[ri];
          } else {
            midi = Math.min(Math.max(n.midi - dRow * (octave ? 12 : 1), C.MIDI_MIN), C.MIDI_MAX);
          }
        }
        return { ...n, midi, start: Math.max(n.start + dBeat, 0) };
      });
      this._commit(next);
    }

    _paintMarquee() {
      if (!this.marquee) { this.marqueeEl.hidden = true; return; }
      this.marqueeEl.hidden = false;
      this.marqueeEl.style.left = `${Math.min(this.marquee.x0, this.marquee.x1)}px`;
      this.marqueeEl.style.top = `${Math.min(this.marquee.y0, this.marquee.y1)}px`;
      this.marqueeEl.style.width = `${Math.abs(this.marquee.x1 - this.marquee.x0)}px`;
      this.marqueeEl.style.height = `${Math.abs(this.marquee.y1 - this.marquee.y0)}px`;
    }

    dispose() {
      cancelAnimationFrame(this.rafPlay);
      cancelAnimationFrame(this.rafScroll);
      this._ro?.disconnect();
      this._unsubNote?.();
      this._unsubStop?.();
    }
  }

  root.MusicRoll = MusicRoll;
})(globalThis);
