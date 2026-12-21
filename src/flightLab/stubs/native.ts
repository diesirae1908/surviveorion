/**
 * Flight Lab build only: stands in for src/native.ts so the offline page
 * carries no Capacitor bridge, app shell or production URL. The lab's engine
 * modules only ask for the graze haptic, which is a no-op on the web.
 */
export async function hapticGraze(): Promise<void> {}
