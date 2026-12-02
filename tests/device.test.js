/**
 * Testy logiky simulovaného zariadenia.
 * Doska netreba, spustí sa to cez `make test` (node --test).
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDevice, validateCommand, parseSetpointInput, LIMITS } = require('../data/js/device.js');

// Zariadenie bez náhodného šumu, aby test dopadol vždy rovnako
function quietDevice(options) {
  return createDevice(Object.assign({ random: function () { return 0.5; } }, options));
}

// Pošle príkaz a vráti odpoveď prečítanú z JSON
function post(device, command) {
  const res = device.handleRequest('POST', '/api/control', JSON.stringify(command));
  return { status: res.status, json: JSON.parse(res.body) };
}

function get(device) {
  const res = device.handleRequest('GET', '/api/state');
  return { status: res.status, json: JSON.parse(res.body) };
}

test('stav zariadenia je platný JSON s očakávanou štruktúrou', function () {
  const res = get(quietDevice());
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  const state = res.json.state;
  assert.equal(typeof state.sensors.temperature, 'number');
  assert.equal(typeof state.sensors.humidity, 'number');
  assert.equal(typeof state.sensors.soilMoisture, 'number');
  assert.equal(typeof state.sensors.light, 'number');
  assert.deepEqual(Object.keys(state.actuators).sort(), ['fan', 'growLight', 'pump']);
});

test('simulácia mení hodnoty senzorov a svetlo závisí od času dňa', function () {
  const day = quietDevice({ startHour: 11 });
  const night = quietDevice({ startHour: 23 });
  const before = day.getState().sensors.soilMoisture;
  day.tick();
  night.tick();
  assert.notEqual(day.getState().sensors.soilMoisture, before, 'vlhkosť pôdy sa má zmeniť');
  assert.ok(day.getState().sensors.light > 10000, 'cez deň je svetlo vysoké');
  assert.ok(night.getState().sensors.light < 100, 'v noci je svetlo nízke');
});

test('zapnutie čerpadla zmení stav zariadenia a zvýši vlhkosť pôdy', function () {
  const device = quietDevice();
  const dry = device.getState().sensors.soilMoisture;
  const res = post(device, { pump: true });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.actuators.pump, true);
  device.tick();
  device.tick();
  assert.ok(device.getState().sensors.soilMoisture > dry);
});

test('rastové svetlo zvyšuje osvetlenie', function () {
  const device = quietDevice({ startHour: 23 });
  device.tick();
  const off = device.getState().sensors.light;
  post(device, { growLight: true });
  device.tick();
  assert.ok(device.getState().sensors.light > off + 3000);
});

test('nastavenie platnej cieľovej teploty prebehne úspešne', function () {
  const device = quietDevice();
  const res = post(device, { setpoint: 27.5 });
  assert.equal(res.status, 200);
  assert.equal(res.json.state.settings.setpoint, 27.5);
});

test('neplatná cieľová teplota mimo rozsahu je zamietnutá a stav sa nezmení', function () {
  const device = quietDevice();
  const before = device.getState().settings.setpoint;
  [LIMITS.setpoint.min - 1, LIMITS.setpoint.max + 0.1, -273, 1e9].forEach(function (value) {
    const res = post(device, { setpoint: value });
    assert.equal(res.status, 400);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.error.code, 'out_of_range');
  });
  assert.equal(device.getState().settings.setpoint, before);
});

test('neplatné typy a neznáme polia sú zamietnuté', function () {
  const device = quietDevice();
  assert.equal(post(device, { setpoint: 'abc' }).json.error.code, 'invalid_type');
  assert.equal(post(device, { pump: 'yes' }).json.error.code, 'invalid_type');
  assert.equal(post(device, { door: true }).json.error.code, 'unknown_field');
  assert.equal(post(device, {}).json.error.code, 'empty_command');
  assert.equal(post(device, [1, 2]).json.error.code, 'invalid_body');
  assert.equal(validateCommand({ setpoint: NaN }).code, 'invalid_value');
  assert.equal(validateCommand({ setpoint: Infinity }).code, 'invalid_value');
});

test('poškodený JSON v tele požiadavky vráti chybu 400', function () {
  const device = quietDevice();
  const res = device.handleRequest('POST', '/api/control', '{pump: true');
  assert.equal(res.status, 400);
  assert.equal(JSON.parse(res.body).error.code, 'invalid_json');
});

test('príkaz je atomický – pri jednej chybe sa neaplikuje nič', function () {
  const device = quietDevice();
  const res = post(device, { pump: true, setpoint: 99 });
  assert.equal(res.status, 400);
  assert.equal(device.getState().actuators.pump, false);
});

test('ručné ovládanie ventilátora je v automatickom režime zamietnuté', function () {
  const device = quietDevice();
  assert.equal(device.getState().settings.autoMode, true);
  const denied = post(device, { fan: true });
  assert.equal(denied.status, 409);
  assert.equal(denied.json.error.code, 'auto_mode_active');

  const allowed = post(device, { autoMode: false, fan: true });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.json.state.actuators.fan, true);
});

test('termostat v automatickom režime zapne ventilátor pri prehriatí', function () {
  const device = quietDevice({ startHour: 11 });
  post(device, { setpoint: 18 });
  let fanOn = false;
  for (let i = 0; i < 100 && !fanOn; i++) {
    fanOn = device.tick().actuators.fan;
  }
  assert.ok(fanOn, 'ventilátor sa mal zapnúť');
});

test('nedostupné zariadenie odpovedá chybou 503 a nemení hodnoty', function () {
  const device = quietDevice();
  device.setOnline(false);
  const frozen = JSON.stringify(device.getState().sensors);
  device.tick();
  assert.equal(JSON.stringify(device.getState().sensors), frozen);

  assert.equal(get(device).status, 503);
  const res = post(device, { pump: true });
  assert.equal(res.status, 503);
  assert.equal(res.json.error.code, 'device_offline');

  device.setOnline(true);
  assert.equal(get(device).status, 200);
});

test('čerpadlo sa pri presýtení pôdy automaticky vypne', function () {
  const device = quietDevice();
  post(device, { pump: true });
  let cutoff = false;
  for (let i = 0; i < 100; i++) {
    const state = device.tick();
    if (state.events.includes('pump_cutoff')) cutoff = true;
    assert.ok(state.sensors.soilMoisture <= 100);
  }
  assert.ok(cutoff, 'ochrana mala čerpadlo vypnúť');
  assert.equal(device.getState().actuators.pump, false);
});

test('hodnoty senzorov ostávajú počas dlhej simulácie vo fyzikálnom rozsahu', function () {
  const device = createDevice(); // tu necháme skutočný náhodný šum
  post(device, { pump: true });
  for (let i = 0; i < 2000; i++) {
    const s = device.tick().sensors;
    assert.ok(s.humidity >= 0 && s.humidity <= 100);
    assert.ok(s.soilMoisture >= 0 && s.soilMoisture <= 100);
    assert.ok(s.light >= 0);
    assert.ok(Number.isFinite(s.temperature));
  }
});

test('neznáma cesta a nepovolená metóda vrátia 404 a 405', function () {
  const device = quietDevice();
  assert.equal(device.handleRequest('GET', '/api/nothing').status, 404);
  assert.equal(device.handleRequest('GET', '/api/control').status, 405);
  assert.equal(device.handleRequest('POST', '/api/state', '{}').status, 405);
});

test('číselné pole akceptuje platné hodnoty vrátane čiarky', function () {
  assert.deepEqual(parseSetpointInput('24'), { ok: true, value: 24 });
  assert.deepEqual(parseSetpointInput(' 27,5 '), { ok: true, value: 27.5 });
  assert.equal(parseSetpointInput('15').ok, true);
  assert.equal(parseSetpointInput('35').ok, true);
});

test('číselné pole zamietne prázdny, nečíselný a nepovolený vstup', function () {
  ['', '   ', 'abc', '12abc', '1e3', '--5', '24.', '14.9', '35.1', '-40', '9999', null, undefined].forEach(
    function (input) {
      const res = parseSetpointInput(input);
      assert.equal(res.ok, false, 'vstup „' + input + '“ mal byť zamietnutý');
      assert.equal(typeof res.message, 'string');
    }
  );
});
