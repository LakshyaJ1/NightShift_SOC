/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEV_MODE?: string
  /** Base URL for the profile menu's Share feedback link. */
  readonly VITE_FEEDBACK_URL?: string
  /** 'true' prefers the Graftcode transport for the reads and writes behind the seam; anything else is REST only. */
  readonly VITE_USE_GRAFT?: string
  /** WebSocket host of the Graftcode gateway. Default ws://localhost:8090/ws. */
  readonly VITE_GRAFT_HOST?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

