# Lumina full-stack deployment

This bundle contains the React/Vite GUI, FastAPI backend, SQLite persistence, attachment handling, opt-in memories, Ollama chat, hosted FLUX providers, and the isolated Python workspace runner.

## What is included

- Persistent Light / Dark / System theme selection. System follows `prefers-color-scheme`.
- React production build served by the same FastAPI app as `/api`.
- SQLite and files under `LUMINA_DATA_DIR` (the VPS example uses `/data/home/lumina-data`).
- Attachments, extracted document text, generated images, and explicitly approved memories.
- Ollama chat through `OLLAMA_BASE_URL`; keep Ollama bound to localhost.
- FLUX through `fal` or BFL. No provider key is included in this bundle.
- Password authentication with an HTTP-only, expiring session cookie.
- Python execution in a Linux user/network/PID namespace and private chroot. The runtime is read-only, has no host filesystem or network access, and the runner fails closed if isolation is unavailable.

The Python runner uses only the copied Python standard library inside the sandbox; application packages such as FastAPI are intentionally not installed there. It is an application-level isolation boundary, not a replacement for a container or VM security boundary.

## VPS / InstaBox steps

The existing VPS GUI path was `/data/home/lumina`. Use that path or choose another persistent path.

1. **Stop the old GUI preview on port 8000, if present.** Identify the process first:

   ```bash
   ss -ltnp | grep ':8000'
   ```

   Stop only the old Lumina preview/server PID. Do not stop Ollama on port 11434.

2. **Copy this full bundle into the VPS checkout.** Extract it into `/data/home/lumina`, or copy the changed source and `backend/` files into the existing checkout. Preserve any existing `.env` and `/data/home/lumina-data` directory.

3. **Create or edit the environment file.** If `.env` does not exist:

   ```bash
   cd /data/home/lumina
   cp .env.example .env
   chmod 600 .env
   ```

   Edit `.env` and set at least:

   ```dotenv
   LUMINA_DATA_DIR=/data/home/lumina-data
   LUMINA_PASSWORD=use-a-strong-unique-password
   LUMINA_SECURE_COOKIE=true
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=huihui_ai/qwen3.5-abliterated:4B
   IMAGE_PROVIDER=fal
   FAL_KEY=your-fal-key
   ```

   Alternatively set `IMAGE_PROVIDER=bfl` and `BFL_KEY=your-bfl-key`. Leave the unused provider key blank. Never commit real keys or the password.

4. **Check sandbox prerequisites.** On Ubuntu/Debian, the required utilities are normally supplied by `util-linux`; Python venv support may require `python3-venv`. The deployment script checks `unshare`, `mount`, and user/network namespace availability and refuses to start if they are missing.

5. **Build and start:**

   ```bash
   cd /data/home/lumina
   bash deploy.sh
   ```

   The script installs the Python dependencies, runs `npm ci` and `npm run build`, then starts Uvicorn on `0.0.0.0:8000`. It writes the PID and log under `LUMINA_DATA_DIR`.

6. **Check the local health endpoint:**

   ```bash
   curl http://127.0.0.1:8000/api/health
   ```

   A healthy response includes `"status":"ok"`. The health endpoint is public; application data requires the login cookie when `LUMINA_PASSWORD` is set.

7. **Publish only port 8000 as Private in the InstaBox dashboard.** Use the dashboard's generated private token link/cookie flow. Do not publish Ollama port 11434 or make it public. Private-port token links are shown once and can be rotated; see the InstaBox port-access documentation.

## Operation and recovery

- Pause preserves processes and files. Stop preserves files but ends processes; after a stop, restart with `bash deploy.sh`.
- A missing/invalid InstaBox private-port token can return 401/403 and will not wake an auto-paused machine. A valid published-port request can wake it, with possible delays or 503/409 responses.
- SQLite, attachments, generated images, memories, and workspace data persist under `LUMINA_DATA_DIR`.
- The current authentication model uses one shared VPS password. Add per-user accounts before relying on separate user isolation.
- Live Ollama and hosted FLUX calls must be tested on the VPS with the real model and provider credentials. The local tests use mocked model/provider responses where external credentials are required.

## Local development

```bash
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
npm ci
npm run build
.venv/bin/uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

For the GUI-only local demo, run `npm run dev`; it falls back to simulated responses when `/api` is unavailable.
