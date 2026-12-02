# Makefile – automatizácia vývoja projektu IoT Dashboard
# Použitie: make <príkaz>   (zoznam príkazov: make help)

NODE ?= node
PORT ?= 8080

.DEFAULT_GOAL := help
.PHONY: help run check test build clean

help: ## Zobrazí dostupné príkazy
	@echo "Dostupné príkazy:"
	@grep -E '^[a-z]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-8s %s\n", $$1, $$2}'

run: ## Spustí lokálny webový server (http://localhost:8080)
	$(NODE) tools/serve.js data $(PORT)

check: ## Skontroluje syntax JavaScriptu a štruktúru HTML
	$(NODE) tools/check.js

test: ## Spustí automatizované testy
	$(NODE) --test "tests/**/*.test.js"

build: ## Pripraví súbory na nasadenie do adresára dist/
	$(NODE) tools/build.js

clean: ## Odstráni vygenerované súbory (dist/)
	$(NODE) -e "require('fs').rmSync('dist', { recursive: true, force: true })"
	@echo "Adresár dist/ bol odstránený."
