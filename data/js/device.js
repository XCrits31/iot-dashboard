/**
 * device.js – simulácia skleníka (to, čo by inak robila doska ESP8266).
 *
 * Tu nie je nič o stránke (DOM), takže súbor ide použiť dvoma spôsobmi:
 *   - v prehliadači (globálny objekt GreenhouseDevice),
 *   - v Node.js pri testoch, bez fyzickej dosky.
 *
 * Stav zariadenia je obyčajný objekt, ktorý sa dá poslať ako JSON.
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

  // Povolený rozsah pre cieľovú teplotu
  const LIMITS = Object.freeze({
    setpoint: Object.freeze({ min: 15, max: 35, unit: '°C' }),
  });

  const MINUTES_PER_TICK = 6;     // jeden tik = 6 minút v simulácii (celý deň trvá 4 minúty)
  const MAX_SUN_LUX = 18000;      // najviac slnka cez deň
  const GROW_LIGHT_LUX = 6000;    // koľko svetla pridá rastová lampa
  const SOIL_CUTOFF = 95;         // nad touto vlhkosťou pôdy sa čerpadlo samo vypne
  const HYSTERESIS = 0.5;         // aby ventilátor necvakal hore-dole pri hranici (°C)

  /* ---------- Pomocné funkcie ---------- */

  // Drží číslo medzi min a max
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // Zaokrúhli na daný počet desatinných miest
  function round(value, digits) {
    const f = Math.pow(10, digits);
    return Math.round(value * f) / f;
  }

  // Z minút od polnoci urobí text typu "08:30"
  function formatTime(totalMinutes) {
    const h = Math.floor(totalMinutes / 60) % 24;
    const m = Math.floor(totalMinutes % 60);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  /* ---------- Zariadenie ---------- */

  /**
   * Vytvorí nové simulované zariadenie. Všetky nastavenia sú voliteľné:
   *   random    - funkcia vracajúca číslo 0–1 (v testoch dám pevné, aby bol výsledok vždy rovnaký)
   *   startHour - o koľkej hodine simulácia začína
   *   deviceId  - meno zariadenia
   */
  function createDevice(options) {
    const opts = Object.assign(
      { random: Math.random, startHour: 8, deviceId: 'esp8266-greenhouse-01' },
      options
    );
    const noise = function () { return opts.random() * 2 - 1; }; // malá náhodná odchýlka od -1 do +1

    // Vnútorný stav zariadenia (hodnoty ešte nezaokrúhlené)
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

    // Termostat: v automatickom režime sám zapína a vypína ventilátor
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

    // Jeden krok simulácie: prepočíta všetky senzory
    function tick() {
      const events = [];
      if (s.online) {
        s.ticks += 1;
        s.simMinutes = (s.simMinutes + MINUTES_PER_TICK) % 1440;
        const hour = s.simMinutes / 60;

        // Slnko: od 6:00 do 18:00 podľa sínusoidy, v noci nula
        const daylight = Math.max(0, Math.sin((Math.PI * (hour - 6)) / 12));
        s.light = clamp(
          MAX_SUN_LUX * daylight + (s.growLight ? GROW_LIGHT_LUX : 0) + noise() * 150,
          0,
          MAX_SUN_LUX + GROW_LIGHT_LUX
        );

        // Teplota sa postupne približuje k hodnote, ktorá by v danej situácii nastala
        const outside = 16 + 7 * Math.sin((2 * Math.PI * (hour - 9)) / 24);
        const eqTemp = outside + 8 * daylight + (s.growLight ? 2.5 : 0) - (s.fan ? 7 : 0);
        s.temperature = clamp(s.temperature + (eqTemp - s.temperature) * 0.08 + noise() * 0.08, -5, 60);

        // Vlhkosť vzduchu: teplo ju znižuje, ventilátor vysúša, čerpadlo zvlhčuje
        const eqHum = 72 - (s.temperature - 20) * 1.5 + (s.pump ? 8 : 0) - (s.fan ? 12 : 0);
        s.humidity = clamp(s.humidity + (eqHum - s.humidity) * 0.07 + noise() * 0.4, 15, 99);

        // Vlhkosť pôdy: voda sa odparuje, čerpadlo ju dopĺňa
        const evaporation = 0.12 + Math.max(0, s.temperature - 18) * 0.012;
        s.soilMoisture = clamp(
          s.soilMoisture - evaporation + (s.pump ? 2.5 : 0) + noise() * 0.03,
          0,
          100
        );

        // Poistka: keď je pôda príliš mokrá, čerpadlo sa vypne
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

    // Vráti aktuálny stav ako objekt, ktorý ide rovno premeniť na JSON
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

    // Zapne alebo vypne "výpadok" zariadenia
    function setOnline(online) {
      s.online = Boolean(online);
    }

    // Vykoná príkaz, ktorý už prešiel kontrolou formátu. Ak príkaz nejde
    // v aktuálnom stave vykonať (napr. ručný ventilátor pri automatike),
    // vráti chybu pre kód 409, inak null.
    // Dá sa to zistiť až tu, lebo treba poznať aktuálny stav zariadenia.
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
      // Všetko je v poriadku, takže zmeny zapíšeme naraz
      Object.keys(cmd).forEach(function (key) {
        s[key] = cmd[key];
      });
      return null;
    }

    // Napodobňuje HTTP server zariadenia. Rovnaké cesty a kódy bude neskôr
    // mať aj skutočný server na ESP8266:
    //   GET  /api/state    -> vráti aktuálny stav
    //   POST /api/control  -> zmení ovládanie (JSON v tele požiadavky)
    // Vracia { status, body }, kde body je vždy text vo formáte JSON.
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

    // Jeden tik hneď na štarte, aby svetlo nezačínalo na nule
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

  // Aké polia môže príkaz obsahovať a akého majú byť typu
  const COMMAND_FIELDS = Object.freeze({
    fan: 'boolean',
    pump: 'boolean',
    growLight: 'boolean',
    autoMode: 'boolean',
    setpoint: 'number',
  });

  // Skontroluje príkaz od používateľa. Ak je chyba, vráti {code, message},
  // ak je všetko v poriadku, vráti null.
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

  // Prečíta text z číselného poľa (napr. "24", "24,5" alebo " 27.5 ").
  // Vráti {ok:true, value} alebo {ok:false, message} - správu zobrazíme používateľovi.
  function parseSetpointInput(text) {
    const lim = LIMITS.setpoint;
    const raw = String(text === undefined || text === null ? '' : text).trim().replace(',', '.');
    if (raw === '') {
      return { ok: false, message: 'Zadajte cieľovú teplotu.' };
    }
    if (!/^-?\d+(\.\d+)?$/.test(raw)) {
      return { ok: false, message: 'Zadajte platné číslo, napríklad 24 alebo 24,5.' };
    }
    const value = Number(raw);
    if (value < lim.min || value > lim.max) {
      return {
        ok: false,
        message: 'Hodnota musí byť v rozsahu ' + lim.min + ' – ' + lim.max + ' ' + lim.unit + '.',
      };
    }
    return { ok: true, value: value };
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
    parseSetpointInput: parseSetpointInput,
    LIMITS: LIMITS,
    SOIL_CUTOFF: SOIL_CUTOFF,
  };
});
