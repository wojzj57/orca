import { app } from 'electron'

const shutdown = new AbortController()
export const updaterShutdownSignal = shutdown.signal
let watchingQuit = false

// Registered before deferred setup can load the service or start an identity read.
export function watchUpdaterShutdown(): void {
  if (!watchingQuit) {
    watchingQuit = true
    app.once('will-quit', () => shutdown.abort())
  }
}

// Native menus may precede the first window. Registration lets a click run the deferred setup itself.
let registration: PromiseWithResolvers<void> | null = Promise.withResolvers<void>()

export function pendingUpdaterSetupRegistration(): Promise<void> | null {
  return registration?.promise ?? null
}

export function markUpdaterSetupRegistered(): void {
  registration?.resolve()
  registration = null
}
