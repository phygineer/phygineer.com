var CodeStudioRuntime=(()=>{var $=Object.defineProperty;var Q=Object.getOwnPropertyDescriptor;var ee=Object.getOwnPropertyNames;var te=Object.prototype.hasOwnProperty;var S=(e,t,r)=>()=>{if(r)throw r[0];try{return e&&(t=e(e=0)),t}catch(o){throw r=[o],o}};var re=(e,t)=>{for(var r in t)$(e,r,{get:t[r],enumerable:!0})},oe=(e,t,r,o)=>{if(t&&typeof t=="object"||typeof t=="function")for(let n of ee(t))!te.call(e,n)&&n!==r&&$(e,n,{get:()=>t[n],enumerable:!(o=Q(t,n))||o.enumerable});return e};var ne=e=>oe($({},"__esModule",{value:!0}),e);var I=S(()=>{});var X,ye,T,Ye,C=S(()=>{X="files",ye="settings",T="desktop",Ye=Object.freeze(["kv",X,ye,T])});var it,st,at,lt,ct,G=S(()=>{I();C();it=`${"fs:"}/`,st=`${"fs:"}trash:`,at=`${"fs:"}trash-item:`,lt=Object.freeze({txt:"text/plain",md:"text/markdown",markdown:"text/markdown",json:"application/json",csv:"text/csv",tsv:"text/tab-separated-values",physheet:"application/vnd.phygineer.workbook+json",js:"text/javascript",mjs:"text/javascript",css:"text/css",html:"text/html",htm:"text/html",xml:"application/xml",svg:"image/svg+xml",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",pdf:"application/pdf",wav:"audio/wav",mp3:"audio/mpeg",ogg:"audio/ogg",mp4:"video/mp4",webm:"video/webm",zip:"application/zip"}),ct=new TextEncoder});var De={};re(De,{DEFAULT_CODE_FILE_HANDLER:()=>J,DEFAULT_CODE_PACKAGE_COMMAND:()=>V,PREVIEW_BASE:()=>z,PREVIEW_CHANNEL:()=>_,PREVIEW_CSP:()=>F,PREVIEW_SANDBOX:()=>ie,PreviewError:()=>h,STARTER_FILES:()=>Y,buildCodePackageManifest:()=>Ue,buildPackageFileMap:()=>Fe,buildPreviewDocument:()=>fe,buildPreviewFileMap:()=>Z,bumpSemver:()=>Ve,collectPackageAssets:()=>ze,commandToManifest:()=>R,fileToDataUrl:()=>H,isPreviewSandboxSafe:()=>pe,lookupPreviewFile:()=>ce,mimeForPreviewPath:()=>D,normalizePreviewConsoleMessage:()=>he,resolvePreviewPath:()=>y,validateCommandDecl:()=>E,validatePackageDraft:()=>Re});var ie="allow-scripts",_="preview-console",z="https://code-studio.preview/",F=["default-src 'none'","script-src 'unsafe-inline' 'unsafe-eval' blob: data:","style-src 'unsafe-inline' blob: data:","img-src blob: data:","font-src blob: data:","media-src blob: data:","connect-src blob: data:","worker-src blob: data:","frame-src 'none'","child-src 'none'","form-action 'none'","base-uri 'none'","object-src 'none'"].join("; "),se=/[\x00-\x1f\x7f]/,ae=Object.freeze({html:"text/html;charset=utf-8",htm:"text/html;charset=utf-8",css:"text/css;charset=utf-8",js:"text/javascript;charset=utf-8",mjs:"text/javascript;charset=utf-8",json:"application/json;charset=utf-8",md:"text/markdown;charset=utf-8",txt:"text/plain;charset=utf-8",svg:"image/svg+xml",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",ico:"image/x-icon",woff:"font/woff",woff2:"font/woff2"}),h=class extends Error{constructor(t,r){super(r),this.name="PreviewError",this.code=t}};function D(e){let t=String(e||""),r=t.lastIndexOf(".");return r===-1||r===t.length-1?"application/octet-stream":ae[t.slice(r+1).toLowerCase()]||"application/octet-stream"}function le(e){let t=String(e||"").replace(/^\/+/,""),r=t.lastIndexOf("/");return r===-1?"":t.slice(0,r+1)}function y(e,{from:t="index.html"}={}){if(typeof e!="string"||!e.trim())throw new h("invalid_args","Preview path is required.");let r=e.trim();if(se.test(r)||r.includes("\\"))throw new h("invalid_args",`Unsafe preview path: ${r}`);if(r.startsWith("#")||r.startsWith("javascript:")||r.startsWith("mailto:"))return{kind:"skip",path:r};if(r.startsWith("data:")||r.startsWith("blob:"))return{kind:"inline",path:r};let o=/^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(r);if(o)return{kind:"external",path:r,protocol:o[1].toLowerCase()};if(r.startsWith("//")||r.startsWith("/")||/^[a-zA-Z]:/.test(r))throw new h("invalid_args",`Absolute preview path is not allowed: ${r}`);let n=le(t)+r,i=[];for(let s of n.split("/"))if(!(!s||s===".")){if(s===".."){if(i.length===0)throw new h("invalid_args",`Path traversal is not allowed: ${r}`);i.pop();continue}i.push(s)}return{kind:"local",path:i.join("/")}}function ce(e,t,{from:r="index.html"}={}){let o=y(t,{from:r});if(o.kind!=="local")return{...o,file:null};let n=e?.[o.path]??e?.["/"+o.path]??null;return n?{...o,file:n,missing:!1}:{...o,file:null,missing:!0}}function P(e){if(e instanceof Uint8Array)return e;if(e instanceof ArrayBuffer)return new Uint8Array(e);if(ArrayBuffer.isView(e))return new Uint8Array(e.buffer,e.byteOffset,e.byteLength);if(typeof e=="string")return new TextEncoder().encode(e);if(e&&typeof e.text=="string")return new TextEncoder().encode(e.text);if(e&&e.bytes)return P(e.bytes);throw new h("invalid_args","Unsupported preview file content.")}function H(e,t){let r=t&&t.mime||D(e),o=P(t?.content??t?.text??t),n="";for(let s=0;s<o.length;s++)n+=String.fromCharCode(o[s]);let i=typeof btoa=="function"?btoa(n):Buffer.from(o).toString("base64");return`data:${r};base64,${i}`}function Z(e){let t=e instanceof Map?[...e.entries()]:Object.entries(e||{}),r={};for(let[o,n]of t){let i=y(String(o).replace(/^\/+/,""),{from:""});if(i.kind!=="local"||!i.path)throw new h("invalid_args",`Invalid project path: ${o}`);r[i.path]=H(i.path,n)}return r}function v(e){return JSON.stringify(e).replace(/</g,"\\u003c").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029")}function ue(e,t,r){return String(e).replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi,(o,n,i,s)=>{let c;try{c=y(s,{from:r})}catch{return o}if(c.kind!=="local")return o;let u=t[c.path];return u?`${n}=${i}${u}${i}`:o})}function de(e,t){return`<script>
(() => {
  const files = ${v(e)};
  const entry = ${v(t)};
  const base = ${v(z)};
  const channel = ${v(_)};
  const show = (value) => {
    try {
      if (value instanceof Error) return value.message;
      if (typeof value === 'string') return value;
      return JSON.stringify(value);
    } catch {
      return '[unreadable]';
    }
  };
  const post = (level, args, extra) => {
    const payload = {
      phy: channel,
      level,
      args: (args || []).map(show).slice(0, 20),
      file: extra?.file || '',
      line: Number.isInteger(extra?.line) ? extra.line : 0,
    };
    try { parent.postMessage(payload, '*'); } catch { /* parent is unreachable by design */ }
  };
  const resolveLocal = (href, from) => {
    try {
      if (typeof href !== 'string') href = String(href?.url || href || '');
      if (!href || href.startsWith('data:') || href.startsWith('blob:')) return href;
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//')) return null;
      const url = new URL(href, base + (from || entry));
      if (url.origin !== new URL(base).origin) return null;
      const path = decodeURIComponent(url.pathname).replace(/^\\/+/, '');
      return Object.prototype.hasOwnProperty.call(files, path) ? files[path] : null;
    } catch {
      return null;
    }
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const href = typeof input === 'string' ? input : input && input.url;
    const mapped = resolveLocal(href, entry);
    if (mapped) return nativeFetch(mapped, init);
    return Promise.reject(new TypeError('Network is disabled in Code Studio preview'));
  };
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const open = XHR.prototype.open;
    XHR.prototype.open = function (method, url, ...rest) {
      const mapped = resolveLocal(url, entry);
      if (mapped) return open.call(this, method, mapped, ...rest);
      throw new TypeError('Network is disabled in Code Studio preview');
    };
  }
  for (const level of ['log', 'warn', 'error', 'info']) {
    const original = console[level] ? console[level].bind(console) : () => {};
    console[level] = (...args) => {
      post(level === 'info' ? 'log' : level, args, {});
      original(...args);
    };
  }
  addEventListener('error', (event) => {
    if (event.message) post('error', [event.message], { file: Object.keys(files).find((path) => files[path] === event.filename) || (event.filename?.startsWith('data:') ? '' : entry), line: event.lineno || 0 });
  });
  addEventListener('unhandledrejection', (event) => {
    post('error', ['Unhandled rejection: ' + show(event.reason)], {});
  });
  addEventListener('securitypolicyviolation', (event) => {
    post('error', ['Blocked by preview CSP (' + event.effectiveDirective + '): ' + event.blockedURI], {});
  });
})();
<\/script>`}function fe(e,{entry:t="index.html"}={}){let r=Z(e),o=y(t,{from:""});if(o.kind!=="local")throw new h("invalid_args","Preview entry must be a local HTML file.");if(!r[o.path])throw new h("not_found",`Preview entry "${o.path}" is missing.`);let i="",s=e instanceof Map?e.get(o.path):e[o.path];if(typeof s=="string")i=s;else if(s?.text)i=s.text;else if(s?.content&&typeof s.content=="string")i=s.content;else{let f=P(s?.content??s);i=new TextDecoder("utf-8",{fatal:!1}).decode(f)}let c=ue(i,r,o.path),u=de(r,o.path),p=`<meta http-equiv="Content-Security-Policy" content="${F}">`;return/<head>/i.test(c)?c.replace(/<head>/i,`<head>${p}${u}`):`<!doctype html><head>${p}${u}</head>${c}`}function pe(e){let t=String(e||"").split(/\s+/).filter(Boolean);return t.includes("allow-scripts")&&!t.includes("allow-same-origin")}function he(e){if(!e||e.phy!==_)return null;let t=e.level==="warn"||e.level==="error"?e.level:"log",r=Array.isArray(e.args)?e.args.map(i=>String(i).slice(0,2e3)).slice(0,20):[],o=typeof e.file=="string"?e.file.slice(0,240):"",n=Number.isInteger(e.line)&&e.line>0?e.line:0;return{level:t,args:r,file:o,line:n,text:r.join(" ")}}var x={atom:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="19" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>
    <circle cx="24" cy="24" r="7.5" fill="currentColor" fill-opacity="0.16" class="ico-pulse"/>
    <circle cx="24" cy="24" r="3.2" fill="currentColor"/>
    <g class="ico-orbit-a">
      <ellipse cx="24" cy="24" rx="19" ry="7.2" stroke="currentColor" stroke-width="1.6"/>
      <circle cx="43" cy="24" r="2.1" fill="currentColor"/>
    </g>
    <g class="ico-orbit-b">
      <ellipse cx="24" cy="24" rx="19" ry="7.2" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.82" transform="rotate(60 24 24)"/>
      <circle cx="14.5" cy="7.5" r="1.9" fill="currentColor"/>
    </g>
    <ellipse cx="24" cy="24" rx="19" ry="7.2" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.65" transform="rotate(120 24 24)" class="ico-orbit-c"/>
  </svg>`,flask:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M18 9h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M20 9v10.2l-8.4 14.5A3.4 3.4 0 0 0 14.5 39h19a3.4 3.4 0 0 0 2.9-5.3L28 19.2V9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14.2 29.2h19.6l2.6 4.5A3.4 3.4 0 0 1 33.5 39h-19a3.4 3.4 0 0 1-2.9-5.3l2.6-4.5Z" fill="currentColor" fill-opacity="0.22"/>
    <path d="M14.5 29.2c3-.9 6.2.9 9.5 0s6.5-.9 9.5 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M22.5 16h3M22 22h4" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.4" stroke-linecap="round"/>
    <circle cx="20.5" cy="33.5" r="1.6" fill="currentColor" class="ico-float-a"/>
    <circle cx="27" cy="31.8" r="1.3" fill="currentColor" class="ico-float-b"/>
    <circle cx="24" cy="26.5" r="1.1" fill="currentColor" class="ico-float-c"/>
  </svg>`,dna:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <g class="ico-pulse">
      <path d="M16 8c0 8 16 8 16 16s-16 8-16 16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M32 8c0 8-16 8-16 16s16 8 16 16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-opacity="0.68"/>
      <path d="M18 12.5h12M18 35.5h12M17 17.5h14M17 30.5h14M20.5 24h7" stroke="currentColor" stroke-width="1.5" stroke-opacity="0.65" stroke-linecap="round"/>
      <circle cx="16" cy="12.5" r="1.8" fill="currentColor"/>
      <circle cx="32" cy="12.5" r="1.8" fill="currentColor"/>
      <circle cx="32" cy="35.5" r="1.8" fill="currentColor"/>
      <circle cx="16" cy="35.5" r="1.8" fill="currentColor"/>
    </g>
  </svg>`,sigma:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="8" y="8" width="32" height="32" rx="8" stroke="currentColor" stroke-opacity="0.18" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="M24 10v28M10 24h28" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>
    <path d="M32.5 14.5H16.2l9.4 9.5-9.4 9.5h16.3" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
    <circle cx="32.5" cy="14.5" r="1.9" fill="currentColor" class="ico-pulse"/>
    <circle cx="32.5" cy="33.5" r="1.9" fill="currentColor" class="ico-pulse"/>
  </svg>`,wave:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M6 24h36" stroke="currentColor" stroke-opacity="0.2" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="M6 24c4-11 8-11 12 0s8 11 12 0 8-11 12 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="ico-pulse"/>
    <circle cx="12" cy="15.8" r="1.9" fill="currentColor" class="ico-float-a"/>
    <circle cx="36" cy="15.8" r="1.9" fill="currentColor" class="ico-float-b"/>
  </svg>`,orbit:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="7" fill="currentColor" fill-opacity="0.16"/>
    <circle cx="24" cy="24" r="3.6" fill="currentColor"/>
    <g class="ico-spin">
      <circle cx="24" cy="24" r="16" stroke="currentColor" stroke-width="1.5" stroke-dasharray="4 4"/>
      <circle cx="40" cy="24" r="2.4" fill="currentColor"/>
    </g>
  </svg>`,cpu:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="13" y="13" width="22" height="22" rx="4" stroke="currentColor" stroke-width="1.7"/>
    <rect x="19" y="19" width="10" height="10" rx="2" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.5" class="ico-pulse"/>
    <path d="M19 8v5M29 8v5M19 35v5M29 35v5M8 19h5M8 29h5M35 19h5M35 29h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`,gamepad:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M17 14h14c3.8 0 6.2 2.2 7.4 5.9l3 9.8c1.3 4.4-4.2 7.1-6.9 3.5l-3.4-4.5a4 4 0 0 0-3.2-1.5h-7.8a4 4 0 0 0-3.2 1.5l-3.4 4.5c-2.7 3.6-8.2.9-6.9-3.5l3-9.8C10.8 16.2 13.2 14 17 14Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M16 20v8M12 24h8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
    <circle cx="31.5" cy="21.5" r="1.8" fill="currentColor" class="ico-pulse"/>
    <circle cx="35.5" cy="25.5" r="1.8" fill="currentColor" class="ico-pulse"/>
  </svg>`,phi:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="19" stroke="currentColor" stroke-opacity="0.16" stroke-width="1.2" stroke-dasharray="3 3"/>
    <ellipse cx="24" cy="24" rx="13.5" ry="9.5" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.9" class="ico-pulse"/>
    <path d="M24 8v32M20 8.5h8M20 39.5h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="24" cy="24" r="2.6" fill="currentColor" class="ico-pulse"/>
  </svg>`,compass:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="17" stroke="currentColor" stroke-opacity="0.24" stroke-width="1.4"/>
    <circle cx="24" cy="24" r="13" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 4"/>
    <path d="m29.5 18.5-3.4 8.9-8.9 3.4 3.4-8.9 8.9-3.4Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="ico-pulse"/>
    <circle cx="24" cy="24" r="2" fill="currentColor"/>
  </svg>`,wrench:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M30.5 9.5a9 9 0 0 0-9.6 12L9.8 32.6a3.4 3.4 0 0 0 4.8 4.8l11.1-11.1a9 9 0 0 0 12-9.6l-5.3 5.3-4.6-1.1-1.1-4.6 5.3-5.3a9 9 0 0 0-1.5-.5Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="12.2" cy="35" r="1.5" fill="currentColor" class="ico-pulse"/>
    <path d="M36 32l2.5 2.5M38.5 29.5 41 32M33.5 34.5 36 37" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,gear:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <g class="ico-spin">
      <circle cx="24" cy="24" r="14.5" stroke="currentColor" stroke-width="5" stroke-dasharray="5.7 5.7"/>
      <circle cx="24" cy="24" r="11.5" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7"/>
      <circle cx="24" cy="24" r="4.5" stroke="currentColor" stroke-width="1.7"/>
    </g>
  </svg>`,sliders:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M8 14h32M8 24h32M8 34h32" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M8 14h20M8 24h8M8 34h26" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
    <circle cx="28" cy="14" r="3.6" fill="currentColor" class="ico-pulse"/>
    <circle cx="16" cy="24" r="3.6" fill="currentColor"/>
    <circle cx="34" cy="34" r="3.6" fill="currentColor" class="ico-pulse"/>
  </svg>`,gauge:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M9.5 33a15 15 0 1 1 29 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M9.5 33a15 15 0 0 1 4.5-14.6" stroke="currentColor" stroke-width="4" stroke-opacity="0.22" stroke-linecap="round"/>
    <path d="M24 12.5v3M14 16.5l2 2M34 16.5l-2 2M10.5 26h3M34.5 26h3" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.5" stroke-linecap="round"/>
    <path d="m24 30 7.5-9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" class="ico-pulse"/>
    <circle cx="24" cy="30" r="3" fill="currentColor"/>
    <path d="M17 38h14" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.6" stroke-linecap="round"/>
  </svg>`,ruler:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M7 32 32 7l9 9-25 25-9-9Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="m12 27 3.5 3.5M16 23l2.2 2.2M20 19l3.5 3.5M24 15l2.2 2.2M28 11l3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,puzzle:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 16h8a4 4 0 1 1 8 0h8v8a4 4 0 1 1 0 8v8h-8a4 4 0 1 0-8 0h-8V16Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="20" cy="28" r="2" fill="currentColor" class="ico-pulse"/>
  </svg>`,circuit:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M6 24h7l2.5-7 4 14 4-14 4 14 4-14 2.5 7h8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
    <path d="M10 33h28" stroke="currentColor" stroke-opacity="0.2" stroke-width="1.2" stroke-dasharray="3 3"/>
    <circle cx="6" cy="24" r="2.8" fill="currentColor" class="ico-pulse"/>
    <circle cx="42" cy="24" r="2.8" fill="currentColor" class="ico-pulse"/>
  </svg>`,bolt:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="18" stroke="currentColor" stroke-opacity="0.16" stroke-width="1.2" stroke-dasharray="3 3" class="ico-spin"/>
    <path d="M27 6 13 27h10l-3 15 15-22H25l2-14Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" class="ico-pulse"/>
  </svg>`,battery:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="7" y="15" width="30" height="18" rx="4" stroke="currentColor" stroke-width="1.8"/>
    <path d="M37 20.5h2.5a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H37" stroke="currentColor" stroke-width="1.8"/>
    <rect x="11" y="19" width="6" height="10" rx="1.5" fill="currentColor"/>
    <rect x="19" y="19" width="6" height="10" rx="1.5" fill="currentColor" fill-opacity="0.7"/>
    <rect x="27" y="19" width="6" height="10" rx="1.5" fill="currentColor" fill-opacity="0.4" class="ico-pulse"/>
  </svg>`,bulb:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 9a11 11 0 0 0-6.6 19.8c1.4 1.1 2.1 2.6 2.1 4.2v1h9v-1c0-1.6.7-3.1 2.1-4.2A11 11 0 0 0 24 9Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M19.5 38h9M21 42h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
    <path d="M21 26l1.5-5 1.5 3 1.5-3 1.5 5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" class="ico-pulse"/>
    <path d="M24 3v2M9 9l1.5 1.5M39 9l-1.5 1.5M5 20h2M41 20h2" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.5" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,scope:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="6" y="10" width="36" height="28" rx="4" stroke="currentColor" stroke-width="1.7"/>
    <path d="M6 24h36M24 10v28" stroke="currentColor" stroke-opacity="0.16" stroke-width="1"/>
    <path d="M9 30h5V18h7v12h7V18h7v12h4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
  </svg>`,magnet:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M11 10v14a13 13 0 0 0 26 0V10h-7.5v14a5.5 5.5 0 0 1-11 0V10H11Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M11 16h7.5M29.5 16H37" stroke="currentColor" stroke-width="1.7"/>
    <path d="M11 10h7.5v6H11zM29.5 10H37v6h-7.5z" fill="currentColor" fill-opacity="0.45"/>
    <path d="M8 6c-2 1-2.5 2.5-2.5 4M40 6c2 1 2.5 2.5 2.5 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="ico-float-a"/>
  </svg>`,antenna:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 26 18 42M24 26l6 16M20 36h8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="24" cy="22" r="3.2" fill="currentColor"/>
    <path d="M17.5 15.5a9 9 0 0 0 0 13M30.5 15.5a9 9 0 0 1 0 13" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" class="ico-pulse"/>
    <path d="M12 10a16.5 16.5 0 0 0 0 24M36 10a16.5 16.5 0 0 1 0 24" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.6" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,terminal:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="6" y="9" width="36" height="30" rx="4" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.7"/>
    <path d="M6 15h36" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.4"/>
    <path d="m13 22 5.5 4.5L13 31" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="22" y="29.5" width="9" height="2.4" rx="1.2" fill="currentColor" class="ico-pulse"/>
  </svg>`,code:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="m17 14-10 10 10 10M31 14l10 10-10 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="m27.5 10-7 28" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.8" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,database:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="24" cy="12" rx="14" ry="5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.7" class="ico-pulse"/>
    <path d="M10 12v24c0 2.8 6.3 5 14 5s14-2.2 14-5V12" stroke="currentColor" stroke-width="1.7"/>
    <path d="M10 24c0 2.8 6.3 5 14 5s14-2.2 14-5" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.6"/>
    <circle cx="32" cy="20" r="1.3" fill="currentColor" class="ico-pulse"/>
    <circle cx="32" cy="32" r="1.3" fill="currentColor" class="ico-pulse"/>
  </svg>`,network:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 24 11 11M24 24l13-13M24 24 11 37M24 24l13 13M11 11h26M11 37h26" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.5"/>
    <circle cx="24" cy="24" r="5" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.7" class="ico-pulse"/>
    <circle cx="11" cy="11" r="3.4" fill="currentColor"/>
    <circle cx="37" cy="11" r="3.4" fill="currentColor"/>
    <circle cx="11" cy="37" r="3.4" fill="currentColor"/>
    <circle cx="37" cy="37" r="3.4" fill="currentColor"/>
  </svg>`,globe:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="16.5" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.7"/>
    <ellipse cx="24" cy="24" rx="7" ry="16.5" stroke="currentColor" stroke-width="1.5"/>
    <path d="M7.5 24h33M10 15.5h28M10 32.5h28" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.4" class="ico-pulse"/>
  </svg>`,lock:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M16 21v-5a8 8 0 0 1 16 0v5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
    <rect x="11" y="21" width="26" height="19" rx="4" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7"/>
    <g class="ico-pulse">
      <circle cx="24" cy="29" r="2.6" fill="currentColor"/>
      <path d="M24 30v4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    </g>
  </svg>`,key:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="15" cy="24" r="8" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.8"/>
    <circle cx="13" cy="24" r="2.4" fill="currentColor" class="ico-pulse"/>
    <path d="M23 24h18M35 24v6M40 24v4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,shield:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 6 38 11v11c0 9.5-6 16-14 20-8-4-14-10.5-14-20V11l14-5Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="m17.5 24 4.5 4.5 9-9.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ico-pulse"/>
  </svg>`,hash:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="6" y="6" width="36" height="36" rx="9" stroke="currentColor" stroke-opacity="0.16" stroke-width="1.2" stroke-dasharray="3 3"/>
    <path d="m20 11-4 26M32 11l-4 26M12 19h26M10 29h26" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="ico-draw"/>
  </svg>`,brain:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M23 10a5 5 0 0 0-8.5 2.5 5.5 5.5 0 0 0-4 8 5 5 0 0 0 0 8 5.5 5.5 0 0 0 5 7.5 5 5 0 0 0 7.5 2V10Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M25 10a5 5 0 0 1 8.5 2.5 5.5 5.5 0 0 1 4 8 5 5 0 0 1 0 8 5.5 5.5 0 0 1-5 7.5 5 5 0 0 1-7.5 2V10Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M15 19c2.5 0 4 1.5 4 3.5M33 19c-2.5 0-4 1.5-4 3.5M14.5 29c2-1 4.5 0 4.5 2.5M33.5 29c-2-1-4.5 0-4.5 2.5" stroke="currentColor" stroke-opacity="0.7" stroke-width="1.5" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,neuron:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M17 18 10 9M14 22l-8-2M17 26l-7 8M20 17l1-9M8 9l4 1M6 17v4" stroke="currentColor" stroke-opacity="0.7" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="19" cy="22" r="5.5" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.7"/>
    <path d="M24 25c5 2 8 6 11 11M35 36l5 1M35 36l1 5M35 36l4-3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
    <circle cx="29" cy="29" r="2" fill="currentColor" class="ico-pulse"/>
  </svg>`,sparkles:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M21 7c1.2 7.5 3.5 9.8 11 11-7.5 1.2-9.8 3.5-11 11-1.2-7.5-3.5-9.8-11-11 7.5-1.2 9.8-3.5 11-11Z" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" class="ico-pulse"/>
    <path d="M35 27c.7 4 1.9 5.3 6 6-4.1.7-5.3 1.9-6 6-.7-4.1-1.9-5.3-6-6 4.1-.7 5.3-2 6-6Z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" class="ico-float-a"/>
    <circle cx="12" cy="36" r="2" fill="currentColor" class="ico-float-b"/>
  </svg>`,eye:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M5 24s7-12 19-12 19 12 19 12-7 12-19 12S5 24 5 24Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="24" cy="24" r="6.5" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.6"/>
    <circle cx="24" cy="24" r="2.8" fill="currentColor" class="ico-pulse"/>
  </svg>`,scales:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 9v31M16 40h16M10 14h28" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <circle cx="24" cy="9" r="2.4" fill="currentColor" class="ico-pulse"/>
    <path d="m10 14-5 12M10 14l5 12M38 14l-5 12M38 14l5 12" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.4" stroke-linecap="round"/>
    <path d="M4.5 26a5.5 3.5 0 0 0 11 0h-11ZM32.5 26a5.5 3.5 0 0 0 11 0h-11Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
  </svg>`,book:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 14c-4-3-10-4-17-3v26c7-1 13 0 17 3 4-3 10-4 17-3V11c-7-1-13 0-17 3Z" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M24 14v26" stroke="currentColor" stroke-width="1.6"/>
    <path d="M11 17c3-.3 6.5 0 9 1M11 23c3-.3 6.5 0 9 1M28 18c2.5-1 6-1.3 9-1M28 24c2.5-1 6-1.3 9-1" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.4" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,prism:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="m3 29 14-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    <path d="M22 9 36 36H8L22 9Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <g class="ico-pulse">
      <path d="m29 24 15-6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
      <path d="m29 24 15-1" stroke="currentColor" stroke-opacity="0.75" stroke-width="1.7" stroke-linecap="round"/>
      <path d="m29 24 15 4" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.7" stroke-linecap="round"/>
    </g>
  </svg>`,pendulum:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 7h24" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <path d="M24 7v4M17 41a7 2 0 0 1 14 0" stroke="currentColor" stroke-opacity="0.25" stroke-width="1.3" stroke-dasharray="2 2.5"/>
    <g class="ico-swing">
      <path d="M24 7v24" stroke="currentColor" stroke-width="1.6"/>
      <circle cx="24" cy="34" r="5" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.7"/>
    </g>
    <circle cx="24" cy="7" r="2" fill="currentColor"/>
  </svg>`,telescope:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="m8 27 23-12 3.5 6.5-23 12L8 27Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="m31 15 4-2 3.5 6.5-4 2" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="m22 28-6 13M22 28l6 13" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
    <path d="M40 6v4M38 8h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="ico-pulse"/>
    <circle cx="28" cy="6" r="1.3" fill="currentColor" class="ico-float-a"/>
  </svg>`,planet:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="10" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.7"/>
    <ellipse cx="24" cy="24" rx="19" ry="5.5" stroke="currentColor" stroke-width="1.6" transform="rotate(-20 24 24)"/>
    <path d="M14.5 21.5a10 10 0 0 1 19-3.5" stroke="currentColor" stroke-opacity="0.35" stroke-width="3"/>
    <g class="ico-spin">
      <circle cx="24" cy="4" r="2" fill="currentColor"/>
    </g>
  </svg>`,rocket:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 5c6 5 8.5 12 8.5 20l-3 6h-11l-3-6c0-8 2.5-15 8.5-20Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="24" cy="18" r="3.2" stroke="currentColor" stroke-width="1.6"/>
    <path d="m15.5 25-5 6v5l6-4M32.5 25l5 6v5l-6-4" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M21 34c0 4 3 9 3 9s3-5 3-9" fill="currentColor" fill-opacity="0.35" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" class="ico-pulse"/>
  </svg>`,thermometer:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M19.5 10a4.5 4.5 0 0 1 9 0v18.5a8.5 8.5 0 1 1-9 0V10Z" stroke="currentColor" stroke-width="1.7"/>
    <g class="ico-pulse">
      <circle cx="24" cy="35" r="4.5" fill="currentColor"/>
      <path d="M24 33V18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    </g>
    <path d="M32 13h4M32 18h3M32 23h4" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,flame:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 5c2 7 11 10 11 21a11 11 0 0 1-22 0c0-5 3-8.5 5.5-10.5 0 4 2 6.5 4 6.5-1-6 .5-11 1.5-17Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M24 25c2.5 3 5 5 5 8.5a5 5 0 0 1-10 0c0-3 2.5-5 5-8.5Z" fill="currentColor" fill-opacity="0.5" class="ico-pulse"/>
  </svg>`,droplet:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 6c6 8 13 14.5 13 22a13 13 0 0 1-26 0c0-7.5 7-14 13-22Z" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M16.5 27.5a8 8 0 0 0 5 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,molecule:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="m16 16 17 5M16 16l4 18M33 21l-13 13M33 21l4 15" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.7"/>
    <circle cx="16" cy="16" r="6" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.7" class="ico-pulse"/>
    <circle cx="33" cy="21" r="4.5" fill="currentColor"/>
    <circle cx="20" cy="34" r="4.5" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.7"/>
    <circle cx="37" cy="36" r="3" fill="currentColor" class="ico-pulse"/>
  </svg>`,microbe:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <g class="ico-spin">
      <path d="M24 13V7M24 35v6M13 24H7M35 24h6M16.2 16.2l-4.2-4.2M31.8 31.8l4.2 4.2M16.2 31.8 12 36M31.8 16.2 36 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      <circle cx="24" cy="6" r="2" fill="currentColor"/><circle cx="24" cy="42" r="2" fill="currentColor"/>
      <circle cx="6" cy="24" r="2" fill="currentColor"/><circle cx="42" cy="24" r="2" fill="currentColor"/>
      <circle cx="11" cy="11" r="2" fill="currentColor"/><circle cx="37" cy="37" r="2" fill="currentColor"/>
      <circle cx="11" cy="37" r="2" fill="currentColor"/><circle cx="37" cy="11" r="2" fill="currentColor"/>
    </g>
    <circle cx="24" cy="24" r="11" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.7"/>
    <circle cx="20.5" cy="21" r="2.4" fill="currentColor" class="ico-pulse"/>
    <circle cx="28" cy="27.5" r="1.8" fill="currentColor" class="ico-pulse"/>
  </svg>`,leaf:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M39 9C22 9 9 17 9 32c0 3 1 5 2 6 15 0 28-11 28-29Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M7 41C16 30 24 22 33 15M20 28h-6M25 23l-1-6M28 20h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,heart:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 40S8 31 8 19a8 8 0 0 1 16-2.5A8 8 0 0 1 40 19c0 12-16 21-16 21Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M6 25h10l3-6 4 11 3-5h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
  </svg>`,chart:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M8 8v32h32" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="13" y="27" width="5" height="13" rx="1" fill="currentColor" fill-opacity="0.25"/>
    <rect x="21" y="20" width="5" height="20" rx="1" fill="currentColor" fill-opacity="0.25"/>
    <rect x="29" y="24" width="5" height="16" rx="1" fill="currentColor" fill-opacity="0.25"/>
    <path d="m12 24 9-9 7 5 11-12" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
    <circle cx="39" cy="8" r="2" fill="currentColor" class="ico-pulse"/>
  </svg>`,graph:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 14 26 9M10 14l12 12M26 9l12 13M22 26l16-4M22 26 12 37M22 26l12 12M38 22l-4 16M12 37h22" stroke="currentColor" stroke-opacity="0.35" stroke-width="1.4"/>
    <path d="M10 14l12 12 12 12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="ico-draw"/>
    <circle cx="10" cy="14" r="3.2" fill="currentColor"/>
    <circle cx="26" cy="9" r="2.6" fill="currentColor" fill-opacity="0.5"/>
    <circle cx="38" cy="22" r="2.6" fill="currentColor" fill-opacity="0.5"/>
    <circle cx="22" cy="26" r="3.2" fill="currentColor" class="ico-pulse"/>
    <circle cx="12" cy="37" r="2.6" fill="currentColor" fill-opacity="0.5"/>
    <circle cx="34" cy="38" r="3.2" fill="currentColor"/>
  </svg>`,tree:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 12 14 24M24 12l10 12M14 24l-6 12M14 24l5 12M34 24l-5 12M34 24l6 12" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.6"/>
    <rect x="18" y="6" width="12" height="8" rx="2.5" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.6" class="ico-pulse"/>
    <circle cx="14" cy="24" r="3.4" fill="currentColor"/>
    <circle cx="34" cy="24" r="3.4" fill="currentColor"/>
    <circle cx="8" cy="37" r="2.6" fill="currentColor"/><circle cx="19" cy="37" r="2.6" fill="currentColor"/>
    <circle cx="29" cy="37" r="2.6" fill="currentColor"/><circle cx="40" cy="37" r="2.6" fill="currentColor"/>
  </svg>`,sort:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M10 39v-7M17 39V26M24 39V20M31 39V14" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
    <path d="M38 39V8" stroke="currentColor" stroke-width="4" stroke-linecap="round" class="ico-pulse"/>
    <path d="M7 11c5-3 11-4 17-2" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2 3"/>
  </svg>`,infinity:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 24c-4-5-7-8-11-8a8 8 0 0 0 0 16c4 0 7-3 11-8s7-8 11-8a8 8 0 0 1 0 16c-4 0-7-3-11-8Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" class="ico-draw"/>
    <circle cx="35" cy="16" r="2" fill="currentColor" class="ico-pulse"/>
  </svg>`,fractal:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 7 42 39H6L24 7Z" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M15 23h18l-9 16-9-16Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
    <g class="ico-pulse">
      <path d="M19.5 15h9L24 23l-4.5-8ZM10.5 31h9L15 39l-4.5-8ZM28.5 31h9L33 39l-4.5-8Z" fill="currentColor" fill-opacity="0.35" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>
    </g>
  </svg>`,dice:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="8" y="8" width="32" height="32" rx="7" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.7"/>
    <circle cx="16.5" cy="16.5" r="2.6" fill="currentColor"/><circle cx="31.5" cy="16.5" r="2.6" fill="currentColor"/>
    <circle cx="24" cy="24" r="2.6" fill="currentColor" class="ico-pulse"/>
    <circle cx="16.5" cy="31.5" r="2.6" fill="currentColor"/><circle cx="31.5" cy="31.5" r="2.6" fill="currentColor"/>
  </svg>`,cube:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 7 39 15.5 24 24 9 15.5 24 7Z" fill="currentColor" fill-opacity="0.25" class="ico-pulse"/>
    <path d="M24 7 39 15.5v17L24 41 9 32.5v-17L24 7Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M9 15.5 24 24l15-8.5M24 24v17" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M9 32.5 24 24M39 32.5 24 24" stroke="currentColor" stroke-opacity="0.2" stroke-width="1.2" stroke-dasharray="2 2.5"/>
  </svg>`,clock:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="24" r="17" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.7"/>
    <path d="M24 9.5v2.5M24 36v2.5M9.5 24H12M36 24h2.5" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M24 24 18 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M24 24V12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" class="ico-spin"/>
    <circle cx="24" cy="24" r="2.2" fill="currentColor"/>
  </svg>`,palette:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M24 7a17 17 0 0 0 0 34c2 0 3-1.5 3-3 0-1-.5-1.8-1-2.5-.6-.7-1-1.5-1-2.5 0-1.7 1.3-3 3-3h4a9 9 0 0 0 9-9C41 13 33.5 7 24 7Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="15" cy="23" r="2.6" fill="currentColor" class="ico-pulse"/>
    <circle cx="19" cy="15" r="2.6" fill="currentColor"/>
    <circle cx="28" cy="13.5" r="2.6" fill="currentColor" class="ico-pulse"/>
    <circle cx="34.5" cy="20" r="2.6" fill="currentColor"/>
  </svg>`,music:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M19 34V12l19-4v22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="m19 17 19-4" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    <circle cx="14.5" cy="34" r="4.5" fill="currentColor" class="ico-pulse"/>
    <circle cx="33.5" cy="30" r="4.5" fill="currentColor" fill-opacity="0.6" stroke="currentColor" stroke-width="1.6"/>
  </svg>`,document:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M12 6h17l9 9v27H12V6Z" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M29 6v9h9" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M18 23h14M18 29h14M18 35h9" stroke="currentColor" stroke-opacity="0.6" stroke-width="1.6" stroke-linecap="round" class="ico-pulse"/>
  </svg>`,photo:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="6" y="9" width="36" height="30" rx="4" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.7"/>
    <path d="m6 33 10-10 8 8 5-5 13 12" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <circle cx="32" cy="18" r="3.5" fill="currentColor" class="ico-pulse"/>
  </svg>`,qr:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="7" y="7" width="13" height="13" rx="2" stroke="currentColor" stroke-width="1.7"/>
    <rect x="28" y="7" width="13" height="13" rx="2" stroke="currentColor" stroke-width="1.7"/>
    <rect x="7" y="28" width="13" height="13" rx="2" stroke="currentColor" stroke-width="1.7"/>
    <path d="M11.5 11.5h4v4h-4zM32.5 11.5h4v4h-4zM11.5 32.5h4v4h-4z" fill="currentColor"/>
    <path d="M28 28h5v5h-5zM36 36h5v5h-5zM36 28h5v4h-5zM28 37h4v4h-4z" fill="currentColor" fill-opacity="0.65" class="ico-pulse"/>
  </svg>`,note:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <path d="M9 8h22l8 8v24H9V8Z" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M15 18h12M15 24h16M15 30h8" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round"/>
    <path d="m27 37 13-13 4 4-13 13h-4v-4Z" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" class="ico-float-a"/>
  </svg>`,film:`<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect x="5" y="11" width="38" height="26" rx="4" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.7"/>
    <path d="M5 17h38M5 31h38" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.4"/>
    <path d="M11 11v6M18 11v6M25 11v6M32 11v6M39 11v6M11 31v6M18 31v6M25 31v6M32 31v6M39 31v6" stroke="currentColor" stroke-opacity="0.5" stroke-width="1.4"/>
    <path d="m21 20 7 4-7 4v-8Z" fill="currentColor" class="ico-pulse"/>
  </svg>`,chess:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M15 40h19M17 36h15c0-6-2-8-2-13 0-7-4-12-10-13l-1-4-3 5c-3 2-6 7-7 11l3 3 5-2c1 0 2 0 3-1-1 5-4 7-3 14Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="18.5" cy="16.5" r="1.4" fill="currentColor"/></svg>',checkers:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><ellipse cx="24" cy="29" rx="15" ry="7" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M9 29v4c0 4 7 7 15 7s15-3 15-7v-4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><ellipse cx="24" cy="16" rx="15" ry="7" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M9 16v4c0 4 7 7 15 7s15-3 15-7v-4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="m19 15 2 3h6l2-3-3 1-2-2-2 2-3-1Z" fill="currentColor"/></svg>',letters:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="8" y="8" width="32" height="32" rx="6" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M17 31l6-16h2l6 16M19.5 25h9" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.4"/><path d="M35 34v2" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',house:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M8 23 24 9l16 14" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M12 21v18h24V21L24 11 12 21Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M20 39V28h8v11" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M31 13V9h4v8" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',clue:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><circle cx="21" cy="21" r="12" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="m30 30 10 10" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="3"/><path d="M18 18a3.5 3.5 0 1 1 4.5 3.4c-1 .4-1.5 1-1.5 2.1" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="21" cy="27" r="1.3" fill="currentColor"/></svg>',ship:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M6 29h36l-5 9H12l-6-9Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M13 29v-6h16v6M18 23v-6h7v6M21 17v-6M29 25h9" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M6 42c3 0 3-1.5 6-1.5S15 42 18 42s3-1.5 6-1.5S27 42 30 42s3-1.5 6-1.5S39 42 42 42" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="0.55"/></svg>',hexes:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="m24 6 8 4.6v9.2l-8 4.6-8-4.6v-9.2L24 6Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="m16 20 8 4.6v9.2l-8 4.6-8-4.6v-9.2L16 20Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="m32 20 8 4.6v9.2l-8 4.6-8-4.6v-9.2L32 20Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',flag:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M14 42V7" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.2"/><path d="M14 9c6-4 11 4 20 0v15c-9 4-14-4-20 0V9Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M9 42h10M27 34l4 4 8-9" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',stones:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M8 16h32M8 32h32M16 8v32M32 8v32" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="0.45"/><circle cx="16" cy="16" r="6.5" fill="currentColor"/><circle cx="32" cy="32" r="6.5" fill="currentColor"/><circle cx="32" cy="16" r="6.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="16" cy="32" r="6.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',points:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="7" y="8" width="34" height="32" rx="4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M24 8v32" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="0.5"/><path d="m9 8 3.5 14L16 8M16 40l3.5-14L23 40M25 8l3.5 14L32 8M32 40l3.5-14L39 40" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="19.5" cy="13" r="2.6" fill="currentColor"/><circle cx="28.5" cy="35" r="2.6" fill="currentColor"/></svg>',ladder:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M15 42 21 6M29 42l6-36M17 32h14M18.5 24H32M20 16h13.5" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.2"/><path d="M7 37c5 3 7-3 3-6s-2-9 3-7" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.2"/><circle cx="14" cy="24" r="2" fill="currentColor"/></svg>',cups:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M7 34 11 17h8l4 17H7ZM25 34l4-17h8l4 17H25Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="24" cy="37" r="4" fill="currentColor"/><path d="M15 11c4-5 14-5 18 0m0 0V7m0 4h-4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="0.6"/></svg>',folder:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M6 14a4 4 0 0 1 4-4h9l5 5h14a4 4 0 0 1 4 4v16a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V14Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M6 21h36" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="0.5"/></svg>',store:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M9 21v16a3 3 0 0 0 3 3h24a3 3 0 0 0 3-3V21" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M7 18 11 8h26l4 10a5.7 5.7 0 0 1-11.3 0 5.7 5.7 0 0 1-11.4 0A5.7 5.7 0 0 1 7 18Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M20 40V30h8v10" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',robot:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="17" width="28" height="21" rx="7" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M24 17v-6M6 26v5M42 26v5M19 32h10" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="24" cy="9" r="2.2" fill="currentColor"/><circle cx="18.5" cy="26" r="2.2" fill="currentColor"/><circle cx="29.5" cy="26" r="2.2" fill="currentColor"/></svg>',sidebar:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="7" y="10" width="34" height="28" rx="5" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M19 10v28" stroke="currentColor" stroke-width="3"/></svg>',archive:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="7" y="9" width="34" height="9" rx="2.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M10 18v19a3 3 0 0 0 3 3h22a3 3 0 0 0 3-3V18M20 25h8" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',kanban:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="7" y="8" width="34" height="32" rx="4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><path d="M13 15h5v17h-5zM21.5 15h5v10h-5zM30 15h5v14h-5z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>'},Ge=Object.keys(x);var we="atom",ge="flask";function me(e){return typeof e=="string"?e.trim():""}function j(e,t=ge){let r=Object.hasOwn(x,t)?t:we,o=me(e);return o&&Object.hasOwn(x,o)?o:r}G();C();I();C();var xe=512*1024,M=60,N=300;var pt=Object.freeze({slug:"made-by-you",name:"Made by you",title:"Made by you",description:"Apps made on this desktop. They run without internet access and are saved in this browser.",icon:"sparkles",accent:null,sortOrder:1e3});var ht=["default-src 'none'","script-src 'unsafe-inline' 'unsafe-eval' blob:","style-src 'unsafe-inline' blob: data:","img-src blob: data:","media-src blob: data:","font-src blob: data:","connect-src blob: data:","worker-src blob:","frame-src 'none'","form-action 'none'","base-uri 'none'","webrtc 'block'","require-trusted-types-for 'script'","trusted-types default"].join("; ");var k="phygineer-package@1",jt=10*1024*1024,It=25*1024*1024;var Tt=Object.freeze({slug:"installed-packages",name:"Installed apps",title:"Installed apps",description:"Packaged apps installed on this desktop. They run offline in a sandbox.",icon:"package",accent:null,sortOrder:1010}),Ce="sparkles",Me=/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*$/,be=72,K=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/,q=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/,Ae=/^[a-z][a-z0-9._:-]{0,63}$/,Ee=/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+*-]+$/i,$e=/^\.?[a-z0-9]{1,16}$/i,Se=/^[a-zA-Z]:/,_e=/[\x00-\x1f\x7f]/,Pe=new Set(["invalid_args","not_found","conflict","denied","too_large","unavailable"]),Lt=Object.freeze({".html":"text/html; charset=utf-8",".htm":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".gif":"image/gif",".txt":"text/plain; charset=utf-8",".md":"text/markdown; charset=utf-8",".csv":"text/csv; charset=utf-8",".wasm":"application/wasm"}),a=class extends Error{constructor(t,r,o={}){super(r),Object.assign(this,o),this.name="PackageError",this.code=Pe.has(t)?t:"invalid_args"}},O=e=>typeof e=="string"?e.replace(/[\p{Cc}\p{Cf}\s]+/gu," ").trim():"";function b(e){return!!e&&typeof e=="object"&&!Array.isArray(e)}function je(e){return typeof e=="string"&&e.length>=2&&e.length<=be&&Me.test(e)}function A(e){if(typeof e!="string"||!K.test(e))throw new a("invalid_args",`Invalid semantic version: ${String(e)}`);let t=K.exec(e);return{major:Number(t[1]),minor:Number(t[2]),patch:Number(t[3]),prerelease:t[4]?t[4].split("."):[],build:t[5]??"",raw:e}}function W(e){if(typeof e!="string"||!e)throw new a("invalid_args","Package path must be a non-empty string.");if(_e.test(e)||e.includes("\\"))throw new a("invalid_args",`Unsafe package path: ${e}`);if(e.startsWith("/")||Se.test(e))throw new a("invalid_args",`Package path must be relative: ${e}`);let t=e.split("/");for(let r of t)if(!r||r==="."||r==="..")throw new a("invalid_args",`Unsafe package path segment in "${e}".`);return t.join("/")}function Ie(e){if(e===void 0)return[];if(!Array.isArray(e))throw new a("invalid_args","manifest.fileHandlers must be an array.");return e.map((t,r)=>{if(!b(t))throw new a("invalid_args",`fileHandlers[${r}] must be an object.`);let o=typeof t.mime=="string"?t.mime.trim().toLowerCase():"";if(!Ee.test(o))throw new a("invalid_args",`fileHandlers[${r}].mime is invalid: expected a type such as "text/csv".`);if(!Array.isArray(t.extensions)||t.extensions.length===0)throw new a("invalid_args",`fileHandlers[${r}].extensions must be a non-empty array.`);let n=[],i=new Set;for(let c of t.extensions){if(typeof c!="string"||!$e.test(c.trim()))throw new a("invalid_args",`fileHandlers[${r}] contains an invalid extension: ${JSON.stringify(c)}. Use letters and digits, such as ".csv".`);let u=c.trim().toLowerCase(),p=u.startsWith(".")?u:`.${u}`;i.has(p)||(i.add(p),n.push(p))}let s=typeof t.command=="string"?t.command.trim():"";if(t.command!==void 0&&!q.test(s))throw new a("invalid_args",`fileHandlers[${r}].command is invalid.`);return{mime:o,extensions:n,command:s}})}function Te(e,t=[]){if(e===void 0)return[];if(!Array.isArray(e))throw new a("invalid_args","manifest.commands must be an array.");let r=new Set;return e.map((o,n)=>{if(!b(o))throw new a("invalid_args",`commands[${n}] must be an object.`);let i=String(o.id??o.name??"").trim();if(!q.test(i))throw new a("invalid_args",`commands[${n}] needs an id made of letters, digits, dots, dashes or underscores.`);if(o.id!==void 0&&o.name!==void 0&&o.id!==o.name)throw new a("invalid_args",`commands[${n}] has two different names: "${o.id}" and "${o.name}".`);if(r.has(i))throw new a("invalid_args",`Duplicate command "${i}".`);r.add(i);let s=O(o.description??"");if(s.length>N)throw new a("invalid_args",`commands[${n}].description is too long.`);let c=O(o.title??"")||s||i;if(o.title!==void 0&&c.length>M)throw new a("invalid_args",`commands[${n}].title can be at most ${M} characters.`);let u=o.params??o.inputSchema??{type:"object",properties:{}};if(!b(u)||u.type!==void 0&&u.type!=="object")throw new a("invalid_args",`The params of command "${i}" must be a JSON Schema with "type": "object".`);if(o.effect!==void 0&&o.effect!=="read"&&o.effect!=="write")throw new a("invalid_args",`The effect of command "${i}" must be "read" or "write".`);let p=o.effect??(t.some(f=>Ne(f)==="write")?"write":"read");return{id:i,name:i,title:c,description:s,params:u,inputSchema:u,effect:p}})}function Le(e){if(e===void 0)return[];if(!Array.isArray(e))throw new a("invalid_args","manifest.permissions must be an array.");let t=[],r=new Set;for(let o=0;o<e.length;o++){let n=typeof e[o]=="string"?e[o].trim():"";if(!Ae.test(n))throw new a("invalid_args",`permissions[${o}] is invalid: ${JSON.stringify(e[o])}.`);r.has(n)||(r.add(n),t.push(n))}return t}function B(e){if(!b(e))throw new a("invalid_args","Package manifest must be a JSON object.");if(e.format!==k)throw new a("invalid_args",`Unsupported package format: ${String(e.format)}`);if(!je(e.id))throw new a("invalid_args",`Invalid package id: ${String(e.id)}`);let t=[],r=(d,w)=>{try{return d()}catch(m){if(!(m instanceof a))throw m;return t.push(m.message),w}},o=(d,w,m)=>r(()=>{let g=O(e[d]??""),U=`Package ${d}`;if(!g&&m)throw new a("invalid_args",`${U} is required.`);if(g.length>w)throw new a("invalid_args",`${U} can be at most ${w} characters.`);return g},"");r(()=>A(e.version));let n=o("title",M,!0),i=o("summary",N,!1),s=r(()=>{let d=W(e.entry);if(d==="manifest.json")throw new a("invalid_args","Package entry cannot be manifest.json.");if(!/\.(html|htm)$/i.test(d))throw new a("invalid_args","Package entry must be an HTML file.");return d},""),c=r(()=>{let d=e.assets??[];if(!Array.isArray(d))throw new a("invalid_args","manifest.assets must be an array.");let w=new Set;for(let m of d){let g=W(m);if(g==="manifest.json"||g===s)throw new a("invalid_args",`Asset path "${g}" conflicts with manifest or entry.`);if(w.has(g))throw new a("invalid_args",`Duplicate asset path "${g}".`);w.add(g)}return[...w]},[]),u=r(()=>{let d=e.dataVersion??1;if(!Number.isInteger(d)||d<1)throw new a("invalid_args","manifest.dataVersion must be a positive integer.");return d},1),p=r(()=>Le(e.permissions),[]),f=r(()=>Ie(e.fileHandlers),[]),l=r(()=>Te(e.commands,p),[]);if(t.length)throw new a("invalid_args",t[0],{problems:t});return{format:k,id:e.id,version:e.version,title:n,summary:i,icon:j(e.icon,Ce),entry:s,assets:c,fileHandlers:f,commands:l,permissions:p,dataVersion:u}}var Nt=new TextDecoder("utf-8",{fatal:!0}),Ot=new TextEncoder;function Ne(e){return e.endsWith(".write")||e==="write"||e==="full"?"write":"read"}var Bt=Object.freeze(["documents.read","documents.write"]);var Oe=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/,Be=new Set(["read","write"]),V=Object.freeze({id:"openPreview",title:"Open preview",params:{type:"object",properties:{path:{type:"string",description:"HTML file to preview"}}},effect:"read"}),J=Object.freeze({mime:"text/html",extensions:[".html",".htm"],command:"openPreview"});function Ve(e,t="patch"){let r=A(e);return t==="major"?`${r.major+1}.0.0`:t==="minor"?`${r.major}.${r.minor+1}.0`:`${r.major}.${r.minor}.${r.patch+1}`}function E(e,t=0){let r={};if(!e||typeof e!="object")return{errors:{command:"Command is required."},value:null};let o=typeof e.id=="string"?e.id.trim():"";Oe.test(o)||(r.id="Use a short command id such as openPreview.");let n=typeof e.title=="string"?e.title.trim():"";n||(r.title="Give the command a title.");let i=e.effect==="write"?"write":e.effect==="read"?"read":"";Be.has(i)||(r.effect="Effect must be read or write.");let s=e.params;return s==null&&(s={type:"object",properties:{}}),(!s||typeof s!="object"||Array.isArray(s)||s.type!=="object")&&(r.params="Params must be a JSON Schema object."),Object.keys(r).length?{errors:r,value:null,index:t}:{errors:{},value:{id:o,title:n,params:s,effect:i}}}function R(e){let t=E(e);if(!t.value)throw new Error(Object.values(t.errors)[0]);return t.value}function Re(e={}){let t={},r=typeof e.id=="string"?e.id.trim():"",o=typeof e.version=="string"?e.version.trim():"",n=typeof e.title=="string"?e.title.trim():"",i=typeof e.summary=="string"?e.summary.trim():"",s=typeof e.icon=="string"&&e.icon.trim()?e.icon.trim():"code",c=typeof e.entry=="string"&&e.entry.trim()?e.entry.trim():"index.html",u=[];try{u=(Array.isArray(e.commands)?e.commands:[]).map(f=>{let l=E(f);return l.value?R(l.value):null}).filter(Boolean)}catch(f){t.commands=f.message}if(r&&o&&n)try{B({format:k,id:r,version:o,title:n,summary:i,icon:s,entry:c,assets:Array.isArray(e.assets)?e.assets:[],fileHandlers:e.fileHandlers,commands:u,permissions:e.permissions})}catch(f){let l=f?.message||"Invalid package.";/package id/i.test(l)?t.id=l:/version/i.test(l)?t.version=l:/title/i.test(l)?t.title=l:/summary/i.test(l)?t.summary=l:/entry/i.test(l)?t.entry=l:/fileHandler/i.test(l)||/mime/i.test(l)||/extension/i.test(l)?t.fileHandlers=l:/command/i.test(l)?t.commands=l:t.form=l}if(r||(t.id="Package id is required (for example org.example.site)."),!o)t.version="Version is required (for example 1.0.0).";else try{A(o)}catch{t.version="Version must be semantic (1.0.0)."}return n||(t.title="Name is required."),!c.toLowerCase().endsWith(".html")&&!c.toLowerCase().endsWith(".htm")&&(t.entry="Entry must be an HTML file."),(Array.isArray(e.commands)?e.commands:[V]).forEach((f,l)=>{let d=E(f,l);for(let[w,m]of Object.entries(d.errors))t[`commands.${l}.${w}`]=m}),{ok:Object.keys(t).length===0,fieldErrors:t}}function Ue(e={}){let t=Array.isArray(e.commands)&&e.commands.length?e.commands:[V],r=Array.isArray(e.fileHandlers)&&e.fileHandlers.length?e.fileHandlers:[{...J,command:t[0].id}],o={format:k,id:String(e.id||"").trim(),version:String(e.version||"").trim(),title:String(e.title||"").trim(),summary:String(e.summary||"").trim(),icon:String(e.icon||"code").trim()||"code",entry:String(e.entry||"index.html").trim(),assets:Array.isArray(e.assets)?e.assets:[],fileHandlers:r,commands:t.map(R),permissions:Array.isArray(e.permissions)?e.permissions:t.some(n=>n.effect==="write")?["documents.read","documents.write"]:["documents.read"],dataVersion:1};return B(o)}function ze(e,t){let r=e instanceof Map?[...e.keys()]:Object.keys(e||{}),o=[];for(let n of r){let i=String(n).replace(/^\/+/,"");!i||i==="manifest.json"||i===t||o.push(i)}return o.sort()}function Fe(e,t){let r={},o=e instanceof Map?Object.fromEntries(e):e||{};r["manifest.json"]=JSON.stringify(t,null,2);let n=o[t.entry];if(n==null)throw new Error(`Entry file "${t.entry}" is missing from the project.`);r[t.entry]=typeof n=="string"?n:n.content??n.text;for(let i of t.assets){let s=o[i];if(s==null)throw new Error(`Asset "${i}" is missing from the project.`);r[i]=typeof s=="string"?s:s.content??s.text??s.bytes}return r}var Y=Object.freeze({"index.html":`<!doctype html>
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
  <script src="app.js"><\/script>
</body>
</html>
`,"styles.css":`html, body { margin: 0; font-family: system-ui, sans-serif; background: #0f141a; color: #e8eef5; }
main { max-width: 40rem; margin: 12vh auto; padding: 0 1.5rem; }
h1 { font-size: 1.8rem; }
code { background: #1c2430; padding: 0.1em 0.4em; border-radius: 6px; }
button { margin-top: 1rem; padding: 0.55rem 0.9rem; border: 0; border-radius: 8px; background: #3b82f6; color: #fff; cursor: pointer; }
`,"app.js":`const button = document.getElementById('ping');
button.addEventListener('click', () => {
  console.log('Starter site is running');
  console.warn('This warning is from app.js');
});
console.log('app.js loaded');
`});return ne(De);})();
