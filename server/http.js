import { ApiError, MAX_BODY_BYTES, validateTranscript, summarize } from './summary.js';

const headers = {'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff'};
const json = (body, status = 200, extraHeaders = {}) => new Response(JSON.stringify(body), { status, headers: {...headers, ...extraHeaders} });
const MAX_IN_FLIGHT = 3;
const WINDOW_MS = 60_000;
const REQUESTS_PER_WINDOW = 8;
let windowStart = Date.now(), count = 0, inFlight = 0;

// Локальный лимит защищает один экземпляр функции; в Netlify дополнительно действует лимит по IP.
export function createHandler({ runModel = summarize, now = Date.now, useLocalLimit = true } = {}) {
  return async function handle(request) {
    if (request.method !== 'POST') return json({error:'Метод не поддерживается.'},405,{Allow:'POST'});
    const origin = request.headers.get('origin');
    if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(request.url).origin)) {
      return json({error:'Запрос с другого сайта отклонён.'},403);
    }
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return json({error:'Ожидается JSON.'},415);
    if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return json({error:'Слишком большой запрос.'},413);
    let acquired = false;
    try {
      const body = await request.text();
      if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) throw new ApiError(413, 'Слишком большой запрос.');
      let parsed;
      try { parsed = JSON.parse(body); } catch { throw new ApiError(400, 'Некорректный запрос.'); }
      // Проверяем текст до вызова модели, чтобы не тратить кредиты зря.
      const transcript = validateTranscript(parsed?.text);
      if (useLocalLimit) {
        const timestamp = now();
        if (timestamp - windowStart >= WINDOW_MS) { windowStart = timestamp; count = 0; }
        if (count >= REQUESTS_PER_WINDOW || inFlight >= MAX_IN_FLIGHT) return json({error:'Слишком много запросов. Подождите минуту.'},429,{'Retry-After':'60'});
        count++; inFlight++; acquired = true;
      }
      const result = await runModel(transcript);
      return json(result);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500;
      const message = error instanceof ApiError ? error.message : 'Не удалось обработать запрос. Попробуйте позже.';
      return json({error:message},status);
    } finally {
      if (acquired) inFlight--;
    }
  };
}
export const handle = createHandler();
