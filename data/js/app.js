/**
 * app.js – hlavná logika stránky (inteligentný skleník).
 *
 * Robí tri veci:
 *   1. každú sekundu si vypýta stav zariadenia (GET /api/state) a vykreslí ho,
 *   2. posiela príkazy z prepínačov a posuvníka (POST /api/control),
 *   3. kreslí graf, denník udalostí a JSON.
 *
 * Normálne beží simulácia. Skutočná doska sa zapne pridaním ?api=real
 * do adresy stránky.
 */
(function () {
  'use strict';

  /* ---------- Nastavenia ---------- */

  const POLL_INTERVAL_MS = 1000;   // ako často sa stav obnovuje
  const HISTORY_LENGTH = 60;       // koľko bodov je v grafe
  const LOG_LENGTH = 30;           // koľko záznamov ostane v denníku

  // Pre každú veličinu: rozsah pre ukazovateľ a slovné hodnotenie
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

  // Texty do denníka: [keď sa zapne, keď sa vypne]
  const ACTUATOR_TEXT = {
    fan: ['Ventilátor zapnutý', 'Ventilátor vypnutý'],
    pump: ['Čerpadlo zapnuté', 'Čerpadlo vypnuté'],
    growLight: ['Rastové svetlo zapnuté', 'Rastové svetlo vypnuté'],
  };

  /* ---------- Stav aplikácie ---------- */

  // Texty udalostí, ktoré hlási zariadenie: [text, typ záznamu]
  const EVENT_TEXT = {
    fan_auto_on: ['Termostat zapol ventilátor', 'info'],
    fan_auto_off: ['Termostat vypol ventilátor', 'info'],
    pump_cutoff: ['Čerpadlo sa vypnulo – pôda je dostatočne vlhká', 'warn'],
    high_temperature: ['Pozor: teplota v skleníku je príliš vysoká', 'warn'],
    low_soil_moisture: ['Pozor: pôda je príliš suchá, zapnite zavlažovanie', 'warn'],
  };

  const app = {
    device: null,       // simulované zariadenie (len v simulácii)
    client: null,       // klient z api.js
    simulated: true,
    lastState: null,    // posledný stav, ktorý sme dostali
    online: true,
    history: [],        // posledné merania pre graf
    prevEvents: [],     // udalosti z minulého kroku, aby sa v denníku neopakovali
  };

  /* ---------- Pomocné funkcie ---------- */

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

  // Obnoví kartu jednej veličiny (číslo, ukazovateľ, hodnotenie)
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

  // Ukáže Online / Offline v hornej lište
  function renderConnection(online) {
    const pill = $('#connection');
    pill.textContent = online ? 'Online' : 'Offline';
    pill.className = 'pill ' + (online ? 'pill--online' : 'pill--offline');
    document.body.classList.toggle('is-offline', !online);
  }

  // Prepne odznak medzi ZAP a VYP
  function renderBadge(key, on) {
    const badge = $('[data-badge="' + key + '"]');
    badge.textContent = on ? 'ZAP' : 'VYP';
    badge.classList.toggle('badge--on', on);
  }

  // Zapne alebo vypne ovládacie prvky podľa toho, či je zariadenie online
  function updateControlsEnabled() {
    const auto = Boolean(app.lastState && app.lastState.settings.autoMode);
    document.querySelectorAll('[data-actuator], #sw-auto, #setpoint-range, #setpoint-number').forEach(function (el) {
      el.disabled = !app.online;
    });
    // Kým beží automatický režim, ventilátor riadi termostat, tak ho nejde zapnúť ručne
    $('#sw-fan').disabled = !app.online || auto;
    $('#hint-fan').hidden = !auto;
  }

  // Ukáže alebo schová chybovú správu pri cieľovej teplote
  function showSetpointError(message) {
    const box = $('#setpoint-error');
    box.hidden = !message;
    box.textContent = message || '';
    $('#setpoint-number').parentElement.dataset.invalid = message ? 'true' : 'false';
  }

  // Prepíše posuvník a číselné pole podľa stavu (ale nie keď do nich človek práve píše)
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

  // Vykreslí celý stav zariadenia na stránku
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

  // Pridá záznam hore do denníka. Typ je info, ok, warn alebo error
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

  /* ---------- Graf ---------- */

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CHART = { width: 600, height: 220, pad: 14 };

  // Nakreslí vodorovné čiary v grafe (stačí raz na začiatku)
  function drawChartGrid() {
    const grid = $('#chart-grid');
    for (let i = 0; i <= 4; i++) {
      const y = CHART.pad + ((CHART.height - 2 * CHART.pad) * i) / 4;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', 0);
      line.setAttribute('x2', CHART.width);
      line.setAttribute('y1', y);
      line.setAttribute('y2', y);
      grid.appendChild(line);
    }
  }

  // Prepočíta namerané hodnoty na body, ktoré chce SVG čiara
  function toPoints(values, min, max) {
    const step = CHART.width / (HISTORY_LENGTH - 1);
    return values
      .map(function (v, i) {
        const ratio = (v - min) / (max - min);
        const y = CHART.height - CHART.pad - Math.min(1, Math.max(0, ratio)) * (CHART.height - 2 * CHART.pad);
        return (i * step).toFixed(1) + ',' + y.toFixed(1);
      })
      .join(' ');
  }

  // Pridá nové meranie do histórie a prekreslí graf
  function updateChart(sensors) {
    app.history.push({ t: sensors.temperature, h: sensors.humidity });
    if (app.history.length > HISTORY_LENGTH) app.history.shift();
    $('#line-temp').setAttribute('points', toPoints(app.history.map(function (p) { return p.t; }), 0, 40));
    $('#line-hum').setAttribute('points', toPoints(app.history.map(function (p) { return p.h; }), 0, 100));
  }

  // Zapíše do denníka nové udalosti zo zariadenia
  function logDeviceEvents(events) {
    events.forEach(function (code) {
      if (app.prevEvents.indexOf(code) !== -1 || !EVENT_TEXT[code]) return;
      addLog(EVENT_TEXT[code][0], EVENT_TEXT[code][1]);
    });
    app.prevEvents = events;
  }

  /* ---------- Stav pripojenia ---------- */

  // Zmení stav pripojenia a ak sa zmenil, napíše to do denníka
  function setConnection(online) {
    if (online !== app.online) {
      addLog(online ? 'Spojenie so zariadením obnovené' : 'Zariadenie nie je dostupné', online ? 'ok' : 'error');
    }
    app.online = online;
    renderConnection(online);
  }

  /* ---------- Načítavanie stavu ---------- */

  // Jeden cyklus: posunie simuláciu a vypýta si nový stav
  function poll() {
    if (app.simulated) app.device.tick();
    return app.client.getState().then(function (res) {
      setConnection(res.ok);
      if (res.ok) {
        render(res.state);
        updateChart(res.state.sensors);
        logDeviceEvents(res.state.events);
      } else {
        updateControlsEnabled();
      }
    });
  }

  /* ---------- Odosielanie príkazov ---------- */

  // Pošle príkaz zariadeniu. Ak prejde, vykreslí nový stav. Ak nie, napíše
  // chybu do denníka a vráti prvky do skutočného stavu.
  function sendCommand(command, successText) {
    return app.client.sendCommand(command).then(function (res) {
      if (res.ok) {
        // Posuvník s poľom prepisujeme len po zmene teploty, aby sme nerušili písanie
        render(res.state, command.setpoint !== undefined);
        if (successText) addLog(successText, 'ok');
      } else {
        addLog(res.error.message, 'error');
        if (res.error.code === 'device_offline' || res.error.code === 'network_error') {
          setConnection(false);
        }
        if (app.lastState) render(app.lastState, true);
        updateControlsEnabled();
      }
      return res;
    });
  }

  // Spracuje cieľovú teplotu z posuvníka alebo z číselného poľa
  function submitSetpoint(text) {
    const parsed = GreenhouseDevice.parseSetpointInput(text);
    if (!parsed.ok) {
      showSetpointError(parsed.message);   // zlá hodnota sa vôbec neodošle
      return;
    }
    showSetpointError('');
    $('#setpoint-range').value = parsed.value;
    sendCommand({ setpoint: parsed.value }, 'Cieľová teplota nastavená na ' + formatNumber(parsed.value, 1) + ' °C');
  }

  // Napojí kliknutia a zmeny na ovládacie prvky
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

    // Tlačidlo na simuláciu výpadku (funguje len v simulácii)
    const offlineBtn = $('#offline-btn');
    if (app.simulated) {
      offlineBtn.addEventListener('click', function () {
        const goOffline = offlineBtn.getAttribute('aria-pressed') !== 'true';
        app.device.setOnline(!goOffline);
        offlineBtn.setAttribute('aria-pressed', String(goOffline));
        offlineBtn.textContent = goOffline ? 'Obnoviť spojenie' : 'Simulovať výpadok';
        poll();
      });
    } else {
      offlineBtn.hidden = true;
    }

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

    drawChartGrid();
    bindControls();
    addLog('Rozhranie spustené (' + (app.simulated ? 'simulované zariadenie' : 'skutočné zariadenie') + ')', 'info');
    poll();
    window.setInterval(poll, POLL_INTERVAL_MS);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
