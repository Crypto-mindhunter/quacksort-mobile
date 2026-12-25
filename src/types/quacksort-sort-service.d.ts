declare module 'quacksort-sort-service' {
  export function startSortingService(): Promise<void>;
  export function stopSortingService(): Promise<void>;
  export function updateSortingServiceProgress(progress: number, message: string): void;
  export function finishSortingService(
    status: 'completed' | 'cancelled' | 'error',
    message: string,
  ): Promise<void>;
  export function getSortingServiceState(): Promise<{
    running: boolean;
    progress: number;
    message: string;
    updatedAt: number;
  }>;
  export function ownsSortingServiceRun(): boolean;
}
