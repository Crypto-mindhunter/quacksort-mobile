declare module 'quacksort-sort-service' {
  export function startSortingService(): Promise<void>;
  export function stopSortingService(): Promise<void>;
  export function updateSortingServiceProgress(progress: number, message: string): void;
  export function finishSortingService(success: boolean, message: string): Promise<void>;
}
