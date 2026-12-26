export const STARTER_FILES = Object.freeze({
  'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Starter site</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main>
    <h1>Hello from Code Studio</h1>
    <p>Edit <code>index.html</code>, <code>styles.css</code> and <code>app.js</code>, then run Preview.</p>
    <button id="ping" type="button">Log a message</button>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
  'styles.css': `html, body { margin: 0; font-family: system-ui, sans-serif; background: #0f141a; color: #e8eef5; }
main { max-width: 40rem; margin: 12vh auto; padding: 0 1.5rem; }
h1 { font-size: 1.8rem; }
code { background: #1c2430; padding: 0.1em 0.4em; border-radius: 6px; }
button { margin-top: 1rem; padding: 0.55rem 0.9rem; border: 0; border-radius: 8px; background: #3b82f6; color: #fff; cursor: pointer; }
`,
  'app.js': `const button = document.getElementById('ping');
button.addEventListener('click', () => {
  console.log('Starter site is running');
  console.warn('This warning is from app.js');
});
console.log('app.js loaded');
`,
});

export function starterFileList() {
  return Object.keys(STARTER_FILES);
}
