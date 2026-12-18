/*
 * Topics in Learning Reels. Each topic's files are loaded only when it is opened; each file calls
 * Reels.chapter(topicId, { id, title, summary, cards }) once per chapter.
 *
 * A card is one of:
 *   { t: 'Title', b: 'Body text', code?, out?, more?, run? }   a lesson
 *   { quiz: { ask, options, answer, why }, b?, code? }          a quick check
 * Body text supports `code`, **bold** and blank-line paragraphs. `out` is the exact console output
 * of `code`; the tests run every snippet (JavaScript in Node, Python with python3) and compare.
 * `run: false` marks code that cannot run. A card may also carry
 *   graph: { fns: [expr | { f, label, color, dashed }], params: { name: [min, max, step, value] },
 *            x: [min, max], y: [min, max], points: [[xExpr, yExpr, label]], readout: 'text {expr}' }
 * where expressions are JavaScript with Math's functions in scope (sqrt, abs, sin, log2, …).
 */
window.ReelsCatalog = [
  {
    id: 'javascript',
    title: 'JavaScript',
    tagline: 'From first line to async, classes and iterators',
    level: 'Beginner → Advanced',
    lang: 'js',
    runnable: true,
    accent: '#f5d547',
    blurb:
      'The language of the web, one idea per card. Every code card runs right here: tap **Run**, then **Edit** it and try your own ideas.',
    files: [
      'topics/javascript/01-first-steps.js',
      'topics/javascript/02-variables.js',
      'topics/javascript/03-types.js',
      'topics/javascript/04-strings.js',
      'topics/javascript/05-numbers.js',
      'topics/javascript/06-control-flow.js',
      'topics/javascript/07-functions.js',
      'topics/javascript/08-arrays.js',
      'topics/javascript/09-objects.js',
      'topics/javascript/10-classes.js',
      'topics/javascript/11-errors.js',
      'topics/javascript/12-async.js',
      'topics/javascript/13-collections.js',
      'topics/javascript/14-habits.js',
    ],
  },
  {
    id: 'python',
    title: 'Python',
    tagline: 'Readable code for scripts, data and automation',
    level: 'Beginner → Intermediate',
    lang: 'py',
    runnable: false,
    accent: '#60a5fa',
    blurb:
      'The friendliest serious language, one idea per card. Each code card shows the exact output Python prints, and every one is checked against a real Python interpreter.',
    files: [
      'topics/python/01-first-steps.js',
      'topics/python/02-types.js',
      'topics/python/03-numbers.js',
      'topics/python/04-strings.js',
      'topics/python/05-conditions.js',
      'topics/python/06-loops.js',
      'topics/python/07-lists.js',
      'topics/python/08-tuples-sets.js',
      'topics/python/09-dicts.js',
      'topics/python/10-functions.js',
      'topics/python/11-comprehensions.js',
      'topics/python/12-classes.js',
      'topics/python/13-errors-files.js',
      'topics/python/14-modules.js',
    ],
  },
  {
    id: 'algebra',
    title: 'Algebra',
    tagline: 'Equations, functions and graphs you can drag',
    level: 'Foundations',
    lang: 'math',
    runnable: false,
    accent: '#f472b6',
    blurb:
      'The language of maths, from order of operations to exponentials. Graph cards are live: drag the sliders and watch lines, parabolas and curves respond.',
    files: [
      'topics/algebra/01-numbers.js',
      'topics/algebra/02-expressions.js',
      'topics/algebra/03-linear-equations.js',
      'topics/algebra/04-inequalities.js',
      'topics/algebra/05-exponents.js',
      'topics/algebra/06-functions.js',
      'topics/algebra/07-lines.js',
      'topics/algebra/08-systems.js',
      'topics/algebra/09-polynomials.js',
      'topics/algebra/10-quadratics.js',
      'topics/algebra/11-rational.js',
      'topics/algebra/12-exponentials.js',
      'topics/algebra/13-sequences.js',
      'topics/algebra/14-transformations.js',
    ],
  },
];
