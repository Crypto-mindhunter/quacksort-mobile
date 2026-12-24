import { NativeModules } from 'react-native';

const module = NativeModules.QuackSortFileHash;

export async function sha256File(uri) {
  if (!module?.sha256) {
    throw new Error('Native file hashing is unavailable on this platform.');
  }
  return module.sha256(uri);
}
