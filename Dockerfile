# Dockerfile — Hugging Face Spaces (Docker SDK) image for the RoutePulse router.
#
# Space metadata lives in ./space.yml (mirrors the YAML front-matter HF Spaces
# reads from the Space repository's README.md: sdk docker, app_port 7860).
# The Space is a plain Docker Space — never Gradio/Streamlit.
#
# Entrypoint (verified): `bun run services/router/src/main.ts`
#   — the router reads ROUTER_PORT (preset to 7860 here, the HF Docker Spaces
#   default) and GRAPH_SEED (defaults to 20261205 when unset).
# Health endpoint (verified): GET /health.

FROM oven/bun:1

# HF Spaces containers run as UID 1000 — create the user before any COPY.
RUN useradd -m -u 1000 user

ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH

WORKDIR $HOME/app

# Install dependencies in a cached layer: root manifest + lockfile first,
# then every workspace directory the lockfile references
# (workspaces: packages/*, services/*, apps/*, benchmarks).
COPY --chown=user package.json bun.lock ./
COPY --chown=user packages ./packages
COPY --chown=user services ./services
COPY --chown=user apps ./apps
COPY --chown=user benchmarks ./benchmarks

# Runtime dependencies only; the lockfile must match the manifests exactly.
RUN bun install --production --frozen-lockfile

# Hugging Face Docker Spaces expect the app to listen on port 7860 by default.
ENV ROUTER_PORT=7860
EXPOSE 7860

# Start the router service (Bun executes the TypeScript entrypoint directly).
CMD ["bun", "run", "services/router/src/main.ts"]
