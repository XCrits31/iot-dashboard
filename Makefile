# Makefile – skratky na bežné veci v projekte IoT Dashboard
# Použitie: make <príkaz>   (všetky príkazy ukáže: make help)

NODE ?= node
# port sa dá zmeniť takto: make run PORT=3000
PORT ?= 8080

.DEFAULT_GOAL := help
.PHONY: help run check test build clean

help: ## Zobrazí dostupné príkazy
	@$(NODE) tools/help.js

run: ## Spustí lokálny webový server (http://localhost:8080)
	$(NODE) tools/serve.js data $(PORT)

check: ## Skontroluje syntax JavaScriptu a štruktúru HTML
	$(NODE) tools/check.js

test: ## Spustí automatizované testy
	$(NODE) --test "tests/**/*.test.js"

build: ## Pripraví súbory na nasadenie do adresára dist/
	$(NODE) tools/build.js

clean: ## Odstráni vygenerované súbory (dist/)
	$(NODE) -e "require('fs').rmSync('dist', { recursive: true, force: true }); console.log('Adresar dist/ bol odstraneny.')"
