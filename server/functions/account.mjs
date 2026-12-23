import { createAccountHandler } from '../accounts.js';
import { createBlobAccountStore } from '../blob-account-store.js';
import { createIdentityAdapter } from '../identity.js';
import * as identity from '@netlify/identity';

let handler;
function unavailable() {
  return new Response(JSON.stringify({
    error: 'История пока не настроена на этом сервере. Анализ доступен без аккаунта.'
  }), {
    status: 503,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

export default async (request,context) => {
  // История включается отдельно. Анализ без аккаунта работает независимо.
  if (process.env.MEETBRIEF_ACCOUNTS_ENABLED !== 'true') return unavailable();
  try {
    if (!handler) {
      const { getStore } = await import('@netlify/blobs');
      const store = getStore('meetbrief-accounts', { consistency: 'strong' });
      handler = createAccountHandler(createBlobAccountStore(store), {
        identity: createIdentityAdapter(identity,{siteUrl:process.env.URL}),
        registrationOpen: process.env.MEETBRIEF_REGISTRATION_OPEN === 'true'
      });
    }
    return await handler(request,context);
  } catch {
    return unavailable();
  }
};

export const config = {
  path: '/api/account',
  rateLimit: { windowLimit: 40, windowSize: 60, aggregateBy: ['ip', 'domain'] }
};
