import { NativeModules } from 'react-native';

const service = NativeModules.QuackSortService;
let ownedRun = false;

export async function startSortingService() {
  if (service?.start) await service.start();
  ownedRun = true;
}

export async function stopSortingService() {
  if (service?.stop) await service.stop();
  ownedRun = false;
}

export function updateSortingServiceProgress(progress, message) {
  service?.update?.(progress, message);
}

export async function finishSortingService(status, message) {
  if (service?.finish) service.finish(status, message);
  ownedRun = false;
}

export async function getSortingServiceState() {
  return service?.getState
    ? service.getState()
    : { running: false, progress: 0, message: 'Ready when you are', updatedAt: 0 };
}

export function ownsSortingServiceRun() {
  return ownedRun;
}
