const fs = require('fs');
const path = require('path');

const gradleFile = path.join(
  __dirname,
  '..',
  'node_modules',
  'onnxruntime-react-native',
  'android',
  'build.gradle',
);
const source = fs.readFileSync(gradleFile, 'utf8');
const oldCheck =
  'if (VersionNumber.parse(REACT_NATIVE_VERSION) < VersionNumber.parse("0.71")) {';
const newCheck = 'if (REACT_NATIVE_MINOR_VERSION < 71) {';

if (source.includes(newCheck)) process.exit(0);
if (!source.includes(oldCheck)) {
  throw new Error('Could not find the ONNX Runtime Gradle compatibility check to patch.');
}

fs.writeFileSync(gradleFile, source.replace(oldCheck, newCheck));
