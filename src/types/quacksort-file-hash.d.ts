declare module 'quacksort-file-hash' {
  export function sha256File(uri: string): Promise<string>;
}
