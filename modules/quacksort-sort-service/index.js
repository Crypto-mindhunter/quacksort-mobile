import { NativeModules } from 'react-native';

const service = NativeModules.QuackSortService;

export async function startSortingService() {
  if (service?.start) await service.start();
}

export async function stopSortingService() {
  if (service?.stop) await service.stop();
}

export function updateSortingServiceProgress(progress, message) {
  service?.update?.(progress, message);
}

export async function finishSortingService(success, message) {
  if (service?.finish) service.finish(success, message);
}
