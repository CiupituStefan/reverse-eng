#!/usr/bin/env bash
# Prints fresh secrets for infrastructure/.env or backend/.env. Nothing is written to disk.
set -euo pipefail
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)"
echo "JWT_SECRET=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=')"
echo
echo "# Store DATA_ENCRYPTION_KEY somewhere safe (password manager)."
echo "# Without it, encrypted data in backups cannot be read."
