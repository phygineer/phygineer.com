/*
 * Topics in Learning Reels. Each topic's files are loaded only when it is opened; each file calls
 * Reels.chapter(topicId, { id, title, summary, cards }) once per chapter.
 *
 * A card is one of:
 *   { t: 'Title', b: 'Body text', code?, out?, more?, run? }   a lesson
 *   { quiz: { ask, options, answer, why }, b?, code? }          a quick check
 * Body text supports `code`, **bold** and blank-line paragraphs. `out` is the exact console output
 * of `code`; the tests run every snippet and compare. `run: false` marks code that cannot run here.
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
];
