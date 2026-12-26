import test from 'node:test';
import assert from 'node:assert/strict';

await import('./core.js');
const { SEARCH, toAddress, resolve, Jar, decode, refreshTarget, useStandIn, isRobotCheck, searchWords, adaptModule, loadModules } = globalThis.BrowserCore;

test('typed text becomes an address or a search', () => {
  assert.equal(toAddress('example.com'), 'https://example.com/');
  assert.equal(toAddress('example.com/a?b=c#d'), 'https://example.com/a?b=c#d');
  assert.equal(toAddress(' http://example.com '), 'http://example.com/');
  assert.equal(toAddress('localhost:3000/x'), 'https://localhost:3000/x');
  assert.equal(toAddress('blue umbrella'), SEARCH + 'blue%20umbrella');
  assert.equal(toAddress('what is node.js'), SEARCH + 'what%20is%20node.js');
  for (const bad of ['', '  ', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd']) assert.equal(toAddress(bad), null, bad);
  assert.equal(resolve('javascript:1', 'https://a.com'), null);
  assert.equal(resolve('/x', 'https://a.com/y'), 'https://a.com/x');
});

test('cookies go back only where they belong', () => {
  let time = 1_000_000;
  const jar = new Jar(() => time);
  jar.set('a=1; Path=/', 'https://shop.example.com/x');
  jar.set('b=2; Domain=example.com; Path=/; HttpOnly', 'https://shop.example.com/x');
  jar.set('c=3; Path=/cart; Max-Age=10', 'https://shop.example.com/');
  assert.equal(jar.header('https://shop.example.com/cart/1'), 'c=3; a=1; b=2');
  assert.equal(jar.header('https://shop.example.com/cartoon'), 'a=1; b=2');
  assert.equal(jar.header('https://www.example.com/'), 'b=2');
  assert.equal(jar.header('https://badexample.com/'), '');
  assert.equal(jar.header('https://shop.example.com/', { forScript: true }), 'a=1');
  time += 11_000;
  assert.equal(jar.header('https://shop.example.com/cart/1'), 'a=1; b=2');
  jar.set('a=; Max-Age=0; Path=/', 'https://shop.example.com/');
  assert.equal(jar.header('https://shop.example.com/'), 'b=2');
});

test('a site cannot set cookies for others, and scripts cannot replace protected ones', () => {
  const jar = new Jar();
  assert.equal(jar.set('x=1; Domain=other.com', 'https://a.com/'), false);
  assert.equal(jar.set('x=1; Domain=com', 'https://a.com/'), false);
  assert.equal(jar.set('x=1; Domain=co.uk', 'https://a.co.uk/'), false);
  assert.equal(jar.set('x=1; Secure', 'http://a.com/'), false);
  jar.set('s=real; HttpOnly; Path=/', 'https://a.com/');
  assert.equal(jar.set('s=fake; Path=/', 'https://a.com/', { fromScript: true }), false);
  jar.set('n=1; SameSite=None; Secure; Path=/', 'https://a.com/');
  assert.equal(jar.header('https://a.com/', { crossSitePost: true }), 'n=1');
});

test('pages decode with their own charset, and refreshes are followed only when quick', () => {
  assert.equal(decode(new Uint8Array([0xe9]).buffer, 'text/html; charset=iso-8859-1'), 'é');
  assert.equal(decode(new TextEncoder().encode('<meta charset="utf-8">é').buffer), '<meta charset="utf-8">é');
  assert.equal(refreshTarget('0; url=/next', 'https://a.com/x'), 'https://a.com/next');
  assert.equal(refreshTarget("3;URL='https://b.com/'", 'https://a.com/'), 'https://b.com/');
  assert.equal(refreshTarget('300; url=/next', 'https://a.com/x'), null);
  assert.equal(refreshTarget('5', 'https://a.com/x'), null);
});

test('inline scripts use the stand-in for location, and nothing else changes', () => {
  for (const [from, to] of [
    ["location.href = '/a'", "__phyLocation.href = '/a'"], ["window.location='/a'", "__phyLocation.href ='/a'"], ['document.location.replace(x)', '__phyLocation.replace(x)'],
    ['if (location.pathname === "/")', 'if (__phyLocation.pathname === "/")'],
  ]) assert.equal(useStandIn(from), to);
  for (const same of ['var location = 1', 'item.location.href', '{ location: 1 }', 'location == x', 'mylocation.href', '"location.href"', 'user.location = 2', 'location => 1']) assert.equal(useStandIn(same), same);
});

test('script files keep a location of their own, and use the stand-in for the page’s', () => {
  assert.equal(useStandIn('var a=window.location,b=a.href'), 'var a=__phyLocation,b=a.href');
  assert.equal(useStandIn('new URL(e,window.location)'), 'new URL(e,__phyLocation)');
  assert.equal(useStandIn('function go(location){return location.pathname+window.location.search}'), 'function go(location){return location.pathname+__phyLocation.search}');
  assert.equal(useStandIn('({location})=>location.pathname'), '({location})=>location.pathname');
  assert.equal(useStandIn('if(x)location="/a"'), 'if(x)__phyLocation.href ="/a"');
});

test('modules get full addresses, and everything they import is found once', async () => {
  const { code, needs } = adaptModule('import a,{b as c}from"./a.js";import"/b.js";export*from"kit";import x from"unknown";const d=()=>import("./d.js");import.meta.url', 'https://a.com/js/main.js', { kit: 'https://b.com/kit.js' });
  assert.deepEqual(needs, ['https://a.com/js/a.js', 'https://a.com/b.js', 'https://b.com/kit.js']);
  assert.equal(code, 'import a,{b as c}from"https://a.com/js/a.js";import"https://a.com/b.js";export*from"https://b.com/kit.js";import x from"unknown";const d=()=>__phyImport("https://a.com/js/main.js","./d.js");"https://a.com/js/main.js"');
  const files = { 'https://a.com/1.js': 'import "./2.js"', 'https://a.com/2.js': 'import "./1.js"; import "./gone.js"' };
  const reads = [];
  const out = await loadModules(['https://a.com/1.js'], { read: async (url) => { reads.push(url); return files[url] ?? null; } });
  assert.deepEqual([...out.keys()], ['https://a.com/1.js', 'https://a.com/2.js']);
  assert.equal(reads.length, 3);
});

test('robot checks are recognised, and ordinary pages are not', () => {
  for (const reply of [
    { url: 'https://www.google.com/sorry/index?continue=x', status: 429 }, { url: 'https://www.google.co.in/sorry/index', status: 429 },
    { url: 'https://www.npmjs.com/package/x', status: 403, headers: { 'cf-mitigated': 'challenge' } }, { url: 'https://html.duckduckgo.com/html/?q=x', status: 202 },
  ]) assert.equal(isRobotCheck(reply), true, reply.url);
  for (const url of ['https://www.google.com/search?q=hi', 'https://notgoogle.com/sorry/x', 'https://a.com/sorry/', 'https://duckduckgo.com/?q=x']) assert.equal(isRobotCheck({ url, status: 200 }), false, url);
  assert.equal(searchWords('https://www.google.com/search?q=hi+there&x=1'), 'hi there');
  assert.equal(searchWords('https://www.google.com/'), null);
  assert.equal(searchWords('https://a.com/?q=hi'), null);
});
