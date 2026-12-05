# Nightshift demo env (source inside WSL). Demo values only, no real secrets.
export DEV_MODE=true
export DEMO_MODE=false
export BIND_HOST=127.0.0.1
export POSTGRES_HOST=localhost POSTGRES_PORT=5432 POSTGRES_DB=deeptempo_soc POSTGRES_USER=deeptempo
export POSTGRES_PASSWORD=ns_owner_pw POSTGRES_APP_PASSWORD=ns_app_pw POSTGRES_AGENT_PASSWORD=ns_agent_pw
export REDIS_PASSWORD=ns_redis_pw REDIS_URL=redis://localhost:6379/0
export JWT_SECRET_KEY=nightshift-demo-jwt-secret-not-for-production
export VIGIL_COOKIE_SECURE=false VIGIL_CSRF_ENABLED=false
export AGENT_INTERNAL_TOKEN=nightshift-internal-demo-token
export VIGIL_MCP_ENABLED=false
export VIGIL_UPGRADE_ACK_VERSION=1.2.0 VIGIL_UPGRADE_ACK_REASON=hackathon-demo-fresh-db
export NIGHTSHIFT_REPO_ROOT=$HOME/nightshift
export VIGIL_API_BASE=http://127.0.0.1:6987
export PATH="$HOME/.local/bin:$HOME/tools/node/bin:$PATH"
