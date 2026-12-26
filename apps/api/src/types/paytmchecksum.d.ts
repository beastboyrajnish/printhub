declare module 'paytmchecksum' {
  export function generateSignature(
    params: Record<string, string> | string,
    key: string,
  ): Promise<string>;
  export function verifySignature(
    params: Record<string, string> | string,
    key: string,
    checksum: string,
  ): boolean | Promise<boolean>;
}
