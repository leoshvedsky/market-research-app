.PHONY: install desktop-install run desktop test lint

install:
	python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
	@test -f .env || (cp .env.example .env && echo "Created .env. Add your CENSUS_API_KEY.")

desktop-install: install
	.venv/bin/pip install -r requirements-desktop.txt

run:
	.venv/bin/python run.py

desktop:
	.venv/bin/python desktop.py

test:
	.venv/bin/pytest -q

lint:
	.venv/bin/ruff check .
