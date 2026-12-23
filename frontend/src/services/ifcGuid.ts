const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** GUID comprimido de IFC (22 caracteres) a UUID, que es como lo guarda el visor. */
export function ifcGuidToUuid(guid: string): string | null {
  if (!/^[0-3][0-9A-Za-z_$]{21}$/.test(guid)) return null;
  let value = 0n;
  for (const char of guid) value = value * 64n + BigInt(ALPHABET.indexOf(char));
  const hex = value.toString(16).padStart(32, "0");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
