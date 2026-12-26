let count = 0;
document.getElementById('add').addEventListener('click', () => {
  count += 1;
  document.getElementById('count').textContent = count;
  console.log('readings', count);
});
console.log('counter ready');
