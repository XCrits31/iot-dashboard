# IoT Dashboard – Inteligentný skleník

**Autor:** Trubaiev Oleksandr

Webové rozhranie na monitorovanie a ovládanie inteligentného skleníka založeného na vývojovej doske **ESP8266**. Správanie zariadenia a hodnoty senzorov sú **simulované softvérovo**, takže na vypracovanie nie je potrebná fyzická doska.

![Webové rozhranie](docs/screenshot.png)

[![CI](https://github.com/MENO/iot-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/MENO/iot-dashboard/actions/workflows/ci.yml)

## 1. Zvolená téma a účel zariadenia

Skleník je riadený mikrokontrolérom ESP8266, ktorý meria teplotu a vlhkosť vzduchu, vlhkosť pôdy a osvetlenie. Podľa nich ovláda ventilátor, zavlažovacie čerpadlo a rastové svetlo. Používateľ cez webový prehliadač sleduje aktuálne hodnoty, zapína a vypína zariadenia a nastavuje cieľovú teplotu termostatu. Webové súbory sa po dokončení nahrajú do súborového systému LittleFS dosky a ESP8266 ich bude sám servírovať.

## 2. Implementované funkcie

- 4 merané veličiny: teplota vzduchu, vlhkosť vzduchu, vlhkosť pôdy a osvetlenie, každá s indikátorom a slovným hodnotením.
- 3 nezávislé vypínače: ventilátor, zavlažovacie čerpadlo, rastové svetlo (so zobrazením stavu ZAP/VYP).
- Automatický režim (termostat s hysterézou) – ventilátor sa zapína podľa cieľovej teploty.
- Nastavenie cieľovej teploty v rozsahu 15 – 35 °C posuvníkom aj číselným poľom.
- Automatická simulácia senzorov (denný cyklus svetla, teplota, odparovanie vody z pôdy, vplyv ventilátora, čerpadla a svetla).
- Dynamická aktualizácia každú sekundu bez znovunačítania stránky.
- Stav zariadenia vo formáte **JSON** (zobrazený aj v rozhraní).
- Ošetrenie neplatných vstupov: v rozhraní (prázdne pole, text, mimo rozsahu) aj v logike zariadenia (typy, neznáme polia, poškodený JSON).
- Ochrana čerpadla: automatické vypnutie pri presýtení pôdy.
- Graf teploty a vlhkosti, denník udalostí a simulácia výpadku zariadenia (tlačidlo „Simulovať výpadok“).
- Responzívny dizajn (mobil, tablet, počítač), tmavá aj svetlá téma podľa zariadenia.

## 3. Použité technológie

HTML5, CSS3 (premenné, grid, media queries), JavaScript (ES2015+, bez knižníc), JSON, Node.js (lokálny server, kontrola, build, testy cez `node:test`), GNU Make, Git/GitHub, GitHub Actions. Projekt nemá žiadne externé závislosti – ani z CDN, aby fungoval aj na ESP8266 bez internetu.

## 4. Štruktúra projektu

```
iot-dashboard/
├── data/                   # súbory webového rozhrania (-> LittleFS na ESP8266)
│   ├── index.html          # štruktúra stránky
│   ├── css/style.css       # vizuálny štýl a responzívne pravidlá
│   └── js/
│       ├── device.js       # simulácia zariadenia, validácia, JSON „API“
│       ├── api.js          # komunikačný klient (simulovaný / HTTP transport)
│       └── app.js          # logika rozhrania (vykresľovanie, ovládanie, graf)
├── tests/                  # automatizované testy (node:test)
├── tools/                  # pomocné skripty: serve.js, check.js, build.js
├── docs/screenshot.png     # snímka obrazovky
├── .github/workflows/ci.yml  # GitHub Actions
├── Makefile
├── package.json
└── .gitignore
```

## 5. Inštalácia potrebných nástrojov

| Nástroj | Verzia | Poznámka |
|---|---|---|
| Git | ľubovoľná | git-scm.com |
| Node.js | 22 alebo novší (kvôli `node --test` s maskou súborov) | nodejs.org |
| GNU Make | 4.x | Linux/macOS: už býva nainštalovaný. Windows: `winget install ezwinports.make` alebo `choco install make`; príkazy spúšťajte v termináli Git Bash |

Overenie: `git --version`, `node --version`, `make --version`.

## 6. Lokálne spustenie

```bash
git clone https://github.com/MENO/iot-dashboard.git
cd iot-dashboard
make run
```

Potom otvorte <http://localhost:8080>. Iný port: `make run PORT=3000`. Server ukončíte `Ctrl+C`.

## 7. Príkazy Makefile

| Príkaz | Funkcia |
|---|---|
| `make help` | Zobrazí dostupné príkazy |
| `make run` | Spustí lokálny webový server (`tools/serve.js`) pre adresár `data/` |
| `make check` | Skontroluje syntax všetkých JS súborov, odkazy v `index.html`, jedinečnosť `id` a to, že `app.js` používa len existujúce `id`. Pri chybe skončí s nenulovým kódom |
| `make test` | Spustí automatizované testy |
| `make build` | Skopíruje `data/` do `dist/`, vytvorí `build-info.json` a skontroluje celkovú veľkosť (limit 512 kB) |
| `make clean` | Odstráni adresár `dist/` |

Ciele sú označené ako `.PHONY`; adresár `dist/` je v `.gitignore`.

## 8. Automatizované testovanie a CI

**Testy** (`tests/`, 22 testov) bežia bez dosky a bez zásahu používateľa:

- zmena stavu ovládaných zariadení (čerpadlo, svetlo, ventilátor),
- nastavenie cieľovej teploty a dodržanie rozsahu,
- **neplatné vstupy**: hodnoty mimo rozsahu, nesprávne typy, neznáme polia, `NaN`, prázdny príkaz, poškodený JSON, nečíselný text v poli,
- atomicita príkazu, konflikt ručného ovládania s automatickým režimom,
- termostat, ochrana čerpadla, rozsah hodnôt simulovaných senzorov,
- spracovanie JSON odpovedí, nedostupné zariadenie (HTTP 503) a sieťová chyba.

**CI** (`.github/workflows/ci.yml`) sa spustí pri každom `push` aj `pull_request`: získa kód (`actions/checkout`), pripraví Node.js 22 (`actions/setup-node`), potom vykoná `make check`, `make test`, `make build` a uloží `dist/` ako artefakt. Zlyhanie ktoréhokoľvek kroku ukončí workflow neúspešne.

## 9. Formát JSON

Stav zariadenia (`GET /api/state`):

```json
{
  "ok": true,
  "state": {
    "device": { "id": "esp8266-greenhouse-01", "online": true, "uptime": 42, "simTime": "12:24" },
    "sensors": { "temperature": 24.4, "humidity": 59.1, "soilMoisture": 52.0, "light": 23803 },
    "actuators": { "fan": false, "pump": true, "growLight": true },
    "settings": { "autoMode": true, "setpoint": 24.5 },
    "events": []
  }
}
```

Príkaz (`POST /api/control`) obsahuje ľubovoľnú podmnožinu polí `fan`, `pump`, `growLight`, `autoMode` (boolean) a `setpoint` (číslo 15 – 35), napr. `{"pump": true}`. Chyba má tvar `{"ok": false, "error": {"code": "out_of_range", "message": "..."}}` s HTTP kódom 400 (neplatný vstup), 409 (konflikt so stavom), 503 (zariadenie nedostupné).

## 10. Návrh prepojenia s ESP8266

Rozhranie komunikuje výlučne cez `GET /api/state` a `POST /api/control`, ktoré simulované zariadenie (`device.js`) napodobňuje vrátane stavových kódov. Prechod na skutočnú dosku preto nevyžaduje zmenu rozhrania:

1. **PlatformIO**: projekt s `board = nodemcuv2`, `framework = arduino`, `board_build.filesystem = littlefs`; adresár `data/` sa nahrá príkazom *Upload Filesystem Image* (`pio run -t uploadfs`). PlatformIO nahráva práve adresár `data/`, preto má projekt túto štruktúru; `make build` slúži na overenie, že balík je kompletný a dostatočne malý.
2. **Firmvér**: `ESP8266WebServer` (alebo ESPAsyncWebServer) servíruje súbory z LittleFS (`server.serveStatic("/", LittleFS, "/")`) a registruje obe cesty `/api/state` a `/api/control`. JSON sa skladá a spracúva knižnicou ArduinoJson.
3. **Hardvér**: DHT22 (teplota, vlhkosť vzduchu), kapacitný snímač vlhkosti pôdy cez ADC (A0), fotorezistor alebo BH1750 (osvetlenie); ventilátor, čerpadlo a svetlo cez relé na GPIO.
4. **Wi-Fi**: prihlasovacie údaje patria do samostatného súboru mimo Gitu (`.env` / `secrets.h`, je v `.gitignore`).
5. **Zapnutie reálneho režimu**: stránka sa servíruje priamo z dosky, preto stačí otvoriť `http://<ip-dosky>/?api=real`; transport `createHttpTransport` volá rovnaké cesty na tej istej adrese.
6. **Bezpečnosť**: firmvér musí príkazy validovať rovnako ako `validateCommand` v `device.js` (rozsahy, typy) a ochranu čerpadla držať aj na strane dosky.

## 11. Práca s Gitom

Vývoj prebiehal na vývojových vetvách (`feature/device-simulation`, `feature/dashboard-ui`, `feature/make-automation`, `feature/ci`, `feature/documentation`), ktoré sa do `main` zlučovali merge commitom.
