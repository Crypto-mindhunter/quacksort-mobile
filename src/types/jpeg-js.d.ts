declare module 'jpeg-js' {
  export type DecodeResult = {
    data: Uint8Array;
    width: number;
    height: number;
  };
  export function decode(data: Uint8Array, options?: { useTArray?: boolean }): DecodeResult;
}
