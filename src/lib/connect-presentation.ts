/** Presentation only. Always evaluate on the authenticated server route; this
 * never grants Connect access, changes tenant membership or enables actions. */
export function unifiedConnectPresentation(clientId: string, configuredClientId: string | undefined): boolean {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return !!configuredClientId && uuid.test(configuredClientId) && uuid.test(clientId) &&
    configuredClientId.toLowerCase() === clientId.toLowerCase();
}
