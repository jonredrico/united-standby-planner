'use strict';

/*
 * Server-side integration contract only.
 *
 * Replace this example with an adapter that uses an approved United employee-travel
 * integration or another source United authorizes for this purpose. No Flying Together
 * URL, undocumented endpoint, login flow, or credential format is assumed here.
 *
 * Export:
 *   getStatus(): Promise<{ connected: boolean, sourceName?: string, message?: string }>
 *   searchStandby(request): Promise<{ source: {...}, routes: [...] }>
 *
 * Keep credentials/session tokens on the server (environment variables or a secret
 * manager). Never send them to the browser or paste them into ChatGPT.
 * Return only the current user's party rank and aggregate standby counts; do not return
 * other employees' names, employee IDs, or unnecessary personal data.
 */

async function getStatus() {
  return {
    connected: false,
    sourceName: 'United employee-travel source',
    message: 'Adapter example only. Configure an approved, authenticated United data integration.'
  };
}

async function searchStandby(_request) {
  throw new Error('No approved United data provider is configured.');
}

module.exports = { getStatus, searchStandby };
