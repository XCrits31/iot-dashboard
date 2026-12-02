/**
 * device.js – softvérová simulácia IoT zariadenia (inteligentný skleník, ESP8266)
 *
 * Modul neobsahuje žiadnu prácu s DOM, vďaka čomu ho možno:
 *   - použiť v prehliadači (globálny objekt GreenhouseDevice),
 *   - otestovať v Node.js bez fyzickej dosky (require('./device.js')).
 *
 * Stav zariadenia je vždy reprezentovaný objektom, ktorý sa dá serializovať do JSON.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GreenhouseDevice = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Konštanty ---------- */

  /** Povolené rozsahy nastaviteľných hodnôt. */
  const LIMITS = Object.freeze({
    setpoint: Object.freeze({ min: 15, max: 35, unit: '°C' }),
  });

  const MINUTES_PER_TICK = 6;     // 1 tik = 6 simulovaných minút (deň trvá 4 minúty)
  const MAX_SUN_LUX = 18000;      // maximálne denné osvetlenie
  const GROW_LIGHT_LUX = 6000;    // príspevok rastového svetla
  const SOIL_CUTOFF = 95;         // nad touto vlhkosťou sa čerpadlo vypne (ochrana)
  const HYSTERESIS = 0.5;         // hysteréza termostatu v °C

  /* ---------- Pomocné funkcie ---------- */

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function round(value, digits) {
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  function formatTime(totalMinutes) {
    const h = Math.floor(totalMinutes / 60) % 24;
    const m = Math.floor(totalMinutes % 60);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  /* ---------- Zariadenie ---------- */

  /**
   * Vytvorí simulované zariadenie.
   * @param {object} [options]
   * @param {function} [options.random]    generátor čísel 0–1 (pre testy je možné dosadiť pevný)
   * @param {number}   [options.startHour] počiatočná simulovaná hodina dňa
   * @param {string}   [options.deviceId]  identifikátor zariadenia
   */
  function createDevice(options) {
    const opts = Object.assign(
      { random: Math.random, startHour: 8, deviceId: 'esp8266-greenhouse-01' },
      options
    );
    const noise = function () { return opts.random() * 2 - 1; }; // -1 … +1

    // Interný (nezaokrúhlený) stav zariadenia
    const s = {
      online: true,
      ticks: 0,
      simMinutes: opts.startHour * 60,
      temperature: 21,
      humidity: 60,
      soilMoisture: 55,
      light: 0,
      fan: false,
      pump: false,
      growLight: false,
      autoMode: true,
      setpoint: 24,
      events: [],
    };

    /** Automatický termostat: ovláda ventilátor s hysterézou. */
    function applyAutoMode(events) {
      if (!s.autoMode) return;
      if (!s.fan && s.temperature > s.setpoint + HYSTERESIS) {
        s.fan = true;
        events.push('fan_auto_on');
      } else if (s.fan && s.temperature < s.setpoint - HYSTERESIS) {
        s.fan = false;
        events.push('fan_auto_off');
      }
    }

    /** Jeden krok simulácie – prepočíta všetky senzory. */
    function tick() {
      const events = [];
      if (s.online) {
        s.ticks += 1;
        s.simMinutes = (s.simMinutes + MINUTES_PER_TICK) % 1440;
        const hour = s.simMinutes / 60;

        // Denné svetlo: sínusoida medzi 6:00 a 18:00
        const daylight = Math.max(0, Math.sin((Math.PI * (hour - 6)) / 12));
        s.light = clamp(
          MAX_SUN_LUX * daylight + (s.growLight ? GROW_LIGHT_LUX : 0) + noise() * 150,
          0,
          MAX_SUN_LUX + GROW_LIGHT_LUX
        );

        // Teplota sa približuje k rovnovážnej hodnote
        const outside = 16 + 7 * Math.sin((2 * Math.PI * (hour - 9)) / 24);
        const eqTemp = outside + 8 * daylight + (s.growLight ? 2.5 : 0) - (s.fan ? 7 : 0);
        s.temperature = clamp(s.temperature + (eqTemp - s.temperature) * 0.08 + noise() * 0.08, -5, 60);

        // Vlhkosť vzduchu klesá s teplotou, ventilátor vysušuje, čerpadlo zvlhčuje
        const eqHum = 72 - (s.temperature - 20) * 1.5 + (s.pump ? 8 : 0) - (s.fan ? 12 : 0);
        s.humidity = clamp(s.humidity + (eqHum - s.humidity) * 0.07 + noise() * 0.4, 15, 99);

        // Vlhkosť pôdy: odparovanie vs. zavlažovanie
        const evaporation = 0.12 + Math.max(0, s.temperature - 18) * 0.012;
        s.soilMoisture = clamp(
          s.soilMoisture - evaporation + (s.pump ? 2.5 : 0) + noise() * 0.03,
          0,
          100
        );

        // Bezpečnostné vypnutie čerpadla pri presýtení pôdy
        if (s.pump && s.soilMoisture >= SOIL_CUTOFF) {
          s.pump = false;
          events.push('pump_cutoff');
        }

        applyAutoMode(events);

        if (s.temperature > 32) events.push('high_temperature');
        if (s.soilMoisture < 25) events.push('low_soil_moisture');
      }
      s.events = events;
      return getState();
    }

    /** Vráti kópiu stavu zariadenia vo forme, ktorá sa serializuje do JSON. */
    function getState() {
      return {
        device: {
          id: opts.deviceId,
          online: s.online,
          uptime: s.ticks,
          simTime: formatTime(s.simMinutes),
        },
        sensors: {
          temperature: round(s.temperature, 1),
          humidity: round(s.humidity, 1),
          soilMoisture: round(s.soilMoisture, 1),
          light: Math.round(s.light),
        },
        actuators: { fan: s.fan, pump: s.pump, growLight: s.growLight },
        settings: { autoMode: s.autoMode, setpoint: s.setpoint },
        events: s.events.slice(),
      };
    }

    /** Simulácia výpadku spojenia so zariadením. */
    function setOnline(online) {
      s.online = Boolean(online);
    }

    /**
     * Aplikuje už overený príkaz. Vráti chybu (409) alebo null.
     * Stavové konflikty (ručné ovládanie počas automatického režimu, presýtená pôda)
     * sa dajú posúdiť až s ohľadom na aktuálny stav zariadenia.
     */
    function applyCommand(cmd) {
      const autoAfter = cmd.autoMode !== undefined ? cmd.autoMode : s.autoMode;
      if (cmd.fan !== undefined && autoAfter) {
        return {
          code: 'auto_mode_active',
          message: 'Ventilátor nemožno ovládať ručne, kým je zapnutý automatický režim.',
        };
      }
      if (cmd.pump === true && s.soilMoisture >= SOIL_CUTOFF) {
        return {
          code: 'soil_saturated',
          message: 'Pôda je dostatočne vlhká, čerpadlo nie je možné zapnúť.',
        };
      }
      // Všetky kontroly prebehli – zmeny sa vykonajú naraz (atomicky)
      Object.keys(cmd).forEach(function (key) {
        s[key] = cmd[key];
      });
      return null;
    }

    /**
     * Simulácia HTTP rozhrania zariadenia. Rovnaké cesty a stavové kódy bude neskôr
     * poskytovať webový server na ESP8266:
     *   GET  /api/state    -> aktuálny stav
     *   POST /api/control  -> zmena ovládacích prvkov (JSON v tele požiadavky)
     * @returns {{status:number, body:string}} body je vždy JSON reťazec
     */
    function handleRequest(method, path, body) {
      if (!s.online) {
        return respond(503, errorBody({ code: 'device_offline', message: 'Zariadenie nie je dostupné.' }));
      }
      if (path === '/api/state') {
        if (method !== 'GET') return respond(405, errorBody(ERRORS.method));
        return respond(200, { ok: true, state: getState() });
      }
      if (path === '/api/control') {
        if (method !== 'POST') return respond(405, errorBody(ERRORS.method));
        let cmd;
        try {
          cmd = JSON.parse(body);
        } catch (e) {
          return respond(400, errorBody({ code: 'invalid_json', message: 'Telo požiadavky nie je platný JSON.' }));
        }
        const invalid = validateCommand(cmd);
        if (invalid) return respond(400, errorBody(invalid));
        const conflict = applyCommand(cmd);
        if (conflict) return respond(409, errorBody(conflict));
        return respond(200, { ok: true, state: getState() });
      }
      return respond(404, errorBody({ code: 'not_found', message: 'Neznáma cesta: ' + path }));
    }

    // Prvotný výpočet osvetlenia, aby nebolo na začiatku nulové
    tick();
    s.ticks = 0;

    return {
      tick: tick,
      getState: getState,
      setOnline: setOnline,
      handleRequest: handleRequest,
    };
  }

  /* ---------- Validácia vstupov ---------- */

  const ERRORS = {
    method: { code: 'method_not_allowed', message: 'Nepovolená HTTP metóda.' },
  };

  /** Typy polí, ktoré môže príkaz obsahovať. */
  const COMMAND_FIELDS = Object.freeze({
    fan: 'boolean',
    pump: 'boolean',
    growLight: 'boolean',
    autoMode: 'boolean',
    setpoint: 'number',
  });

  /**
   * Overí príkaz od používateľa. Vráti objekt {code, message} s popisom chyby,
   * alebo null, ak je príkaz v poriadku.
   */
  function validateCommand(cmd) {
    if (cmd === null || typeof cmd !== 'object' || Array.isArray(cmd)) {
      return { code: 'invalid_body', message: 'Príkaz musí byť JSON objekt.' };
    }
    const keys = Object.keys(cmd);
    if (keys.length === 0) {
      return { code: 'empty_command', message: 'Príkaz neobsahuje žiadnu zmenu.' };
    }
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const expected = COMMAND_FIELDS[key];
      if (!expected) {
        return { code: 'unknown_field', message: 'Neznáme pole: ' + key };
      }
      if (typeof cmd[key] !== expected) {
        return { code: 'invalid_type', message: 'Pole ' + key + ' musí byť typu ' + expected + '.' };
      }
    }
    if (cmd.setpoint !== undefined) {
      if (!Number.isFinite(cmd.setpoint)) {
        return { code: 'invalid_value', message: 'Cieľová teplota musí byť konečné číslo.' };
      }
      const lim = LIMITS.setpoint;
      if (cmd.setpoint < lim.min || cmd.setpoint > lim.max) {
        return {
          code: 'out_of_range',
          message: 'Cieľová teplota musí byť v rozsahu ' + lim.min + ' – ' + lim.max + ' ' + lim.unit + '.',
        };
      }
    }
    return null;
  }

  function errorBody(error) {
    return { ok: false, error: error };
  }

  function respond(status, payload) {
    return { status: status, body: JSON.stringify(payload) };
  }

  return {
    createDevice: createDevice,
    validateCommand: validateCommand,
    LIMITS: LIMITS,
    SOIL_CUTOFF: SOIL_CUTOFF,
  };
});
