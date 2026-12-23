// Локальный сервер. Netlify не импортирует этот файл или тестовые ответы.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHandler } from './http.js';
import { createSummaryJobs, createMemoryJobStore } from './summary-jobs.js';
import { summarize } from './summary.js';
import { createMockProvider } from './mock-provider.mjs';
import { createFileStore } from './account-store.js';
import { createAccountHandler } from './accounts.js';

const mock = process.argv.includes('--mock');
const port = Number(process.env.PORT || 4173);
const sourceRoot = new URL('../public/', import.meta.url);
const assetTypes = new Map([
  ['/', 'text/html'],
  ['/index.html', 'text/html'],
  ['/rules.html', 'text/html'],
  ['/privacy.html', 'text/html'],
  ['/style.css', 'text/css'],
  ['/app.js', 'application/javascript'],
  ['/summary-client.js', 'application/javascript'],
  ['/meeting-export.js', 'application/javascript'],
  ['/example.js', 'application/javascript'],
  ['/task-filters.js', 'application/javascript'],
  ['/evidence-highlight.js', 'application/javascript'],
  ['/account-ui.js', 'application/javascript'],
  ['/guest-history.js', 'application/javascript'],
  ['/paste-limit.js', 'application/javascript'],
  ['/favicon.svg', 'image/svg+xml'],
  ['/robots.txt', 'text/plain']
]);

const mockProvider = createMockProvider();
const runModel = mock
  ? text => summarize(text, {
      env: { OPENAI_API_KEY: 'local-fixture-only' },
      fetcher: mockProvider
    })
  : summarize;

const dataDirectory = process.env.MEETBRIEF_DATA_DIR
  || fileURLToPath(new URL('../.meetbrief-data', import.meta.url));
const accountHandle = createAccountHandler(createFileStore(dataDirectory), {
  devOtp: mock
});
const handle = createHandler({ runModel, useLocalLimit: !mock });
const jobs=createSummaryJobs({store:createMemoryJobStore(),runModel});

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://' + req.headers.host);
    const isAccount = url.pathname === '/api/account';
    if (['/api/summary','/api/summary-background','/api/summary-status'].includes(url.pathname) || isAccount) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > (isAccount ? 300_000 : 160_000)) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Слишком большой запрос.' }));
          return;
        }
        chunks.push(chunk);
      }

      // Используем тот же HTTP-обработчик, что и при публикации.
      const request=new Request(url,{method:req.method,headers:req.headers,body:req.method==='POST'?Buffer.concat(chunks):undefined});
      let response;
      if(url.pathname==='/api/summary-background'){
        void jobs.run(request);
        response=new Response(null,{status:202});
      }else if(url.pathname==='/api/summary-status')response=await jobs.status(request);
      else response=await (isAccount?accountHandle:handle)(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
      return;
    }

    // Разрешаем только публичные файлы: данные и секреты недоступны браузеру.
    const type = assetTypes.get(url.pathname);
    if (!type) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    let content = await readFile(fileURLToPath(new URL(name, sourceRoot)));
    if (mock && name === 'index.html') {
      // Подсказки о тестовом режиме добавляются только при npm run demo.
      content = content.toString('utf8')
        .replace('<div class="header-actions">', '<div class="header-actions">'+
          '<span class="mock-notice" id="mock-notice" title="Локальная имитация, обращение к AI отсутствует" aria-label="Демо: локальная имитация, AI не вызывается"><span class="demo-dot"></span> Демо</span>')
        .replace('<div class="mail-help">','<div id="demo-confirm-info" class="mail-demo-info">Демо · настоящее письмо не отправлено</div><button type="button" class="dialog-primary" id="demo-confirm-link" hidden>Имитировать переход по ссылке</button><div class="mail-help">')
        .replace('<button type="button" class="dialog-link" id="otp-resend">',
          '<div id="otp-demo" class="otp-demo" hidden><span>Локальная демонстрация · письмо не отправлено</span><strong id="otp-dev-code"></strong></div>' + '<button type="button" class="dialog-link" id="otp-resend">');
    }
    res.writeHead(200, {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(content);
  } catch {
    res.writeHead(500);
    res.end('Server error');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('MeetBrief: http://127.0.0.1:' + server.address().port + '/' + (mock ? '?mode=mock' : ''));
  if (mock) console.log('LOCAL MOCK: No external API calls. Responses are synthetic test fixtures.');
});
