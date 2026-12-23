// Writes PDF Studio documents with pdf-lib. Tested in write.test.js.
(() => {
  'use strict';
  const { toPage, apply, rectToPage, bounds, overlaps, arrowHead, LINE, ASCENT } = globalThis.Marks;

  const FACES = {
    sans: ['Helvetica', 'HelveticaBold'], serif: ['TimesRoman', 'TimesRomanBold'], mono: ['Courier', 'CourierBold'],
  };

  /**
   * Build a PDF.
   *   pages    [{ src, index, rot, crop?, marks? }]
   *   sources  Map id -> { kind: 'pdf'|'image'|'blank', name, bytes, mime?, sizes, form? }
   *   setup    { paper, margin, header, footer, numbers, start, size, watermark: { text|asset, opacity, size, color, angle } }
   *   assets   Map id -> { bytes, mime }
   *   raster(bytes, rects)  -> { bytes, mime } picture of a one-page PDF with the rects painted black
   *   textImage(mark)       -> { bytes, w, h } for text the standard PDF fonts cannot write
   */
  async function build(PDFLib, job) {
    const { pages, sources, setup = {}, info = {}, progress } = job;
    const { PDFDocument, PDFName } = PDFLib;
    const ctx = { PDFLib, job, fonts: new Map(), images: new Map(), clean: job.cache || new Map() };

    const only = sources.get(pages[0]?.src);
    const redacts = (p) => (p.marks || []).some((m) => m.type === 'redact');
    // A whole PDF, only marked or reordered, keeps its links, outline and form.
    const whole = only?.kind === 'pdf' && pages.length === only.sizes.length && !pages.some(redacts)
      && pages.every((p) => p.src === pages[0].src) && new Set(pages.map((p) => p.index)).size === pages.length;

    let out;
    if (whole) {
      out = await open(PDFLib, only);
      fillForm(PDFLib, out, only.form);
      const all = out.getPages();
      if (pages.some((p, i) => p.index !== i)) {
        for (let i = all.length - 1; i >= 0; i--) out.removePage(i);
        for (const p of pages) out.addPage(all[p.index]);
      }
      if (job.infoChanged) out.catalog.delete(PDFName.of('Metadata')); // It would still say the old details.
    } else {
      out = await PDFDocument.create();
    }
    ctx.out = out;

    for (let i = 0; i < pages.length; i++) {
      progress?.(i / pages.length);
      const p = pages[i];
      const page = whole ? out.getPage(i) : redacts(p) ? await redactedPage(ctx, p) : await addPage(ctx, p);
      await decorate(ctx, page, p, redacts(p));
      if (setup.paper) resize(PDFLib, page, setup);
      await dress(ctx, page, setup, i, pages.length);
    }

    if (info.title != null) out.setTitle(info.title);
    if (info.author != null) out.setAuthor(info.author);
    if (info.subject != null) out.setSubject(info.subject);
    if (info.keywords != null) out.setKeywords(info.keywords.split(',').map((k) => k.trim()).filter(Boolean));
    out.setProducer('Phygineer PDF Studio');
    out.setModificationDate(new Date());
    if (!whole) out.setCreator('Phygineer PDF Studio');
    if (job.shrink) await shrink(PDFLib, out, job.shrink);
    return out.save({ useObjectStreams: true, updateFieldAppearances: false });

    async function addPage(c, p) {
      const src = sources.get(p.src);
      if (src.kind === 'blank') return out.addPage(src.sizes[0]);
      if (src.kind === 'image') {
        const [w, h] = src.sizes[0];
        const page = out.addPage([w, h]);
        page.drawImage(await image(c, `source:${p.src}`, src), { x: 0, y: 0, width: w, height: h });
        return page;
      }
      const [copied] = await out.copyPages(await cleanDoc(c, p.src, src), [p.index]);
      return out.addPage(copied);
    }
  }

  async function open(PDFLib, src) {
    const doc = await PDFLib.PDFDocument.load(src.bytes, { ignoreEncryption: true, updateMetadata: false });
    if (doc.isEncrypted) throw new Error(`${src.name} is locked against changes by its author, so it cannot be saved`);
    return doc;
  }

  /** Set form values. Fields the file does not have are ignored. */
  function fillForm(PDFLib, doc, values) {
    if (!values || !Object.keys(values).length) return;
    const form = doc.getForm();
    for (const [name, value] of Object.entries(values)) {
      const field = form.getFieldMaybe(name);
      if (!field || field.isReadOnly()) continue;
      if (field instanceof PDFLib.PDFTextField) {
        const max = field.getMaxLength();
        field.setText(max === undefined ? String(value) : String(value).slice(0, max));
      } else if (field instanceof PDFLib.PDFCheckBox) value ? field.check() : field.uncheck();
      else if (field instanceof PDFLib.PDFRadioGroup || field instanceof PDFLib.PDFDropdown || field instanceof PDFLib.PDFOptionList) {
        value ? field.select(value) : field.clear();
      }
    }
    try {
      form.updateFieldAppearances();
    } catch {
      throw new Error('A form answer uses letters this PDF form cannot show. Add it with the Text tool instead.');
    }
  }

  /**
   * A copy of a source whose pages do not refer to each other. Copying a page also copies everything
   * it points to, so a link would otherwise bring deleted or redacted pages along, hidden in the file.
   */
  function cleanDoc(ctx, id, src) {
    const { PDFLib } = ctx;
    if (!ctx.clean.has(id)) ctx.clean.set(id, (async () => {
      const { PDFName, PDFDict, PDFArray } = PDFLib;
      const name = (s) => PDFName.of(s);
      const doc = await open(PDFLib, src);
      if (doc.catalog.has(name('AcroForm'))) {
        fillForm(PDFLib, doc, src.form);
        try { doc.getForm().flatten({ updateFieldAppearances: false }); } catch { /* Fields keep the look they had. */ }
      }
      for (const page of doc.getPages()) {
        for (const key of ['B', 'AA', 'Thumb', 'PieceInfo']) page.node.delete(name(key));
        const annots = page.node.lookup(name('Annots'));
        if (!(annots instanceof PDFArray)) continue;
        const keep = [];
        for (let i = 0; i < annots.size(); i++) {
          const annot = annots.lookup(i);
          if (!(annot instanceof PDFDict)) continue;
          const kind = annot.lookup(name('Subtype'))?.toString();
          if (kind === '/Popup') continue;
          for (const key of ['P', 'Dest', 'Parent', 'Popup', 'IRT', 'AA']) annot.delete(name(key));
          const action = annot.lookup(name('A'));
          const isUrl = action instanceof PDFDict && action.lookup(name('S'))?.toString() === '/URI';
          if (isUrl) action.delete(name('Next'));
          else annot.delete(name('A'));
          if (kind === '/Link' && !isUrl) continue;
          keep.push(annots.get(i));
        }
        page.node.set(name('Annots'), doc.context.obj(keep));
      }
      return doc;
    })());
    return ctx.clean.get(id);
  }

  /** Redaction that holds: the page becomes a picture, so nothing below the black boxes is left. */
  async function redactedPage(ctx, p) {
    const { PDFLib, job, out } = ctx;
    const src = job.sources.get(p.src), [w, h] = src.sizes[p.index];
    const marks = p.marks.filter((m) => m.type !== 'redact' && m.type !== 'note');
    const flat = await build(PDFLib, { ...job, pages: [{ ...p, rot: 0, crop: null, marks }], setup: {}, info: {}, shrink: null, progress: null });
    const pic = await job.raster(flat, p.marks.filter((m) => m.type === 'redact').map(bounds));
    const page = out.addPage([w, h]);
    page.drawImage(await embed(out, pic), { x: 0, y: 0, width: w, height: h });
    return page;
  }

  const embed = (out, { bytes, mime }) => (mime === 'image/jpeg' ? out.embedJpg(bytes) : out.embedPng(bytes));
  function image(ctx, key, file) {
    if (!ctx.images.has(key)) ctx.images.set(key, embed(ctx.out, file));
    return ctx.images.get(key);
  }
  async function font(ctx, m) {
    const face = (FACES[m.font] || FACES.sans)[m.bold ? 1 : 0];
    if (!ctx.fonts.has(face)) ctx.fonts.set(face, await ctx.out.embedFont(ctx.PDFLib.StandardFonts[face]));
    return ctx.fonts.get(face);
  }
  const color = (PDFLib, hex) => {
    const n = Number.parseInt(String(hex || '#000000').slice(1), 16);
    return PDFLib.rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  };

  /** Text with its top left at the current origin (y up). */
  async function writeText(ctx, page, m, opacity) {
    const face = await font(ctx, m), { PDFLib } = ctx, lines = m.text.split('\n');
    let plain = true;
    try { for (const line of lines) face.encodeText(line); } catch { plain = false; }
    if (plain) {
      lines.forEach((line, i) => page.drawText(line, { x: 0, y: -m.size * (ASCENT + 0.1 + i * LINE), size: m.size, font: face, color: color(PDFLib, m.color), opacity }));
      return;
    }
    const pic = await ctx.job.textImage(m);
    page.drawImage(await ctx.out.embedPng(pic.bytes), { x: 0, y: -pic.h, width: pic.w, height: pic.h, opacity });
  }

  async function decorate(ctx, page, p, redacted) {
    const { PDFLib, job, out } = ctx;
    const { degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix, PDFName, PDFHexString, BlendMode } = PDFLib;
    const base = page.getRotation().angle, matrix = toPage(base, page.getCropBox());
    const box = page.getCropBox(), high = base % 180 ? box.width : box.height;
    const black = redacted ? p.marks.filter((m) => m.type === 'redact').map(bounds) : [];

    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));
    const at = async (m, fn) => {
      const turn = (-(m.angle || 0) * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(cos, sin, -sin, cos, m.x, high - m.y));
      await fn();
      page.pushOperators(popGraphicsState());
    };
    const line = (points, m) => page.pushOperators(
      pushGraphicsState(), PDFLib.setStrokingColor(color(PDFLib, m.color)), PDFLib.setLineWidth(m.width),
      PDFLib.setLineCap(PDFLib.LineCapStyle.Round), PDFLib.setLineJoin(PDFLib.LineJoinStyle.Round),
      ...points.map(([x, y], i) => (i ? PDFLib.lineTo(x, high - y) : PDFLib.moveTo(x, high - y))), PDFLib.stroke(), popGraphicsState());

    for (const m of redacted ? p.marks.filter((k) => k.type === 'note') : p.marks || []) {
      const edge = { borderColor: color(PDFLib, m.color), borderWidth: m.width, color: m.fill ? color(PDFLib, m.fill) : undefined };
      if (m.type === 'text') await at(m, () => writeText(ctx, page, m));
      else if (m.type === 'image') {
        const pic = await image(ctx, `asset:${m.asset}`, job.assets.get(m.asset));
        await at(m, () => page.drawImage(pic, { x: 0, y: -m.h, width: m.w, height: m.h, opacity: m.opacity }));
      } else if (m.type === 'highlight') {
        for (const r of m.rects) {
          const thin = m.style === 'underline' ? 0.9 : m.style === 'strike' ? 0.52 : null;
          const height = thin === null ? r.h : Math.max(1, r.h * 0.07);
          page.drawRectangle({ x: r.x, y: high - r.y - r.h * (thin ?? 0) - height, width: r.w, height, color: color(PDFLib, m.color), ...(thin === null ? { opacity: 0.55, blendMode: BlendMode.Multiply } : {}) });
        }
      } else if (m.type === 'ink') for (const s of m.strokes) line(s.length > 1 ? s : [s[0], s[0]], m);
      else if (m.type === 'line' || m.type === 'arrow') {
        line([[m.x, m.y], [m.x2, m.y2]], m);
        if (m.type === 'arrow') line(arrowHead(m), m);
      } else if (m.type === 'rect') page.drawRectangle({ x: m.x, y: high - m.y - m.h, width: m.w, height: m.h, ...edge });
      else if (m.type === 'ellipse') page.drawEllipse({ x: m.x + m.w / 2, y: high - m.y - m.h / 2, xScale: m.w / 2, yScale: m.h / 2, ...edge });
      else if (m.type === 'note' && !black.some((r) => overlaps(r, bounds(m)))) {
        const r = rectToPage(matrix, bounds(m), high), c = color(PDFLib, m.color);
        page.node.addAnnot(out.context.register(out.context.obj({
          Type: 'Annot', Subtype: 'Text', Rect: [r.x, r.y, r.x + r.width, r.y + r.height], Name: 'Comment', F: 28,
          C: [c.red, c.green, c.blue], Contents: PDFHexString.fromText(m.text), T: PDFHexString.fromText(m.author || ''),
        })));
      }
    }
    page.pushOperators(popGraphicsState());

    if (p.crop) {
      const c = rectToPage(matrix, p.crop, high);
      page.setCropBox(c.x, c.y, c.width, c.height);
      for (const key of ['TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(key));
    }
    if (p.rot) page.setRotation(degrees((base + p.rot) % 360));
  }

  const PAPERS = { a3: [841.89, 1190.55], a4: [595.28, 841.89], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008], square: [612, 612], slide: [540, 960] };
  /** Put what the page shows on another size of paper, as large as fits. The paper turns to match the page. */
  function resize(PDFLib, page, { paper, margin = 0 }) {
    const { PDFName, pushGraphicsState, popGraphicsState, concatTransformationMatrix } = PDFLib, box = page.getCropBox(), size = PAPERS[paper];
    if (!size) return;
    const [short, long] = size, [w, h] = box.width > box.height ? [long, short] : [short, long], edge = Math.min(margin, short / 3);
    const k = Math.min((w - edge * 2) / box.width, (h - edge * 2) / box.height), x = box.x * k - (w - box.width * k) / 2, y = box.y * k - (h - box.height * k) / 2;
    // Clip to what was shown, so parts outside a crop do not appear in the new margins.
    page.node.normalize(); page.getContentStream();
    const { context } = page.doc, clip = [PDFLib.rectangle(box.x, box.y, box.width, box.height), PDFLib.clip(), PDFLib.endPath()];
    const start = context.register(context.contentStream([pushGraphicsState(), concatTransformationMatrix(k, 0, 0, k, 0, 0), ...clip])), end = context.register(context.contentStream([popGraphicsState()]));
    page.node.wrapContentStreams(start, end); page.contentStream = page.contentStreamRef = undefined; // What is written next is not scaled.
    page.scaleAnnotations(k, k);
    page.setMediaBox(x, y, w, h); page.setCropBox(x, y, w, h);
    for (const key of ['TrimBox', 'BleedBox', 'ArtBox']) page.node.delete(PDFName.of(key));
  }

  const POSITIONS = { 'bottom-center': [0.5, 1], 'bottom-right': [1, 1], 'bottom-left': [0, 1], 'top-right': [1, 0], 'top-center': [0.5, 0], 'top-left': [0, 0] };

  /** Header, footer, page numbers and watermark, upright on the page as it is finally shown. */
  async function dress(ctx, page, setup, i, total) {
    const { PDFLib } = ctx, mark = setup.watermark, box = page.getCropBox(), turned = page.getRotation().angle;
    const [wide, high] = turned % 180 ? [box.height, box.width] : [box.width, box.height];
    const say = (text) => String(text).replace(/\{page\}/g, i + (setup.start || 1)).replace(/\{pages\}/g, total + (setup.start || 1) - 1)
      .replace(/\{date\}/g, new Date().toLocaleDateString()).replace(/\{name\}/g, ctx.job.name || '');
    const lines = [];
    if (setup.header) lines.push([say(setup.header), 0.5, 0]);
    if (setup.footer) lines.push([say(setup.footer), setup.numbers === 'bottom-center' ? 0 : 0.5, 1]);
    if (POSITIONS[setup.numbers]) lines.push([say(setup.numberText || '{page}'), ...POSITIONS[setup.numbers]]);
    const hasMark = mark && (mark.text || mark.asset);
    if (!lines.length && !hasMark) return;

    page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(...toPage(turned, box)));
    const place = async (x, y, angle, fn) => {
      const cos = Math.cos(angle), sin = Math.sin(angle);
      page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(cos, sin, -sin, cos, x, y));
      await fn();
      page.pushOperators(PDFLib.popGraphicsState());
    };
    const measure = async (m) => {
      try { return (await font(ctx, m)).widthOfTextAtSize(m.text, m.size); } catch { return (await ctx.job.textImage(m)).w; }
    };
    if (hasMark) {
      const angle = ((mark.angle ?? 45) * Math.PI) / 180;
      if (mark.asset) {
        const pic = await image(ctx, `asset:${mark.asset}`, ctx.job.assets.get(mark.asset));
        const w = (wide * (mark.size || 50)) / 100, h = (w * pic.height) / pic.width;
        await place(wide / 2, high / 2, angle, () => page.drawImage(pic, { x: -w / 2, y: -h / 2, width: w, height: h, opacity: mark.opacity }));
      } else {
        const m = { text: mark.text, size: 100, bold: true, color: mark.color || '#888888' };
        m.size = (100 * wide * ((mark.size || 70) / 100)) / (await measure(m));
        const w = await measure(m);
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)], [x, y] = [-w / 2, m.size * 0.55];
        await place(wide / 2 + x * cos - y * sin, high / 2 + x * sin + y * cos, angle, () => writeText(ctx, page, m, mark.opacity ?? 0.2));
      }
    }
    for (const [text, across, down] of lines) {
      const m = { text, size: setup.size || 10, color: '#444444' }, w = await measure(m), edge = 28;
      await place(edge + (wide - edge * 2 - w) * across, down ? edge + m.size * 0.3 : high - edge + m.size * 0.7, 0, () => writeText(ctx, page, m));
    }
    page.pushOperators(PDFLib.popGraphicsState());
  }

  /** Make photos inside the file smaller. recode(bytes) returns { bytes, w, h } or null. */
  async function shrink(PDFLib, doc, recode) {
    const { PDFName, PDFRawStream, PDFArray, PDFNumber } = PDFLib, name = (s) => PDFName.of(s);
    await doc.flush();
    for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream) || obj.dict.lookup(name('Subtype'))?.toString() !== '/Image') continue;
      const get = (key) => obj.dict.lookup(name(key));
      const filter = get('Filter') instanceof PDFArray && get('Filter').size() === 1 ? get('Filter').lookup(0) : get('Filter');
      if (filter?.toString() !== '/DCTDecode' || get('Decode') || get('Mask')) continue;
      const space = get('ColorSpace');
      const parts = space instanceof PDFArray && space.lookup(0)?.toString() === '/ICCBased' ? space.lookup(1)?.dict.lookup(name('N'))?.asNumber() : null;
      if (!['/DeviceRGB', '/DeviceGray'].includes(space?.toString()) && parts !== 1 && parts !== 3) continue; // CMYK would change colour.
      const next = await recode(obj.contents).catch(() => null);
      if (!next || next.bytes.length >= obj.contents.length * 0.95) continue;
      obj.dict.set(name('Width'), PDFNumber.of(next.w));
      obj.dict.set(name('Height'), PDFNumber.of(next.h));
      obj.dict.set(name('ColorSpace'), name('DeviceRGB'));
      obj.dict.set(name('Filter'), name('DCTDecode'));
      obj.dict.delete(name('DecodeParms'));
      doc.context.assign(ref, PDFRawStream.of(obj.dict, next.bytes));
    }
  }

  globalThis.PdfWrite = { build, POSITIONS, PAPERS };
})();
