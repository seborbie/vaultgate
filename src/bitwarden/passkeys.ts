/** Only validated relying-party domains leave the Bitwarden adapter. */
export function relyingParties(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const names = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || !('rpId' in entry)) return undefined;
    const rp: unknown = entry.rpId;
    if (typeof rp !== 'string' || rp.length > 253 || !/^[a-z0-9.-]+$/i.test(rp)) return undefined;
    const labels = rp.split('.');
    if (
      labels.length < 2 ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    )
      return undefined;
    names.add(rp.toLowerCase());
  }
  return [...names].sort();
}
