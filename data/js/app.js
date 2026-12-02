/**
 * app.js – logika používateľského rozhrania (inteligentný skleník).
 *
 * Zodpovednosti:
 *   1. pravidelne získavať stav zariadenia (GET /api/state) a vykresľovať ho,
 *   2. odosielať príkazy z ovládacích prvkov (POST /api/control),
 *   3. zobrazovať graf, denník udalostí a surový JSON.
 *
 * Predvolene sa používa simulované zariadenie. Skutočný ESP8266 sa zapne
 * parametrom v adrese stránky: ?api=real
 */
(function () {
  'use strict';

  /* ---------- Konfigurácia ---------- */

  const POLL_INTERVAL_MS = 1000;   // ako často sa obnovuje stav
  const HISTORY_LENGTH = 60;       // počet bodov v grafe
  const LOG_LENGTH = 30;           // počet záznamov v denníku

  /** Rozsahy zobrazenia a slovné hodnotenie jednotlivých veličín. */
  const SENSOR_META = {
    temperature: {
      min: 0, max: 40, decimals: 1,
      rate: function (v) {
        if (v < 15) return { level: 'low', text: 'Chladno' };
        if (v <= 28) return { level: 'ok', text: 'Optimálna teplota' };
        if (v <= 32) return { level: 'high', text: 'Teplo' };
        return { level: 'alert', text: 'Prehriatie' };
      },
    },
    humidity: {
      min: 0, max: 100, decimals: 1,
      rate: function (v) {
        if (v < 40) return { level: 'low', text: 'Suchý vzduch' };
        if (v <= 80) return { level: 'ok', text: 'Optimálna vlhkosť' };
        return { level: 'high', text: 'Vysoká vlhkosť' };
      },
    },
    soilMoisture: {
      min: 0, max: 100, decimals: 1,
      rate: function (v) {
        if (v < 25) return { level: 'alert', text: 'Treba zavlažiť' };
        if (v < 40) return { level: 'low', text: 'Nízka vlhkosť' };
        if (v <= 80) return { level: 'ok', text: 'Optimálna vlhkosť' };
        return { level: 'high', text: 'Veľmi vlhká pôda' };
      },
    },
    light: {
      min: 0, max: 24000, decimals: 0,
      rate: function (v) {
        if (v < 500) return { level: 'low', text: 'Noc / tma' };
        if (v < 8000) return { level: 'low', text: 'Slabé svetlo' };
        return { level: 'ok', text: 'Dostatok svetla' };
      },
    },
  };

  /** Texty pre denník podľa ovládaného zariadenia: [po zapnutí, po vypnutí]. */
  const ACTUATOR_TEXT = {
    fan: ['Ventilátor zapnutý', 'Ventilátor vypnutý'],
    pump: ['Čerpadlo zapnuté', 'Čerpadlo vypnuté'],
    growLight: ['Rastové svetlo zapnuté', 'Rastové svetlo vypnuté'],
  };

  /* ---------- Stav aplikácie ---------- */

  const app = {
    device: null,       // simulované zariadenie (len v simulačnom režime)
    client: null,       // komunikačný klient (api.js)
    simulated: true,
    lastState: null,    // posledný známy stav zariadenia
    online: true,
  };

  /* ---------- Pomocné funkcie pre DOM ---------- */

  function $(selector) {
    return document.querySelector(selector);
  }

  function formatNumber(value, decimals) {
    return Number(value).toLocaleString('sk-SK', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  /* ---------- Vykresľovanie ---------- */

  /** Aktualizuje kartu jednej meranej veličiny. */
  function renderSensor(name, value) {
    const meta = SENSOR_META[name];
    const card = $('[data-sensor="' + name + '"]');
    if (!meta || !card) return;
    const rating = meta.rate(value);
    const ratio = (value - meta.min) / (meta.max - meta.min);

    card.querySelector('[data-role="value"]').textContent = formatNumber(value, meta.decimals);
    card.querySelector('[data-role="fill"]').style.width = Math.round(Math.min(1, Math.max(0, ratio)) * 100) + '%';
    card.querySelector('[data-role="status"]').textContent = rating.text;
    card.dataset.level = rating.level;
  }

  /** Zobrazí stav pripojenia v hornej lište. */
  function renderConnection(online) {
    const pill = $('#connection');
    pill.textContent = online ? 'Online' : 'Offline';
    pill.className = 'pill ' + (online ? 'pill--online' : 'pill--offline');
    document.body.classList.toggle('is-offline', !online);
  }

  /** Nastaví odznak „ZAP“ / „VYP“. */
  function renderBadge(key, on) {
    const badge = $('[data-badge="' + key + '"]');
    badge.textContent = on ? 'ZAP' : 'VYP';
    badge.classList.toggle('badge--on', on);
  }

  /** Povolí alebo zakáže ovládacie prvky podľa stavu zariadenia. */
  function updateControlsEnabled() {
    const auto = Boolean(app.lastState && app.lastState.settings.autoMode);
    document.querySelectorAll('[data-actuator], #sw-auto, #setpoint-range, #setpoint-number').forEach(function (el) {
      el.disabled = !app.online;
    });
    // Ventilátor ovláda termostat, kým je zapnutý automatický režim
    $('#sw-fan').disabled = !app.online || auto;
    $('#hint-fan').hidden = !auto;
  }

  /** Zobrazí alebo skryje chybu pri zadávaní cieľovej teploty. */
  function showSetpointError(message) {
    const box = $('#setpoint-error');
    box.hidden = !message;
    box.textContent = message || '';
    $('#setpoint-number').parentElement.dataset.invalid = message ? 'true' : 'false';
  }

  /** Premietne nastavenia do posuvníka a číselného poľa (ak ich používateľ práve needituje). */
  function renderSettings(settings, force) {
    renderBadge('autoMode', settings.autoMode);
    $('#sw-auto').checked = settings.autoMode;
    const range = $('#setpoint-range');
    const number = $('#setpoint-number');
    const editing = document.activeElement === range || document.activeElement === number;
    if (force || !editing) {
      range.value = settings.setpoint;
      number.value = formatNumber(settings.setpoint, Number.isInteger(settings.setpoint) ? 0 : 1);
      showSetpointError('');
    }
  }

  /** Vykreslí celý stav zariadenia. */
  function render(state, forceSettings) {
    app.lastState = state;
    $('#device-id').textContent = state.device.id;
    $('#sim-time').textContent = state.device.simTime;
    Object.keys(state.sensors).forEach(function (name) {
      renderSensor(name, state.sensors[name]);
    });
    document.querySelectorAll('[data-actuator]').forEach(function (input) {
      const on = state.actuators[input.dataset.actuator];
      input.checked = on;
      renderBadge(input.dataset.actuator, on);
    });
    renderSettings(state.settings, forceSettings);
    updateControlsEnabled();
    $('#json-view').textContent = JSON.stringify(state, null, 2);
  }

  /* ---------- Denník udalostí ---------- */

  /** Pridá záznam na začiatok denníka. type: info | ok | warn | error */
  function addLog(text, type) {
    const list = $('#log');
    const item = document.createElement('li');
    item.dataset.type = type || 'info';
    const time = document.createElement('time');
    time.textContent = new Date().toLocaleTimeString('sk-SK');
    const message = document.createElement('span');
    message.textContent = text;
    item.append(time, message);
    list.prepend(item);
    while (list.children.length > LOG_LENGTH) list.lastElementChild.remove();
  }

  /* ---------- Získavanie stavu ---------- */

  /** Jeden cyklus: posun simulácie a načítanie stavu. */
  function poll() {
    if (app.simulated) app.device.tick();
    return app.client.getState().then(function (res) {
      app.online = res.ok;
      renderConnection(res.ok);
      if (res.ok) {
        render(res.state);
      } else {
        updateControlsEnabled();
      }
    });
  }

  /* ---------- Odosielanie príkazov ---------- */

  /**
   * Odošle príkaz zariadeniu. Pri úspechu vykreslí nový stav, pri chybe
   * zapíše správu do denníka a vráti ovládacie prvky do skutočného stavu.
   */
  function sendCommand(command, successText) {
    return app.client.sendCommand(command).then(function (res) {
      if (res.ok) {
        render(res.state, true);
        if (successText) addLog(successText, 'ok');
      } else {
        addLog(res.error.message, 'error');
        if (res.error.code === 'device_offline' || res.error.code === 'network_error') {
          app.online = false;
          renderConnection(false);
        }
        if (app.lastState) render(app.lastState, true);
        updateControlsEnabled();
      }
      return res;
    });
  }

  /** Spracuje hodnotu cieľovej teploty z posuvníka alebo číselného poľa. */
  function submitSetpoint(text) {
    const parsed = GreenhouseDevice.parseSetpointInput(text);
    if (!parsed.ok) {
      showSetpointError(parsed.message);   // neplatný vstup sa vôbec neodošle
      return;
    }
    showSetpointError('');
    $('#setpoint-range').value = parsed.value;
    sendCommand({ setpoint: parsed.value }, 'Cieľová teplota nastavená na ' + formatNumber(parsed.value, 1) + ' °C');
  }

  /** Pripojí obsluhu udalostí na ovládacie prvky. */
  function bindControls() {
    document.querySelectorAll('[data-actuator]').forEach(function (input) {
      input.addEventListener('change', function () {
        const key = input.dataset.actuator;
        const texts = ACTUATOR_TEXT[key];
        const command = {};
        command[key] = input.checked;
        sendCommand(command, input.checked ? texts[0] : texts[1]);
      });
    });

    $('#sw-auto').addEventListener('change', function (event) {
      const on = event.target.checked;
      sendCommand({ autoMode: on }, on ? 'Automatický režim zapnutý' : 'Automatický režim vypnutý – ventilátor ovládate ručne');
    });

    const range = $('#setpoint-range');
    const number = $('#setpoint-number');
    range.addEventListener('input', function () {
      number.value = formatNumber(range.value, Number.isInteger(Number(range.value)) ? 0 : 1);
      showSetpointError('');
    });
    range.addEventListener('change', function () { submitSetpoint(range.value); });
    number.addEventListener('change', function () { submitSetpoint(number.value); });
  }

  /* ---------- Štart ---------- */

  function init() {
    const useRealDevice = new URLSearchParams(window.location.search).get('api') === 'real';
    app.simulated = !useRealDevice;

    let transport;
    if (app.simulated) {
      app.device = GreenhouseDevice.createDevice();
      transport = GreenhouseApi.createSimulatedTransport(app.device);
    } else {
      transport = GreenhouseApi.createHttpTransport('');
    }
    app.client = GreenhouseApi.createClient(transport);

    bindControls();
    addLog('Rozhranie spustené (' + (app.simulated ? 'simulované zariadenie' : 'skutočné zariadenie') + ')', 'info');
    poll();
    window.setInterval(poll, POLL_INTERVAL_MS);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
