import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const destino = await mkdtemp(join(tmpdir(), 'med1-tiss-browser-'));
const resultado = await build({
  configFile: false, envDir: false, plugins: [react()], logLevel: 'error',
  define: { 'import.meta.env.VITE_API_URL': '""', 'process.env.NODE_ENV': '"production"' },
  build: { write: false, cssCodeSplit: false, lib: {
    entry: fileURLToPath(new URL('./tissBrowser.jsx', import.meta.url)), name: 'Med1TissBrowser', formats: ['iife']
  } }
});
const [{ output }] = Array.isArray(resultado) ? resultado : [resultado];
const folha = output.find(item => item.type === 'asset' && item.fileName.endsWith('.css')).source;
const css = (typeof folha === 'string' ? folha : Buffer.from(folha).toString('utf8'))
  .replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')\s*;/g, '');
const js = output.find(item => item.type === 'chunk').code.replace(/<\/script/gi, '<\\/script');
const pagina = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>MED1 TISS sintético</title><style>${css}</style><div id="root"></div><script>${js}</script></html>`;
const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Validação local do TISS</title><style>
body{margin:0;background:#e3eeeb;color:#12312f;font:15px system-ui} header{padding:.7rem;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}
button,select{font:inherit;min-height:36px;padding:4px 8px} #prova{max-width:100%;padding:0 .7rem;white-space:pre-wrap;margin:0}
main{margin:0 auto} iframe{display:block;border:0;transform-origin:top left;background:white} [hidden]{display:none!important}
</style><header><strong>MED1 TISS · ensaio sintético</strong>
<label>Viewport <select id="largura"><option>1440x900</option><option>768x1024</option><option>390x844</option></select></label>
<button id="executar">Executar ensaio</button><button id="medir">Medir layout</button><button id="reiniciar">Restaurar fila</button></header>
<pre id="prova" role="status"></pre><main><iframe title="Interface local do faturista"></iframe></main>
<script>
const frame=document.querySelector('iframe'), main=document.querySelector('main'), largura=document.querySelector('#largura'), prova=document.querySelector('#prova');
frame.srcdoc=${JSON.stringify(pagina).replaceAll('<', '\\u003c')};
function dimensionar(){const [w,h]=largura.value.split('x').map(Number),f=Math.min(1,(innerWidth-8)/w,(innerHeight-80)/h);
  Object.assign(frame.style,{width:w+'px',height:h+'px',transform:'scale('+f+')'});
  Object.assign(main.style,{width:w*f+'px',height:h*f+'px'});
}
largura.addEventListener('change',dimensionar); addEventListener('resize',dimensionar); dimensionar();
for(const tiss of ['executar','medir','reiniciar']) document.getElementById(tiss).onclick=()=>{prova.textContent='Em andamento';frame.contentWindow.postMessage({tiss},'*');};
addEventListener('message',e=>{if(e.source===frame.contentWindow&&e.data?.tiss)prova.textContent=JSON.stringify(e.data,null,2);});
</script></html>`;
const arquivo = join(destino, 'med1-tiss.html');
await writeFile(arquivo, html, 'utf8');
console.log(pathToFileURL(arquivo).href);
