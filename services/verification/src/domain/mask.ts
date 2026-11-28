/**
 * "Asha Kumari Rao" -> "A*** K*** R***". First letter of each word only, with a
 * fixed-width mask so the real name length isn't leaked either.
 */
export const maskName = (fullName: string) =>
  fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${[...w][0]!.toUpperCase()}***`)
    .join(' ');
