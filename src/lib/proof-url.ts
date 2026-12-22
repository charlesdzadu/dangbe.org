/** Proof links must be usable by both the review screen and the pilot sync. */
export function isProofUrl(value: string | null | undefined): value is string {
  if (
    !value ||
    value.length > 500 ||
    !/^https:\/\/[^/\s][^\s]*$/i.test(value) ||
    value.includes('\\')
  )
    return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}
