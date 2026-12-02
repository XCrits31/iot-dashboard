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

  /** Vykreslí celý stav zariadenia. */
  function render(state) {
    app.lastState = state;
    $('#device-id').textContent = state.device.id;
    $('#sim-time').textContent = state.device.simTime;
    Object.keys(state.sensors).forEach(function (name) {
      renderSensor(name, state.sensors[name]);
    });
    $('#json-view').textContent = JSON.stringify(state, null, 2);
  }

  /* ---------- Získavanie stavu ---------- */

  /** Jeden cyklus: posun simulácie a načítanie stavu. */
  function poll() {
    if (app.simulated) app.device.tick();
    return app.client.getState().then(function (res) {
      app.online = res.ok;
      renderConnection(res.ok);
      if (res.ok) render(res.state);
    });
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

    poll();
    window.setInterval(poll, POLL_INTERVAL_MS);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
