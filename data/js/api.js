/**
 * api.js – sprostredkuje komunikáciu medzi stránkou a zariadením.
 *
 * Stránka nevolá zariadenie priamo, ale cez klienta a "transport".
 * Transport môže byť dvojaký:
 *   - simulovaný (zavolá GreenhouseDevice.handleRequest priamo v prehliadači),
 *   - HTTP (fetch na webový server na ESP8266, rovnaké cesty /api/...).
 * Vďaka tomu sa pri prechode na skutočnú dosku stránka nemusí meniť.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GreenhouseApi = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Simulovaný transport: odpovie zo simulácie a s malým oneskorením,
  // aby to pôsobilo ako skutočná sieť
  function createSimulatedTransport(device, latencyMs) {
    const delay = latencyMs === undefined ? 80 : latencyMs;
    return function request(method, path, body) {
      return new Promise(function (resolve) {
        setTimeout(function () {
          resolve(device.handleRequest(method, path, body));
        }, delay);
      });
    };
  }

  // Transport pre skutočnú dosku (webový server na ESP8266)
  function createHttpTransport(baseUrl) {
    return function request(method, path, body) {
      const options = { method: method, headers: { 'Content-Type': 'application/json' } };
      if (method !== 'GET') options.body = body;
      return fetch((baseUrl || '') + path, options).then(function (response) {
        return response.text().then(function (text) {
          return { status: response.status, body: text };
        });
      });
    };
  }

  // Vytvorí klienta. Jeho metódy nikdy nehodia chybu, vždy vrátia objekt
  // { ok, status, state } alebo { ok, status, error }.
  function createClient(transport) {
    function call(method, path, payload) {
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      return Promise.resolve()
        .then(function () { return transport(method, path, body); })
        .then(
          function (res) { return parseResponse(res); },
          function () {
            return {
              ok: false,
              status: 0,
              error: { code: 'network_error', message: 'Nepodarilo sa spojiť so zariadením.' },
            };
          }
        );
    }

    return {
      getState: function () { return call('GET', '/api/state'); },
      sendCommand: function (command) { return call('POST', '/api/control', command); },
    };
  }

  // Prečíta JSON odpoveď zo zariadenia
  function parseResponse(res) {
    let data;
    try {
      data = JSON.parse(res.body);
    } catch (e) {
      return {
        ok: false,
        status: res.status,
        error: { code: 'invalid_response', message: 'Zariadenie vrátilo neplatnú odpoveď.' },
      };
    }
    if (res.status >= 200 && res.status < 300 && data && data.ok) {
      return { ok: true, status: res.status, state: data.state };
    }
    const error = (data && data.error) || { code: 'unknown_error', message: 'Neznáma chyba.' };
    return { ok: false, status: res.status, error: error };
  }

  return {
    createClient: createClient,
    createSimulatedTransport: createSimulatedTransport,
    createHttpTransport: createHttpTransport,
  };
});
