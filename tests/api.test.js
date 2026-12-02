/**
 * Testy komunikácie (api.js): ako klient reaguje na odpovede aj na výpadok zariadenia.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDevice } = require('../data/js/device.js');
const { createClient, createSimulatedTransport } = require('../data/js/api.js');

function makeClient() {
  const device = createDevice({ random: function () { return 0.5; } });
  return { device: device, client: createClient(createSimulatedTransport(device, 0)) };
}

test('klient získa stav zariadenia', async function () {
  const { client } = makeClient();
  const res = await client.getState();
  assert.equal(res.ok, true);
  assert.equal(res.state.device.online, true);
});

test('klient odošle príkaz a vráti nový stav', async function () {
  const { client } = makeClient();
  const res = await client.sendCommand({ growLight: true });
  assert.equal(res.ok, true);
  assert.equal(res.state.actuators.growLight, true);
});

test('klient vráti chybu validácie bez vyhodenia výnimky', async function () {
  const { client } = makeClient();
  const res = await client.sendCommand({ setpoint: 100 });
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.equal(res.error.code, 'out_of_range');
});

test('klient ohlási nedostupné zariadenie', async function () {
  const { client, device } = makeClient();
  device.setOnline(false);
  const res = await client.getState();
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'device_offline');
});

test('sieťová chyba alebo neplatná odpoveď nezhodí klienta', async function () {
  const broken = createClient(function () { return Promise.reject(new Error('timeout')); });
  assert.equal((await broken.getState()).error.code, 'network_error');

  const garbage = createClient(function () { return Promise.resolve({ status: 200, body: '<html>' }); });
  assert.equal((await garbage.getState()).error.code, 'invalid_response');
});
