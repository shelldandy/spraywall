.PHONY: setup up seed snapshot dev prod migrate sqlc web web-tailscale screenshots lint test clean

setup:
	scripts/dev/setup.sh

up:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build --wait

seed:
	scripts/dev/seed.sh

snapshot:
	scripts/dev/snapshot.sh

dev:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build

prod:
	docker compose up -d --build

migrate:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml exec server sh -c 'goose -dir /app/db/migrations postgres "$$DATABASE_URL" up'

sqlc:
	docker run --rm -v ./server:/src -w /src sqlc/sqlc:latest generate

web:
	cd web && mise exec -- npm run dev -- --host

screenshots:
	cd web && mise exec -- npm run screenshots

# Expose the dev server over HTTPS on the tailnet (camera needs a secure context).
# Disable with: tailscale serve --https=443 off
web-tailscale:
	tailscale serve --bg 5173
	@tailscale serve status

lint:
	cd server && mise exec -- golangci-lint run ./...
	cd web && mise exec -- npx tsc -b && mise exec -- npx oxlint
	cd worker && mise exec -- ruff check .

test:
	cd server && mise exec -- go test ./...
	cd web && mise exec -- npm test
	cd worker && if [ -x .venv/bin/python ] && .venv/bin/python -c "import pytest" 2>/dev/null; then .venv/bin/python -m pytest -q; elif mise exec -- python -c "import pytest" 2>/dev/null; then mise exec -- python -m pytest -q; else echo "pytest not available, skipping worker tests"; fi

clean:
	docker compose down -v
